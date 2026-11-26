namespace Codex.Api.Contracts.Auth;

public record SignupResponse(bool RequiresEmailVerification, string Email);

public record EmailVerificationTokenRequest(string Token);

public record ResendVerificationRequest(string Email);

public record EmailVerificationInspectResponse(
    string Status,
    string? Purpose,
    string? Email,
    string? UserName,
    DateTimeOffset? ExpiresAt);

public record EmailVerificationAcceptResponse(
    string Purpose,
    string Token,
    int ExpiresIn,
    UserDto User,
    string RedirectTo);

public record EmailVerificationRejectResponse(
    string Purpose,
    string Message);

public record ResendVerificationResponse(string Message);
