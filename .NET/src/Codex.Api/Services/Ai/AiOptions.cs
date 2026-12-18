using Codex.Api.Domain;

namespace Codex.Api.Services.Ai;

/// <summary>
/// Secao <c>CodexApi:Ai</c>. Um perfil sem <c>BaseUrl</c>, <c>ApiKey</c> ou <c>Model</c> e tratado
/// como nao configurado (501 AI_NOT_CONFIGURED), no mesmo padrao do OAuth.
/// </summary>
public class AiOptions
{
    public const string SectionName = "CodexApi:Ai";

    public bool Enabled { get; set; } = true;
    public string DefaultProvider { get; set; } = "local";
    public string? FallbackProvider { get; set; }

    public Dictionary<string, AiProviderOptions> Providers { get; set; } = new(StringComparer.OrdinalIgnoreCase)
    {
        ["local"] = new()
        {
            BaseUrl = "http://localhost:1234/v1",
            ApiKey = "lm-studio",
            Model = "qwen2.5-7b-instruct",
            TimeoutSeconds = 120,
            MaxConcurrency = 1,
            SupportsJsonSchema = true,
            Temperature = 0.7,
            InputCostPerMillionTokensUsd = 0m,
            OutputCostPerMillionTokensUsd = 0m,
        },
        ["cloud"] = new()
        {
            BaseUrl = "https://generativelanguage.googleapis.com/v1beta/openai",
            ApiKey = string.Empty,
            Model = "gemini-2.5-flash",
            TimeoutSeconds = 45,
            MaxConcurrency = 16,
            SupportsJsonSchema = true,
            Temperature = 0.7,
            InputCostPerMillionTokensUsd = 0.30m,
            OutputCostPerMillionTokensUsd = 2.50m,
            ReasoningEffort = "none",
        },
    };

    public Dictionary<string, string> PlanProviders { get; set; } = new(StringComparer.OrdinalIgnoreCase)
    {
        ["Free"] = "local",
        ["Intermediate"] = "local",
        ["Pro"] = "cloud",
    };

    public Dictionary<string, AiModelPriceOptions> ModelPricing { get; set; } = new(StringComparer.OrdinalIgnoreCase);

    public AiQuotasOptions Quotas { get; set; } = new();
    public AiCostsOptions Costs { get; set; } = new();
    public AiGuardrailsOptions Guardrails { get; set; } = new();
    public AiModerationOptions Moderation { get; set; } = new();
    public AiMaxTokensOptions MaxTokens { get; set; } = new();
    public int MaxVariationsPerRequest { get; set; } = 5;
    public int InflightLockSeconds { get; set; } = 180;

    public AiPlanQuotaOptions GetQuotaFor(UserPlan plan) => plan switch
    {
        UserPlan.Intermediate => Quotas.Intermediate,
        UserPlan.Pro => Quotas.Pro,
        _ => Quotas.Free,
    };

