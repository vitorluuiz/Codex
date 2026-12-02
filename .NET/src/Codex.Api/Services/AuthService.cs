using Codex.Api.Common.Auth;
using Codex.Api.Common.Errors;
using Codex.Api.Common.Validation;
using Codex.Api.Contracts;
using Codex.Api.Contracts.Auth;
using Codex.Api.Data;
using Codex.Api.Data.Configurations;
using Codex.Api.Domain.Entities;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Codex.Api.Services;

/// <summary>api-rest.md secao 2. Login emite sessao apos email verificado; signup cria conta pendente e envia email de validacao.</summary>
public class AuthService(
    AppDbContext db,
    IPasswordHasher<User> passwordHasher,
    ISessionTokenService tokenService,
    IConfiguration configuration,
    EmailVerificationService emailVerification)
{
    private const int MaxNameLength = 120;

    public async Task<AuthResponse> LoginAsync(LoginRequest request, CancellationToken ct)
    {
        var email = EmailNormalizer.Normalize(request.Email);
        var user = await db.Users.SingleOrDefaultAsync(u => u.Email == email, ct);
        if (user is null || user.PasswordHash is null || !VerifyPassword(user, user.PasswordHash, request.Password))
        {
            throw new ApiException(StatusCodes.Status401Unauthorized, ErrorCodes.InvalidCredentials, "Email ou senha incorretos.");
        }

        if (user.EmailVerifiedAt is null)
        {
            throw new ApiException(
                StatusCodes.Status403Forbidden,
                ErrorCodes.EmailNotVerified,
                "Confirme seu email antes de entrar. Verifique sua caixa de entrada.");
        }

        return IssueUserSession(user, request.RememberMe);
    }

    public async Task<SignupResponse> SignupAsync(SignupRequest request, CancellationToken ct)
    {
        var name = (request.Name ?? string.Empty).Trim();
        if (name.Length is 0 || name.Length > MaxNameLength)
        {
            throw new ApiException(StatusCodes.Status400BadRequest, ErrorCodes.ValidationError, $"name deve ter entre 1 e {MaxNameLength} caracteres.");
        }

        var email = EmailNormalizer.Normalize(request.Email);
        if (!EmailNormalizer.IsPlausible(email))
        {
            throw new ApiException(StatusCodes.Status400BadRequest, ErrorCodes.ValidationError, "Email invalido.");
        }

        PasswordValidator.ValidateOrThrow(request.Password);

        var existing = await db.Users.SingleOrDefaultAsync(u => u.Email == email, ct);
        if (existing is not null)
        {
            if (existing.EmailVerifiedAt is not null)
            {
                throw new ApiException(StatusCodes.Status409Conflict, ErrorCodes.EmailAlreadyUsed, "Ja existe uma conta com este email.");
            }

            var now = DateTimeOffset.UtcNow;
            var hasActiveToken = await db.EmailVerificationTokens.AnyAsync(
                t => t.UserId == existing.Id
                     && t.Purpose == EmailVerificationPurpose.Signup
                     && t.ConsumedAt == null
                     && t.ExpiresAt > now,
                ct);

            if (hasActiveToken)
            {
                throw new ApiException(StatusCodes.Status409Conflict, ErrorCodes.EmailAlreadyUsed, "Ja existe uma conta com este email.");
            }

            // Conta pendente cujo link de confirmacao ja expirou: remove para liberar o email.
            db.Users.Remove(existing);
            await db.SaveChangesAsync(ct);
        }

        var user = new User
        {
            Name = name,
            Email = email,
            AvatarIndex = 0,
            EmailVerifiedAt = null,
        };
        user.PasswordHash = passwordHasher.HashPassword(user, request.Password);

        db.Users.Add(user);

        try
        {
            await emailVerification.CreateAndSendAsync(
                user,
                email,
                EmailVerificationPurpose.Signup,
                request.RedirectTo,
                ct);
        }
        catch (DbUpdateException exception) when (IsDuplicateEmail(exception))
        {
            throw new ApiException(StatusCodes.Status409Conflict, ErrorCodes.EmailAlreadyUsed, "Ja existe uma conta com este email.");
        }

        return new SignupResponse(RequiresEmailVerification: true, Email: email);
    }

    private bool VerifyPassword(User user, string hash, string providedPassword)
        => passwordHasher.VerifyHashedPassword(user, hash, providedPassword) != PasswordVerificationResult.Failed;

    /// <summary>Publico porque o login social (OAuthService) emite exatamente a mesma sessao ao fim do fluxo.</summary>
    public AuthResponse IssueUserSession(User user, bool rememberMe)
        => IssueUserSession(user, rememberMe, tokenService, configuration);

    public static AuthResponse IssueUserSession(
        User user,
        bool rememberMe,
        ISessionTokenService tokenService,
        IConfiguration configuration)
    {
        var lifetime = rememberMe
            ? TimeSpan.FromDays(configuration.GetValue("CodexApi:UserSessionRememberMeLifetimeDays", 30))
            : TimeSpan.FromHours(configuration.GetValue("CodexApi:UserSessionDefaultLifetimeHours", 12));

        var expiresAt = DateTimeOffset.UtcNow.Add(lifetime);
        var token = tokenService.Issue(new SessionTokenPayload(user.Id, null, null, expiresAt));

        return new AuthResponse(token, (int)lifetime.TotalSeconds, ToDto(user));
    }

    public static UserDto ToDto(User user, bool includeEmail = true, string? pendingEmail = null)
        => new(
            user.Id,
            user.Name,
            includeEmail ? user.Email : string.Empty,
            user.AvatarIndex,
            user.Plan,
            user.Audience,
            includeEmail ? pendingEmail : null);

    private static bool IsDuplicateEmail(DbUpdateException exception)
        => exception.InnerException is PostgresException
        {
            SqlState: PostgresErrorCodes.UniqueViolation,
            ConstraintName: UserConfiguration.UniqueEmailIndex,
        };
}
