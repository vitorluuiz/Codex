using Codex.Api.Domain;
using Prometheus;

namespace Codex.Api.Services.Ai;

/// <summary>
/// Metricas Prometheus de baixa cardinalidade para observabilidade de IA e guardrails.
/// Nao inclui <c>user_id</c>, email ou nome porque <c>/metrics</c> e isento de <c>x-service-token</c>;
/// o detalhamento por usuario fica no Postgres via <c>GET /ai/metrics/users</c>.
/// </summary>
public static class AiMetrics
{
    public static readonly Counter CostUsdTotal = Metrics.CreateCounter(
        "codex_ai_cost_usd_total",
        "Custo acumulado estimado em USD das chamadas de IA.",
        new CounterConfiguration
        {
            LabelNames = ["provider", "model", "operation", "plan", "status"],
        });

    public static readonly Counter TokensTotal = Metrics.CreateCounter(
        "codex_ai_tokens_total",
        "Total de tokens consumidos nas chamadas de IA.",
        new CounterConfiguration
        {
            LabelNames = ["provider", "model", "operation", "type"],
        });

    public static readonly Counter RequestsTotal = Metrics.CreateCounter(
        "codex_ai_requests_total",
        "Total de operacoes de IA processadas.",
        new CounterConfiguration
        {
            LabelNames = ["provider", "model", "operation", "plan", "status"],
        });

    public static readonly Counter GuardrailBlocksTotal = Metrics.CreateCounter(
        "codex_ai_guardrail_blocks_total",
        "Total de requisicoes de IA bloqueadas pelos guardrails.",
        new CounterConfiguration
        {
            LabelNames = ["reason"],
        });

    public static readonly Histogram GenerationDurationSeconds = Metrics.CreateHistogram(
        "codex_ai_generation_duration_seconds",
        "Latencia das operacoes de IA em segundos.",
        new HistogramConfiguration
        {
            LabelNames = ["provider", "operation"],
            Buckets = [0.25, 0.5, 1, 2, 5, 10, 20, 45, 90],
        });

    public static void RecordTokens(string provider, string model, AiOperation operation, int promptTokens, int completionTokens)
    {
        var p = Normalize(provider);
        var m = Normalize(model);
        var op = ToOperationLabel(operation);

        if (promptTokens > 0)
        {
            TokensTotal.WithLabels(p, m, op, "prompt").Inc(promptTokens);
        }

        if (completionTokens > 0)
        {
            TokensTotal.WithLabels(p, m, op, "completion").Inc(completionTokens);
        }
    }

    public static void RecordGeneration(
        string provider,
        string model,
        AiOperation operation,
        UserPlan plan,
        string status,
        decimal costUsd,
        double durationSeconds)
    {
        var p = Normalize(provider);
        var m = Normalize(model);
        var op = ToOperationLabel(operation);
        var pl = plan.ToString().ToLowerInvariant();
        var st = Normalize(status);

        RequestsTotal.WithLabels(p, m, op, pl, st).Inc();

        if (costUsd > 0m)
        {
            CostUsdTotal.WithLabels(p, m, op, pl, st).Inc((double)costUsd);
        }

        if (durationSeconds >= 0)
        {
            GenerationDurationSeconds.WithLabels(p, op).Observe(durationSeconds);
        }
    }

    public static void RecordGuardrailBlock(string reason)
    {
        GuardrailBlocksTotal.WithLabels(Normalize(reason)).Inc();
    }

    private static string ToOperationLabel(AiOperation operation) => operation switch
    {
        AiOperation.Phase => "phase",
        AiOperation.Variations => "variations",
        AiOperation.QuizOptions => "quiz_options",
        AiOperation.ReportReview => "report_review",
        _ => "unknown",
    };

    private static string Normalize(string? value)
        => string.IsNullOrWhiteSpace(value) ? "unknown" : value.Trim().ToLowerInvariant();
}
