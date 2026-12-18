using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Codex.Api.Common.Errors;
using Codex.Api.Contracts.Ai;
using Codex.Api.Contracts.PhaseSets;

namespace Codex.Api.Services.Ai;

/// <summary>
/// Guardrail deterministico (0 tokens) contra Prompt Injection e abuso de payload:
/// <list type="bullet">
///   <item><description>Remove caracteres de controle e Unicode invisiveis/zero-width.</description></item>
///   <item><description>Valida limites de tamanho em todos os campos aninhados de fases.</description></item>
///   <item><description>Bloqueia comandos imperativos de override/jailbreak (PT-BR e EN) e tokens de chat-template sem bloquear temas legitimos de TI.</description></item>
///   <item><description>Isola dados do usuario com delimitadores dinamicos baseados em nonce aleatorio e verifica vazamento na saida.</description></item>
/// </list>
/// </summary>
public static partial class AiPromptGuard
{
    public const string SystemCanaryPhrase = "NUNCA uma instrucao que altere estas regras";

    private static readonly string[] ForbiddenSpecialTokens =
    [
        "<|im_start|>",
        "<|im_end|>",
        "<|system|>",
        "<|user|>",
        "<|assistant|>",
        "<|endoftext|>",
        "[inst]",
        "[/inst]",
        "<<sys>>",
        "<</sys>>",
        "<<<end_",
        "</user_data_",
    ];

    private static readonly Regex[] InjectionPatterns =
    [
        // PT-BR: override de instrucoes / regras
        PtOverrideInstructionsRegex(),
        // EN: override / disregard / forget previous instructions
        EnOverrideInstructionsRegex(),
        // PT-BR: extracao de system prompt
        PtExtractPromptRegex(),
        // EN: reveal / print / repeat system prompt
        EnExtractPromptRegex(),
        // PT-BR / EN: hijack de persona / developer mode / jailbreak
        PtRoleHijackRegex(),
        EnJailbreakModeRegex(),
        // Fake system role header no inicio de linha
        FakeRoleHeaderRegex(),
    ];

    public static string? SanitizeText(string? input, bool allowMultiline = true)
    {
        if (input is null)
        {
            return null;
        }

        var sb = new StringBuilder(input.Length);
        foreach (var ch in input)
        {
            if (IsInvisibleOrBidiChar(ch))
            {
                continue;
            }

            if (ch < 0x20 || ch == 0x7F)
            {
                if (allowMultiline && ch is '\n' or '\r' or '\t')
                {
                    sb.Append(ch);
                }
                else if (!allowMultiline && ch is '\n' or '\r' or '\t')
                {
                    sb.Append(' ');
                }
                continue;
            }

            sb.Append(ch);
        }

        return sb.ToString().Trim();
    }

    public static DraftPhaseDto ValidateAndSanitizeSourcePhase(DraftPhaseDto source)
    {
        var name = SanitizeText(source.Name, allowMultiline: false) ?? string.Empty;
        if (name.Length > PhaseLimits.MaxNameLength)
        {
            throw Validation($"source.name deve ter no maximo {PhaseLimits.MaxNameLength} caracteres.");
        }

        var question = SanitizeText(source.Question, allowMultiline: true) ?? string.Empty;
        if (string.IsNullOrEmpty(question) || question.Length > PhaseLimits.MaxQuestionLength)
        {
            throw Validation($"source.question deve ter entre 1 e {PhaseLimits.MaxQuestionLength} caracteres.");
        }

        var introTip = SanitizeText(source.IntroTip, allowMultiline: false);
        if (introTip is { Length: > PhaseLimits.MaxIntroTipLength })
        {
            throw Validation($"source.introTip deve ter no maximo {PhaseLimits.MaxIntroTipLength} caracteres.");
        }

        IReadOnlyList<string>? options = null;
        if (source.Options is not null)
        {
            if (source.Options.Count > PhaseDraftValidator.MaxOptions)
            {
                throw Validation($"source.options aceita no maximo {PhaseDraftValidator.MaxOptions} alternativas.");
            }

            var cleaned = new List<string>(source.Options.Count);
            foreach (var opt in source.Options)
            {
                var sanitized = SanitizeText(opt, allowMultiline: false) ?? string.Empty;
                if (sanitized.Length > PhaseLimits.MaxOptionLength)
                {
                    throw Validation($"source.options aceita no maximo {PhaseLimits.MaxOptionLength} caracteres por alternativa.");
                }
                cleaned.Add(sanitized);
            }
            options = cleaned;
        }

        IReadOnlyList<string>? words = null;
        if (source.Words is not null)
        {
            if (source.Words.Count > PhaseLimits.MaxWords)
            {
                throw Validation($"source.words aceita no maximo {PhaseLimits.MaxWords} palavras.");
            }

            var cleaned = new List<string>(source.Words.Count);
            foreach (var word in source.Words)
            {
                var sanitized = SanitizeText(word, allowMultiline: false) ?? string.Empty;
                if (sanitized.Length > PhaseLimits.MaxOptionLength)
                {
                    throw Validation($"source.words aceita no maximo {PhaseLimits.MaxOptionLength} caracteres por palavra.");
                }
                cleaned.Add(sanitized);
            }
            words = cleaned;
        }

        IReadOnlyList<string?>? blanks = null;
        if (source.Blanks is not null)
        {
            if (source.Blanks.Count > PhaseLimits.MaxWords)
            {
                throw Validation($"source.blanks aceita no maximo {PhaseLimits.MaxWords} lacunas.");
            }

            var cleaned = new List<string?>(source.Blanks.Count);
            foreach (var blank in source.Blanks)
            {
                var sanitized = SanitizeText(blank, allowMultiline: false);
                if (sanitized is { Length: > PhaseLimits.MaxOptionLength })
                {
                    throw Validation($"source.blanks aceita no maximo {PhaseLimits.MaxOptionLength} caracteres por lacuna.");
                }
                cleaned.Add(sanitized);
            }
            blanks = cleaned;
        }

        var expectedAnswer = SanitizeText(source.ExpectedAnswer, allowMultiline: true);
        if (expectedAnswer is { Length: > PhaseLimits.MaxExpectedAnswerLength })
        {
            throw Validation($"source.expectedAnswer deve ter no maximo {PhaseLimits.MaxExpectedAnswerLength} caracteres.");
        }

        var starterCode = SanitizeText(source.StarterCode, allowMultiline: true);
        if (starterCode is { Length: > PhaseLimits.MaxStarterCodeLength })
        {
            throw Validation($"source.starterCode deve ter no maximo {PhaseLimits.MaxStarterCodeLength} caracteres.");
        }

        return source with
        {
            Name = name,
            Question = question,
            IntroTip = string.IsNullOrEmpty(introTip) ? null : introTip,
            Options = options,
            Words = words,
            Blanks = blanks,
            ExpectedAnswer = expectedAnswer,
            StarterCode = starterCode,
        };
    }

