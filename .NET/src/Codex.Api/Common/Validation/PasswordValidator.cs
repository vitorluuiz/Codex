using Codex.Api.Common.Errors;

namespace Codex.Api.Common.Validation;

/// <summary>
/// Politica de senha aplicada exclusivamente no cadastro de novas senhas.
/// Nao deve ser usada no login para nao bloquear contas ja existentes criadas antes desta regra.
/// </summary>
public static class PasswordValidator
{
    public const int MinLength = 12;
    public const int MaxLength = 32;

    public const string PolicyMessage =
        "A senha deve ter entre 12 e 32 caracteres, contendo pelo menos uma letra minúscula e uma letra maiúscula.";

    public static bool IsValid(string? password)
    {
        if (string.IsNullOrEmpty(password))
        {
            return false;
        }

        if (password.Length < MinLength || password.Length > MaxLength)
        {
            return false;
        }

        var hasLower = false;
        var hasUpper = false;
        foreach (var ch in password)
        {
            if (char.IsLower(ch)) hasLower = true;
            else if (char.IsUpper(ch)) hasUpper = true;

            if (hasLower && hasUpper)
            {
                return true;
            }
        }

        return false;
    }

    public static void ValidateOrThrow(string? password)
    {
        if (!IsValid(password))
        {
            throw new ApiException(StatusCodes.Status400BadRequest, ErrorCodes.ValidationError, PolicyMessage);
        }
    }
}
