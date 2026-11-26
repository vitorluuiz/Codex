namespace Codex.Api.Common.Validation;

/// <summary>
/// Normalizacao e validacao basica de email compartilhada entre cadastro, login, OAuth e edicao de perfil.
/// Mantem todos os enderecos em caixa baixa sem espacos nas bordas para evitar duplicidades por caixa.
/// </summary>
public static class EmailNormalizer
{
    public const int MaxLength = 256;

    public static string Normalize(string? email)
        => (email ?? string.Empty).Trim().ToLowerInvariant();

    /// <summary>
    /// Validacao estrutural minima; a prova real de posse do endereco e feita pelo link de confirmacao.
    /// </summary>
    public static bool IsPlausible(string normalizedEmail)
    {
        if (normalizedEmail.Length is 0 || normalizedEmail.Length > MaxLength || normalizedEmail.Any(char.IsWhiteSpace))
        {
            return false;
        }

        var at = normalizedEmail.IndexOf('@');
        return at > 0 && at == normalizedEmail.LastIndexOf('@') && at < normalizedEmail.Length - 1;
    }
}