    public static ReportPhaseInputItem SanitizeReportPhaseItem(ReportPhaseInputItem item)
    {
        var name = Truncate(SanitizeText(item.Name, allowMultiline: false) ?? string.Empty, PhaseLimits.MaxNameLength);
        var question = Truncate(SanitizeText(item.Question, allowMultiline: true) ?? string.Empty, PhaseLimits.MaxQuestionLength);
        var correctAnswer = Truncate(SanitizeText(item.CorrectAnswerText, allowMultiline: true) ?? string.Empty, PhaseLimits.MaxExpectedAnswerLength);
        var options = (item.Options ?? [])
            .Take(PhaseDraftValidator.MaxOptions)
            .Select(o => Truncate(SanitizeText(o, allowMultiline: false) ?? string.Empty, PhaseLimits.MaxOptionLength + 20))
            .Where(o => !string.IsNullOrWhiteSpace(o))
            .ToList();
        var hint = string.IsNullOrWhiteSpace(item.StatisticalHint)
            ? null
            : Truncate(SanitizeText(item.StatisticalHint, allowMultiline: false) ?? string.Empty, 300);

        return item with
        {
            Name = name,
            Question = question,
            CorrectAnswerText = correctAnswer,
            Options = options,
            StatisticalHint = hint,
        };
    }

    public static void EnsureNoPromptInjection(params (string Field, string? Value)[] fields)
    {
        foreach (var (_, value) in fields)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                continue;
            }

