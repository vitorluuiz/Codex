using Codex.Api.Common.Auth;
using Codex.Api.Common.Errors;
using Codex.Api.Contracts.Auth;
using Codex.Api.Data;
using Codex.Api.Domain.Entities;
using Codex.Api.Services;
using Codex.Api.Services.Email;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Options;

namespace Codex.Api.Tests;

public class AuthServiceTests
{
    private static (AuthService Auth, EmailVerificationService Verification, RecordingEmailSender Emails, AppDbContext Db) CreateServices()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        var db = new AppDbContext(options);

        var tokenService = new SessionTokenService(new EphemeralDataProtectionProvider());
        var passwordHasher = new PasswordHasher<User>();
        var configuration = new ConfigurationBuilder().Build();
        var emails = new RecordingEmailSender();
        var verification = new EmailVerificationService(
            db,
            emails,
            tokenService,
            Options.Create(new EmailOptions
            {
                AppBaseUrl = "http://localhost:3000",
                VerificationTokenLifetimeHours = 24,
                ResendCooldownSeconds = 60,
            }),
            configuration);

        var auth = new AuthService(db, passwordHasher, tokenService, configuration, verification);
        return (auth, verification, emails, db);
    }

    private static async Task<string> SignupAndVerifyAsync(
        AuthService auth,
        EmailVerificationService verification,
        RecordingEmailSender emails,
        string email = "ana@escola.br",
        string password = "SenhaForte123")
    {
        await auth.SignupAsync(new SignupRequest("Ana Silva", email, password), CancellationToken.None);
        var token = emails.ExtractLatestToken();
        await verification.AcceptAsync(token, CancellationToken.None);
        return token;
    }

    [Fact]
    public async Task SignupAsync_normalizes_email_to_lowercase_and_sends_verification_email()
    {
        var (auth, _, emails, db) = CreateServices();
        var request = new SignupRequest("Ana Silva", "  Ana.Silva@ESCOLA.BR ", "SenhaForte123");

        var response = await auth.SignupAsync(request, CancellationToken.None);

        Assert.True(response.RequiresEmailVerification);
        Assert.Equal("ana.silva@escola.br", response.Email);

        var user = await db.Users.SingleAsync();
        Assert.Equal("ana.silva@escola.br", user.Email);
        Assert.Null(user.EmailVerifiedAt);

        var sent = Assert.Single(emails.Sent);
        Assert.Equal("ana.silva@escola.br", sent.ToEmail);
        Assert.Contains("/verificar-email?token=", sent.TextBody);
    }

    [Theory]
    [InlineData("")]
    [InlineData("SenhaForte1")] // 11 caracteres (< 12)
    [InlineData("Abcdefghijklmnopqrstuvwxyz1234567")] // 33 caracteres (> 32)
    [InlineData("senhaforte1234")] // sem maiuscula
    [InlineData("SENHAFORTE1234")] // sem minuscula
    public async Task SignupAsync_rejects_passwords_violating_policy(string invalidPassword)
    {
        var (auth, _, _, _) = CreateServices();

        var exception = await Assert.ThrowsAsync<ApiException>(
            () => auth.SignupAsync(new SignupRequest("Ana Silva", "ana@escola.br", invalidPassword), CancellationToken.None));

        Assert.Equal(ErrorCodes.ValidationError, exception.Code);
        Assert.Equal(StatusCodes.Status400BadRequest, exception.StatusCode);
    }

    [Theory]
    [InlineData("Abcdefghijk1")] // 12 caracteres exatos
    [InlineData("Abcdefghijklmnopqrstuvwxyz123456")] // 32 caracteres exatos
    public async Task SignupAsync_accepts_boundary_valid_passwords(string validPassword)
    {
        var (auth, _, _, _) = CreateServices();

        var response = await auth.SignupAsync(new SignupRequest("Ana Silva", "ana@escola.br", validPassword), CancellationToken.None);

        Assert.True(response.RequiresEmailVerification);
    }

    [Fact]
    public async Task SignupAsync_rejects_duplicate_email_case_insensitively()
    {
        var (auth, _, _, _) = CreateServices();
        await auth.SignupAsync(new SignupRequest("Ana Silva", "ana@escola.br", "SenhaForte123"), CancellationToken.None);

        var exception = await Assert.ThrowsAsync<ApiException>(
            () => auth.SignupAsync(new SignupRequest("Outra Ana", "ANA@ESCOLA.BR", "OutraSenha123"), CancellationToken.None));

        Assert.Equal(ErrorCodes.EmailAlreadyUsed, exception.Code);
        Assert.Equal(StatusCodes.Status409Conflict, exception.StatusCode);
    }

    [Fact]
    public async Task SignupAsync_replaces_unverified_account_when_previous_token_expired()
    {
        var (auth, _, emails, db) = CreateServices();
        await auth.SignupAsync(new SignupRequest("Primeiro", "ana@escola.br", "SenhaAntiga123"), CancellationToken.None);

        var storedToken = await db.EmailVerificationTokens.SingleAsync();
        typeof(EmailVerificationToken).GetProperty(nameof(EmailVerificationToken.ExpiresAt))!
            .SetValue(storedToken, DateTimeOffset.UtcNow.AddMinutes(-5));
        await db.SaveChangesAsync();

        var response = await auth.SignupAsync(new SignupRequest("Ana Real", "ANA@escola.br", "SenhaNova1234"), CancellationToken.None);

        Assert.Equal("ana@escola.br", response.Email);
        var user = await db.Users.SingleAsync();
        Assert.Equal("Ana Real", user.Name);
        Assert.Equal(2, emails.Sent.Count);
    }

    [Fact]
    public async Task LoginAsync_blocks_unverified_account_with_EMAIL_NOT_VERIFIED()
    {
        var (auth, _, _, _) = CreateServices();
        await auth.SignupAsync(new SignupRequest("Ana Silva", "ana@escola.br", "SenhaForte123"), CancellationToken.None);

        var exception = await Assert.ThrowsAsync<ApiException>(
            () => auth.LoginAsync(new LoginRequest("ANA@ESCOLA.BR", "SenhaForte123", RememberMe: false), CancellationToken.None));

        Assert.Equal(ErrorCodes.EmailNotVerified, exception.Code);
        Assert.Equal(StatusCodes.Status403Forbidden, exception.StatusCode);
    }

    [Fact]
    public async Task LoginAsync_succeeds_case_insensitively_after_verification()
    {
        var (auth, verification, emails, _) = CreateServices();
        await SignupAndVerifyAsync(auth, verification, emails, "Ana@Escola.BR");

        var response = await auth.LoginAsync(new LoginRequest("  ANA@ESCOLA.BR ", "SenhaForte123", RememberMe: false), CancellationToken.None);

        Assert.Equal("ana@escola.br", response.User.Email);
        Assert.False(string.IsNullOrEmpty(response.Token));
    }

    [Fact]
    public async Task LoginAsync_allows_existing_user_with_legacy_short_lowercase_password()
    {
        var (auth, _, _, db) = CreateServices();
        var hasher = new PasswordHasher<User>();
        var legacyUser = new User
        {
            Name = "Usuario Antigo",
            Email = "legado@escola.br",
            EmailVerifiedAt = DateTimeOffset.UtcNow.AddMonths(-6),
        };
        legacyUser.PasswordHash = hasher.HashPassword(legacyUser, "curta");
        db.Users.Add(legacyUser);
        await db.SaveChangesAsync();

        var response = await auth.LoginAsync(new LoginRequest("legado@escola.br", "curta", RememberMe: false), CancellationToken.None);

        Assert.Equal("legado@escola.br", response.User.Email);
        Assert.False(string.IsNullOrEmpty(response.Token));
    }

    [Fact]
    public async Task LoginAsync_rejects_wrong_password()
    {
        var (auth, verification, emails, _) = CreateServices();
        await SignupAndVerifyAsync(auth, verification, emails);

        var exception = await Assert.ThrowsAsync<ApiException>(
            () => auth.LoginAsync(new LoginRequest("ana@escola.br", "senha-errada", RememberMe: false), CancellationToken.None));

        Assert.Equal(ErrorCodes.InvalidCredentials, exception.Code);
        Assert.Equal(StatusCodes.Status401Unauthorized, exception.StatusCode);
    }

    [Fact]
    public async Task LoginAsync_rejects_unknown_email()
    {
        var (auth, _, _, _) = CreateServices();

        var exception = await Assert.ThrowsAsync<ApiException>(
            () => auth.LoginAsync(new LoginRequest("ninguem@escola.br", "qualquer", RememberMe: false), CancellationToken.None));

        Assert.Equal(ErrorCodes.InvalidCredentials, exception.Code);
    }

    [Fact]
    public async Task LoginAsync_remember_me_extends_expiresIn()
    {
        var (auth, verification, emails, _) = CreateServices();
        await SignupAndVerifyAsync(auth, verification, emails);

        var normal = await auth.LoginAsync(new LoginRequest("ana@escola.br", "SenhaForte123", RememberMe: false), CancellationToken.None);
        var remembered = await auth.LoginAsync(new LoginRequest("ana@escola.br", "SenhaForte123", RememberMe: true), CancellationToken.None);

        Assert.True(remembered.ExpiresIn > normal.ExpiresIn);
    }
}
