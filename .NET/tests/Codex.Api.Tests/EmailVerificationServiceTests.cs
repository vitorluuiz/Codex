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

public class EmailVerificationServiceTests
{
    private static (AuthService Auth, EmailVerificationService Verification, RecordingEmailSender Emails, AppDbContext Db) CreateServices(
        int cooldownSeconds = 60)
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        var db = new AppDbContext(options);

        var tokenService = new SessionTokenService(new EphemeralDataProtectionProvider());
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
                ResendCooldownSeconds = cooldownSeconds,
            }),
            configuration);

        var auth = new AuthService(db, new PasswordHasher<User>(), tokenService, configuration, verification);
        return (auth, verification, emails, db);
    }

    [Fact]
    public async Task InspectAsync_returns_valid_without_consuming_token()
    {
        var (auth, verification, emails, _) = CreateServices();
        await auth.SignupAsync(new SignupRequest("Ana Silva", "ana@escola.br", "SenhaForte123"), CancellationToken.None);
        var rawToken = emails.ExtractLatestToken();

        var first = await verification.InspectAsync(rawToken, CancellationToken.None);
        var second = await verification.InspectAsync(rawToken, CancellationToken.None);

        Assert.Equal("valid", first.Status);
        Assert.Equal("signup", first.Purpose);
        Assert.Equal("ana@escola.br", first.Email);
        Assert.Equal("Ana Silva", first.UserName);
        Assert.Equal("valid", second.Status);
    }

    [Fact]
    public async Task AcceptAsync_verifies_user_and_issues_session_and_redirects()
    {
        var (auth, verification, emails, db) = CreateServices();
        await auth.SignupAsync(new SignupRequest("Ana Silva", "ana@escola.br", "SenhaForte123", "/sala/123456"), CancellationToken.None);
        var rawToken = emails.ExtractLatestToken();

        var accepted = await verification.AcceptAsync(rawToken, CancellationToken.None);

        Assert.Equal("signup", accepted.Purpose);
        Assert.Equal("/sala/123456", accepted.RedirectTo);
        Assert.False(string.IsNullOrEmpty(accepted.Token));
        Assert.Equal("ana@escola.br", accepted.User.Email);

        var user = await db.Users.SingleAsync();
        Assert.NotNull(user.EmailVerifiedAt);

        var inspectedAfter = await verification.InspectAsync(rawToken, CancellationToken.None);
        Assert.Equal("already_accepted", inspectedAfter.Status);
    }

    [Fact]
    public async Task RejectAsync_on_signup_deletes_unverified_user()
    {
        var (auth, verification, emails, db) = CreateServices();
        await auth.SignupAsync(new SignupRequest("Ana Silva", "ana@escola.br", "SenhaForte123"), CancellationToken.None);
        var rawToken = emails.ExtractLatestToken();

        var rejected = await verification.RejectAsync(rawToken, CancellationToken.None);

        Assert.Equal("signup", rejected.Purpose);
        Assert.Equal(0, await db.Users.CountAsync());
        Assert.Equal(0, await db.EmailVerificationTokens.CountAsync());
    }

    [Fact]
    public async Task RejectAsync_on_email_change_preserves_user_and_original_email()
    {
        var (_, verification, emails, db) = CreateServices();
        var user = new User { Name = "Ana Silva", Email = "ana@escola.br", EmailVerifiedAt = DateTimeOffset.UtcNow };
        db.Users.Add(user);
        await db.SaveChangesAsync();

        await verification.CreateAndSendAsync(user, "ana.nova@escola.br", EmailVerificationPurpose.EmailChange, "/perfil", CancellationToken.None);
        var rawToken = emails.ExtractLatestToken();

        var rejected = await verification.RejectAsync(rawToken, CancellationToken.None);

        Assert.Equal("email_change", rejected.Purpose);
        var reloaded = await db.Users.SingleAsync();
        Assert.Equal("ana@escola.br", reloaded.Email);
        Assert.Equal("already_rejected", (await verification.InspectAsync(rawToken, CancellationToken.None)).Status);
    }

    [Fact]
    public async Task AcceptAsync_on_email_change_updates_email()
    {
        var (_, verification, emails, db) = CreateServices();
        var user = new User { Name = "Ana Silva", Email = "ana@escola.br", EmailVerifiedAt = DateTimeOffset.UtcNow };
        db.Users.Add(user);
        await db.SaveChangesAsync();

        await verification.CreateAndSendAsync(user, "ana.nova@escola.br", EmailVerificationPurpose.EmailChange, "/perfil", CancellationToken.None);
        var rawToken = emails.ExtractLatestToken();

        var accepted = await verification.AcceptAsync(rawToken, CancellationToken.None);

        Assert.Equal("email_change", accepted.Purpose);
        Assert.Equal("ana.nova@escola.br", accepted.User.Email);
        Assert.Equal("ana.nova@escola.br", (await db.Users.SingleAsync()).Email);
    }

    [Fact]
    public async Task ResendSignupAsync_enforces_cooldown_and_supersedes_previous_token()
    {
        var (auth, verification, emails, _) = CreateServices(cooldownSeconds: 60);
        await auth.SignupAsync(new SignupRequest("Ana Silva", "ana@escola.br", "SenhaForte123"), CancellationToken.None);

        var rateLimited = await Assert.ThrowsAsync<ApiException>(
            () => verification.ResendSignupAsync("ANA@ESCOLA.BR", CancellationToken.None));
        Assert.Equal(ErrorCodes.RateLimited, rateLimited.Code);
        Assert.Equal(StatusCodes.Status429TooManyRequests, rateLimited.StatusCode);

        // Sem cooldown, reenvia e invalida o token anterior.
        var (authNoCooldown, verificationNoCooldown, emailsNoCooldown, _) = CreateServices(cooldownSeconds: 0);
        await authNoCooldown.SignupAsync(new SignupRequest("Ana Silva", "ana@escola.br", "SenhaForte123"), CancellationToken.None);
        var firstToken = emailsNoCooldown.ExtractLatestToken();

        await verificationNoCooldown.ResendSignupAsync("ANA@ESCOLA.BR", CancellationToken.None);
        var secondToken = emailsNoCooldown.ExtractLatestToken();

        Assert.NotEqual(firstToken, secondToken);
        Assert.Equal("invalid", (await verificationNoCooldown.InspectAsync(firstToken, CancellationToken.None)).Status);
        Assert.Equal("valid", (await verificationNoCooldown.InspectAsync(secondToken, CancellationToken.None)).Status);
    }
}