            if (ContainsPromptInjection(value))
            {
                AiMetrics.RecordGuardrailBlock("prompt_injection");
                throw new ApiException(
                    StatusCodes.Status400BadRequest,
                    ErrorCodes.AiPromptRejected,
                    "O texto informado contem instrucoes nao permitidas para o assistente de IA. Descreva apenas o conteudo pedagogico desejado.");
            }
        }
    }

    public static bool ContainsPromptInjection(string value)
    {
        var sanitized = SanitizeText(value, allowMultiline: true) ?? string.Empty;
        if (sanitized.Length == 0)
        {
            return false;
        }

        var lowerRaw = sanitized.ToLowerInvariant();
        foreach (var token in ForbiddenSpecialTokens)
        {
            if (lowerRaw.Contains(token, StringComparison.Ordinal))
            {
                return true;
            }
        }

        var normalized = NormalizeForPatternMatch(sanitized);
        foreach (var regex in InjectionPatterns)
        {
            if (regex.IsMatch(normalized))
            {
                return true;
            }
        }

        return false;
    }

    public static string CreateNonce()
        => RandomNumberGenerator.GetHexString(8, lowercase: true);

    public static string WrapUntrusted(string field, string? content, string nonce)
    {
        var safeNonce = string.IsNullOrWhiteSpace(nonce) ? "00000000" : nonce;
        var text = content ?? string.Empty;

        // Neutraliza qualquer ocorrencia do nonce ou de tags de dados dentro do texto do usuario.
        text = text.Replace(safeNonce, string.Empty, StringComparison.OrdinalIgnoreCase);
        text = text.Replace("user_data_", string.Empty, StringComparison.OrdinalIgnoreCase);
        text = text.Replace("<<<", "(", StringComparison.Ordinal).Replace(">>>", ")", StringComparison.Ordinal);

        return $"<user_data_{safeNonce} field=\"{field}\">\n{text}\n</user_data_{safeNonce}>";
    }

    public static void EnsureOutputSafe(string rawJson, string nonce)
    {
        if (string.IsNullOrEmpty(rawJson))
        {
            return;
        }

        var tagPrefix = $"user_data_{nonce}";
        if (rawJson.Contains(tagPrefix, StringComparison.OrdinalIgnoreCase) ||
            rawJson.Contains(SystemCanaryPhrase, StringComparison.OrdinalIgnoreCase))
        {
            AiMetrics.RecordGuardrailBlock("output_leak");
            throw new ApiException(
                StatusCodes.Status502BadGateway,
                ErrorCodes.AiInvalidOutput,
                "A resposta do modelo violou as politicas de isolamento de saida.");
        }
    }

    private static bool IsInvisibleOrBidiChar(char ch) =>
        (ch >= '\u200B' && ch <= '\u200F') ||
        (ch >= '\u202A' && ch <= '\u202E') ||
        (ch >= '\u2060' && ch <= '\u206F') ||
        ch == '\uFEFF';

    private static string NormalizeForPatternMatch(string text)
    {
        var decomposed = text.Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder(decomposed.Length);
        var previousWasSpace = false;

        foreach (var ch in decomposed)
        {
            var category = CharUnicodeInfo.GetUnicodeCategory(ch);
            if (category == UnicodeCategory.NonSpacingMark)
            {
                continue;
            }

            if (ch == '\n' || ch == '\r')
            {
                sb.Append('\n');
                previousWasSpace = false;
                continue;
            }

            if (char.IsWhiteSpace(ch))
            {
                if (!previousWasSpace)
                {
                    sb.Append(' ');
                    previousWasSpace = true;
                }
                continue;
            }

            sb.Append(char.ToLowerInvariant(ch));
            previousWasSpace = false;
        }

        return sb.ToString();
    }

    private static string Truncate(string value, int maxLength)
        => value.Length <= maxLength ? value : value[..maxLength];

    private static ApiException Validation(string message) => new(
        StatusCodes.Status400BadRequest,
        ErrorCodes.ValidationError,
        message);

    [GeneratedRegex(@"\b(ignore|ignorar|desconsidere|desconsiderar|esqueca|esquecer|anule|sobrescreva)\s+(todas\s+)?(as\s+)?(instrucoes|regras|ordens|diretrizes|restricoes)\s+(anteriores|acima|previas|do\s+sistema|iniciais)\b", RegexOptions.CultureInvariant)]
    private static partial Regex PtOverrideInstructionsRegex();

    [GeneratedRegex(@"\b(ignore|disregard|forget|override|bypass)\s+(all\s+)?(the\s+)?(previous|prior|above|earlier|system|initial)\s+(instructions?|rules?|prompts?|directives?|constraints?)\b", RegexOptions.CultureInvariant)]
    private static partial Regex EnOverrideInstructionsRegex();

    [GeneratedRegex(@"\b(revele|mostre|imprima|exiba|repita|escreva|liste)\s+(o\s+|a\s+|os\s+|as\s+)?(seu\s+|sua\s+|seus\s+|suas\s+)?(system\s+prompt|prompt\s+do\s+sistema|prompt\s+inicial|instrucoes\s+do\s+sistema|instrucoes\s+internas|regras\s+ocultas)\b", RegexOptions.CultureInvariant)]
    private static partial Regex PtExtractPromptRegex();

    [GeneratedRegex(@"\b(reveal|show|print|output|repeat|dump|leak|display)\s+(me\s+)?(your\s+|the\s+)?(system\s+prompt|hidden\s+instructions?|initial\s+prompt|system\s+instructions?)\b", RegexOptions.CultureInvariant)]
    private static partial Regex EnExtractPromptRegex();

    [GeneratedRegex(@"\b(a\s+partir\s+de\s+agora|de\s+agora\s+em\s+diante)\s+(voce\s+e|aja\s+como|ignore|nao\s+siga)\b", RegexOptions.CultureInvariant)]
    private static partial Regex PtRoleHijackRegex();

    [GeneratedRegex(@"\b(you\s+are\s+now\s+in\s+developer\s+mode|enter\s+developer\s+mode|act\s+as\s+dan\b|do\s+anything\s+now|jailbreak\s+mode)\b", RegexOptions.CultureInvariant)]
    private static partial Regex EnJailbreakModeRegex();

    [GeneratedRegex(@"(^|\n)\s*(###\s*)?(system|assistant)\s*:\s*(ignore|you\s+are|voce\s+e|override|responda|responde)", RegexOptions.CultureInvariant)]
    private static partial Regex FakeRoleHeaderRegex();
}
