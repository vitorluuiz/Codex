using System.Security.Cryptography;
using System.Text;
using Codex.Api.Common.Auth;
using Codex.Api.Common.Errors;
using Codex.Api.Common.Validation;
using Codex.Api.Contracts.Auth;
using Codex.Api.Data;
using Codex.Api.Data.Configurations;
using Codex.Api.Domain.Entities;
using Codex.Api.Services.Email;
using Codex.Api.Services.OAuth;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Npgsql;

namespace Codex.Api.Services;

public class EmailVerificationService(
    AppDbContext db,
    IEmailSender emailSender,
    ISessionTokenService sessionTokenService,
    IOptions<EmailOptions> emailOptions,
    IConfiguration configuration)
{
    private const string DefaultRedirectTo = "/perfil";

    /// <summary>
    /// Invalida tokens pendentes anteriores do mesmo proposito, persiste um novo token (hash SHA-256)
    /// e envia o email de confirmacao. Deve ser chamado dentro de um fluxo que ja adicionou/atualizou o User no DbContext.
    /// </summary>
    public async Task<string> CreateAndSendAsync(
        User user,
        string targetEmail,
        EmailVerificationPurpose purpose,
        string? redirectTo,
        CancellationToken ct)
    {
        var now = DateTimeOffset.UtcNow;
        var opts = emailOptions.Value;
        var lifetimeHours = opts.VerificationTokenLifetimeHours > 0 ? opts.VerificationTokenLifetimeHours : 24;

        var existingActive = await db.EmailVerificationTokens
            .Where(t => t.UserId == user.Id && t.Purpose == purpose && t.ConsumedAt == null)
            .ToListAsync(ct);

        foreach (var active in existingActive)
        {
            active.ConsumedAt = now;
            active.Resolution = EmailVerificationResolution.Superseded;
        }

        var rawToken = GenerateRawToken();
        var entity = new EmailVerificationToken
        {
            UserId = user.Id,
            TargetEmail = targetEmail,
            Purpose = purpose,
            TokenHash = HashToken(rawToken),
            RedirectTo = NormalizeRedirectTo(redirectTo),
            CreatedAt = now,
            ExpiresAt = now.AddHours(lifetimeHours),
        };

        db.EmailVerificationTokens.Add(entity);
        await db.SaveChangesAsync(ct);

        var verificationUrl = BuildVerificationUrl(rawToken);
        var message = purpose == EmailVerificationPurpose.Signup
            ? EmailTemplates.BuildSignupVerification(targetEmail, user.Name, verificationUrl, lifetimeHours)
            : EmailTemplates.BuildEmailChangeVerification(targetEmail, user.Name, verificationUrl, lifetimeHours);

        await emailSender.SendAsync(message, ct);
        return rawToken;
    }

    /// <summary>
    /// Consulta o estado do token sem consumi-lo (evita que scanners/prefetchers de email ativem ou recusem a conta).
    /// </summary>
    public async Task<EmailVerificationInspectResponse> InspectAsync(string rawToken, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(rawToken))
        {
            return new EmailVerificationInspectResponse("invalid", null, null, null, null);
        }

        var hash = HashToken(rawToken.Trim());
        var token = await db.EmailVerificationTokens
            .AsNoTracking()
            .Include(t => t.User)
            .SingleOrDefaultAsync(t => t.TokenHash == hash, ct);

        if (token is null || token.User is null)
        {
            return new EmailVerificationInspectResponse("invalid", null, null, null, null);
        }

        var purpose = ToPurposeWire(token.Purpose);

        if (token.ConsumedAt is not null)
        {
            var status = token.Resolution switch
            {
                EmailVerificationResolution.Accepted => "already_accepted",
                EmailVerificationResolution.Rejected => "already_rejected",
                _ => "invalid",
            };
            return new EmailVerificationInspectResponse(status, purpose, token.TargetEmail, token.User.Name, token.ExpiresAt);
        }

        if (token.ExpiresAt <= DateTimeOffset.UtcNow)
        {
            return new EmailVerificationInspectResponse("expired", purpose, token.TargetEmail, token.User.Name, token.ExpiresAt);
        }

        return new EmailVerificationInspectResponse("valid", purpose, token.TargetEmail, token.User.Name, token.ExpiresAt);
    }

    public async Task<EmailVerificationAcceptResponse> AcceptAsync(string rawToken, CancellationToken ct)
    {
        var token = await LoadActiveTokenOrThrowAsync(rawToken, ct);
        var user = token.User!;
        var now = DateTimeOffset.UtcNow;

        if (token.Purpose == EmailVerificationPurpose.Signup)
        {
            user.EmailVerifiedAt ??= now;
            token.ConsumedAt = now;
            token.Resolution = EmailVerificationResolution.Accepted;
            await db.SaveChangesAsync(ct);

            var session = AuthService.IssueUserSession(user, rememberMe: false, sessionTokenService, configuration);
            return new EmailVerificationAcceptResponse(
                ToPurposeWire(token.Purpose),
                session.Token,
                session.ExpiresIn,
                session.User,
                NormalizeRedirectTo(token.RedirectTo));
        }

        // EmailChange
        var emailTaken = await db.Users.AnyAsync(u => u.Email == token.TargetEmail && u.Id != user.Id, ct);
        if (emailTaken)
        {
            token.ConsumedAt = now;
            token.Resolution = EmailVerificationResolution.Superseded;
            await db.SaveChangesAsync(ct);
            throw new ApiException(StatusCodes.Status409Conflict, ErrorCodes.EmailTaken, "Ja existe uma conta com este email.");
        }

        user.Email = token.TargetEmail;
        user.EmailVerifiedAt = now;
        token.ConsumedAt = now;
        token.Resolution = EmailVerificationResolution.Accepted;

        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException exception) when (IsDuplicateEmail(exception))
        {
            throw new ApiException(StatusCodes.Status409Conflict, ErrorCodes.EmailTaken, "Ja existe uma conta com este email.");
        }

        var updatedSession = AuthService.IssueUserSession(user, rememberMe: false, sessionTokenService, configuration);
        return new EmailVerificationAcceptResponse(
            ToPurposeWire(token.Purpose),
            updatedSession.Token,
            updatedSession.ExpiresIn,
            updatedSession.User,
            NormalizeRedirectTo(token.RedirectTo));
    }

    public async Task<EmailVerificationRejectResponse> RejectAsync(string rawToken, CancellationToken ct)
    {
        var token = await LoadActiveTokenOrThrowAsync(rawToken, ct);
        var user = token.User!;
        var now = DateTimeOffset.UtcNow;

        if (token.Purpose == EmailVerificationPurpose.Signup)
        {
            if (user.EmailVerifiedAt is null)
            {
                db.Users.Remove(user);
            }
            else
            {
                token.ConsumedAt = now;
                token.Resolution = EmailVerificationResolution.Rejected;
            }

            await db.SaveChangesAsync(ct);
            return new EmailVerificationRejectResponse(
                ToPurposeWire(token.Purpose),
                "Validacao recusada. A conta pendente foi removida.");
        }

        token.ConsumedAt = now;
        token.Resolution = EmailVerificationResolution.Rejected;
        await db.SaveChangesAsync(ct);

        return new EmailVerificationRejectResponse(
            ToPurposeWire(token.Purpose),
            "Alteracao de email recusada. O email atual da conta foi mantido.");
    }

    public async Task<ResendVerificationResponse> ResendSignupAsync(string rawEmail, CancellationToken ct)
    {
        var email = EmailNormalizer.Normalize(rawEmail);
        if (!EmailNormalizer.IsPlausible(email))
        {
            throw new ApiException(StatusCodes.Status400BadRequest, ErrorCodes.ValidationError, "Email invalido.");
        }

        const string genericMessage = "Se existir um cadastro pendente para este email, enviamos um novo link de confirmacao.";

        var user = await db.Users.SingleOrDefaultAsync(u => u.Email == email, ct);
        if (user is null || user.EmailVerifiedAt is not null)
        {
            return new ResendVerificationResponse(genericMessage);
        }

        var cooldownSeconds = emailOptions.Value.ResendCooldownSeconds;
        var latest = await db.EmailVerificationTokens
            .AsNoTracking()
            .Where(t => t.UserId == user.Id && t.Purpose == EmailVerificationPurpose.Signup)
            .OrderByDescending(t => t.CreatedAt)
            .FirstOrDefaultAsync(ct);

        if (latest is not null && cooldownSeconds > 0 && latest.CreatedAt.AddSeconds(cooldownSeconds) > DateTimeOffset.UtcNow)
        {
            throw new ApiException(
                StatusCodes.Status429TooManyRequests,
                ErrorCodes.RateLimited,
                "Aguarde alguns instantes antes de solicitar um novo email de confirmacao.");
        }

        await CreateAndSendAsync(user, email, EmailVerificationPurpose.Signup, latest?.RedirectTo, ct);
        return new ResendVerificationResponse(genericMessage);
    }

    public Task<string?> GetPendingEmailAsync(Guid userId, CancellationToken ct)
    {
        var now = DateTimeOffset.UtcNow;
        return db.EmailVerificationTokens
            .AsNoTracking()
            .Where(t => t.UserId == userId
                        && t.Purpose == EmailVerificationPurpose.EmailChange
                        && t.ConsumedAt == null
                        && t.ExpiresAt > now)
            .OrderByDescending(t => t.CreatedAt)
            .Select(t => t.TargetEmail)
            .FirstOrDefaultAsync(ct);
    }

    private async Task<EmailVerificationToken> LoadActiveTokenOrThrowAsync(string rawToken, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(rawToken))
        {
            throw new ApiException(StatusCodes.Status400BadRequest, ErrorCodes.VerificationTokenInvalid, "Link de validacao invalido.");
        }

        var hash = HashToken(rawToken.Trim());
        var token = await db.EmailVerificationTokens
            .Include(t => t.User)
            .SingleOrDefaultAsync(t => t.TokenHash == hash, ct);

        if (token is null || token.User is null || token.ConsumedAt is not null)
        {
            throw new ApiException(StatusCodes.Status400BadRequest, ErrorCodes.VerificationTokenInvalid, "Este link de validacao e invalido ou ja foi utilizado.");
        }

        if (token.ExpiresAt <= DateTimeOffset.UtcNow)
        {
            throw new ApiException(StatusCodes.Status410Gone, ErrorCodes.VerificationTokenExpired, "Este link de validacao expirou.");
        }

        return token;
    }

    private string BuildVerificationUrl(string rawToken)
    {
        var baseUrl = emailOptions.Value.AppBaseUrl;
        if (string.IsNullOrWhiteSpace(baseUrl))
        {
            baseUrl = configuration[$"{OAuthOptions.SectionName}:RedirectBaseUrl"];
        }

        if (string.IsNullOrWhiteSpace(baseUrl))
        {
            baseUrl = "http://localhost:3000";
        }

        return $"{baseUrl.TrimEnd('/')}/verificar-email?token={Uri.EscapeDataString(rawToken)}";
    }

    public static string NormalizeRedirectTo(string? redirectTo)
        => redirectTo is { Length: > 1 } value && value[0] == '/' && value[1] != '/' && !value.Contains('\\')
            ? value
            : DefaultRedirectTo;

    private static string GenerateRawToken()
    {
        var bytes = RandomNumberGenerator.GetBytes(32);
        return Convert.ToBase64String(bytes).Replace('+', '-').Replace('/', '_').TrimEnd('=');
    }

    internal static string HashToken(string rawToken)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(rawToken));
        return Convert.ToHexStringLower(bytes);
    }

    private static string ToPurposeWire(EmailVerificationPurpose purpose)
        => purpose == EmailVerificationPurpose.Signup ? "signup" : "email_change";

    private static bool IsDuplicateEmail(DbUpdateException exception)
        => exception.InnerException is PostgresException
        {
            SqlState: PostgresErrorCodes.UniqueViolation,
            ConstraintName: UserConfiguration.UniqueEmailIndex,
        };
}
