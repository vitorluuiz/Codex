namespace Codex.Api.Domain.Entities;

public enum EmailVerificationPurpose
{
    Signup,
    EmailChange,
}

public enum EmailVerificationResolution
{
    Accepted,
    Rejected,
    Superseded,
}

/// <summary>
/// Token de uso unico para confirmacao de posse de email (cadastro inicial ou alteracao de email no perfil).
/// Apenas o hash SHA-256 do token e armazenado no banco; o valor bruto trafega somente no link enviado por email.
/// </summary>
public class EmailVerificationToken
{
    public Guid Id { get; init; } = Guid.CreateVersion7();
    public Guid UserId { get; init; }
    public User? User { get; init; }

    /// <summary>Email normalizado em caixa baixa que esta sendo validado.</summary>
    public required string TargetEmail { get; init; }

    public required EmailVerificationPurpose Purpose { get; init; }

    /// <summary>SHA-256 em hexadecimal minusculo (64 caracteres) do token enviado no link.</summary>
    public required string TokenHash { get; init; }

    /// <summary>Caminho interno seguro para redirecionar o usuario apos o aceite.</summary>
    public string? RedirectTo { get; init; }

    public DateTimeOffset ExpiresAt { get; init; }
    public DateTimeOffset CreatedAt { get; init; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? ConsumedAt { get; set; }
    public EmailVerificationResolution? Resolution { get; set; }
}