    public string GetProviderNameFor(UserPlan plan)
    {
        foreach (var (key, value) in PlanProviders)
        {
            if (string.Equals(key, plan.ToString(), StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(value))
            {
                return value.Trim();
            }
        }

        return DefaultProvider;
    }

    public (decimal InputPerMillion, decimal OutputPerMillion) ResolvePricing(string providerName, string model)
    {
        if (!string.IsNullOrWhiteSpace(model))
        {
            foreach (var (key, price) in ModelPricing)
            {
                if (string.Equals(key, model.Trim(), StringComparison.OrdinalIgnoreCase))
                {
                    return (Math.Max(0m, price.InputCostPerMillionTokensUsd), Math.Max(0m, price.OutputCostPerMillionTokensUsd));
                }
            }
        }

        if (!string.IsNullOrWhiteSpace(providerName))
        {
            foreach (var (key, provider) in Providers)
            {
                if (string.Equals(key, providerName.Trim(), StringComparison.OrdinalIgnoreCase))
                {
                    return (Math.Max(0m, provider.InputCostPerMillionTokensUsd), Math.Max(0m, provider.OutputCostPerMillionTokensUsd));
                }
            }
        }

        return (0m, 0m);
    }

    public bool IsPaidProvider(string providerName, string model)
    {
        var (inputRate, outputRate) = ResolvePricing(providerName, model);
        return inputRate > 0m || outputRate > 0m;
    }

    public decimal CalculateCostUsd(string providerName, string model, int promptTokens, int completionTokens)
    {
        var (inputRate, outputRate) = ResolvePricing(providerName, model);
        if (inputRate <= 0m && outputRate <= 0m)
        {
            return 0m;
        }

        var safePrompt = Math.Max(0, promptTokens);
        var safeCompletion = Math.Max(0, completionTokens);
        var cost = (safePrompt * inputRate + safeCompletion * outputRate) / 1_000_000m;
        return decimal.Round(cost, 8, MidpointRounding.AwayFromZero);
    }
}

public class AiProviderOptions
{
    public string BaseUrl { get; set; } = string.Empty;
    public string ApiKey { get; set; } = string.Empty;
    public string Model { get; set; } = string.Empty;
    public int TimeoutSeconds { get; set; } = 60;
    public int MaxConcurrency { get; set; } = 1;
    public bool SupportsJsonSchema { get; set; } = true;
    public double Temperature { get; set; } = 0.7;
    public decimal InputCostPerMillionTokensUsd { get; set; } = 0m;
    public decimal OutputCostPerMillionTokensUsd { get; set; } = 0m;
    public string? ReasoningEffort { get; set; }

    public bool HasPaidPricing => InputCostPerMillionTokensUsd > 0m || OutputCostPerMillionTokensUsd > 0m;

    public bool IsConfigured =>
        !string.IsNullOrWhiteSpace(BaseUrl) &&
        !string.IsNullOrWhiteSpace(ApiKey) &&
        !string.IsNullOrWhiteSpace(Model);
}

public class AiModelPriceOptions
{
    public decimal InputCostPerMillionTokensUsd { get; set; }
    public decimal OutputCostPerMillionTokensUsd { get; set; }
}

public class AiGuardrailsOptions
{
    public int UserRequestsPerMinute { get; set; } = 6;
    public int UserRequestsPerHour { get; set; } = 40;
    public int GlobalRequestsPerMinute { get; set; } = 60;
    public decimal MaxDailyBudgetUsd { get; set; } = 5.00m;
    public decimal MaxMonthlyBudgetUsd { get; set; } = 50.00m;
    public int MaxReportReviewPhases { get; set; } = 60;
}

public class AiModerationOptions
{
    public bool Enabled { get; set; } = true;
    public string Mode { get; set; } = "ChatClassifier";
    public string? Provider { get; set; }
    public string BaseUrl { get; set; } = "https://api.openai.com/v1";
    public string ApiKey { get; set; } = string.Empty;
    public string Model { get; set; } = "omni-moderation-latest";
    public int CacheTtlSeconds { get; set; } = 600;
}

public class AiMaxTokensOptions
{
    public int PhaseDefault { get; set; } = 700;
    public int PhaseCode { get; set; } = 1400;
    public int VariationPerItem { get; set; } = 450;
    public int VariationCodePerItem { get; set; } = 900;
    public int QuizOptions { get; set; } = 350;
    public int ReportReviewPerPhase { get; set; } = 220;
    public int Moderation { get; set; } = 45;
}

public class AiQuotasOptions
{
    public string Period { get; set; } = "Monthly";
    public AiPlanQuotaOptions Free { get; set; } = new() { Credits = 20, DailySuggestions = 30 };
    public AiPlanQuotaOptions Intermediate { get; set; } = new() { Credits = 150, DailySuggestions = 200 };
    public AiPlanQuotaOptions Pro { get; set; } = new() { Credits = 600, DailySuggestions = 1000 };
}

public class AiPlanQuotaOptions
{
    public int Credits { get; set; } = 20;
    public int DailySuggestions { get; set; } = 30;
}

public class AiCostsOptions
{
    public int Phase { get; set; } = 1;
    public int Variation { get; set; } = 1;
    public int QuizOptions { get; set; } = 0;
    public int ReportReview { get; set; } = 1;
}
