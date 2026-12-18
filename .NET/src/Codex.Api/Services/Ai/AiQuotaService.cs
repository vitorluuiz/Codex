using Codex.Api.Common.Errors;
using Codex.Api.Contracts.Ai;
using Codex.Api.Data;
using Codex.Api.Domain;
using Codex.Api.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace Codex.Api.Services.Ai;

/// <summary>
/// Calcula o consumo de creditos do periodo (mes corrente no fuso configurado em
/// <c>CodexApi:DisplayUtcOffsetHours</c>) e as sugestoes de quiz do dia. Geracoes com
/// <see cref="AiGenerationStatus.Failed"/> nao entram na soma.
/// </summary>
public class AiQuotaService(AppDbContext db, AiOptions options, IConfiguration configuration)
{
    private readonly TimeSpan _displayOffset =
        TimeSpan.FromHours(configuration.GetValue("CodexApi:DisplayUtcOffsetHours", -3.0));

    public async Task<AiUsageDto> GetUsageAsync(User user, CancellationToken ct, DateTimeOffset? now = null)
    {
        var currentInstant = now ?? DateTimeOffset.UtcNow;
        var (monthStartUtc, resetsAtUtc, dayStartUtc) = GetPeriodBounds(currentInstant);

        var planQuota = options.GetQuotaFor(user.Plan);

        var creditsUsed = await db.AiGenerations
            .AsNoTracking()
            .Where(g => g.UserId == user.Id
                        && g.Status != AiGenerationStatus.Failed
                        && g.CreatedAt >= monthStartUtc)
            .SumAsync(g => (int?)g.Cost, ct) ?? 0;

        var suggestionsUsedToday = await db.AiGenerations
            .AsNoTracking()
            .Where(g => g.UserId == user.Id
                        && g.Operation == AiOperation.QuizOptions
                        && g.Status != AiGenerationStatus.Failed
                        && g.CreatedAt >= dayStartUtc)
            .CountAsync(ct);

        return new AiUsageDto(
            Plan: user.Plan.ToString().ToLowerInvariant(),
            CreditsUsed: creditsUsed,
            CreditsLimit: planQuota.Credits,
            SuggestionsUsedToday: suggestionsUsedToday,
            SuggestionsDailyLimit: planQuota.DailySuggestions,
            ResetsAt: resetsAtUtc,
            Enabled: options.Enabled);
    }

    public async Task<AiUsageDto> EnsureAvailableAsync(
        User user,
        AiOperation operation,
        int cost,
        CancellationToken ct,
        DateTimeOffset? now = null)
    {
        var usage = await GetUsageAsync(user, ct, now);

        if (cost > 0 && usage.CreditsUsed + cost > usage.CreditsLimit)
        {
            throw new ApiException(
                StatusCodes.Status429TooManyRequests,
                ErrorCodes.AiQuotaExceeded,
                "Voce atingiu o limite de creditos de IA do seu plano neste mes.",
                usage);
        }

        if (operation is AiOperation.QuizOptions && usage.SuggestionsUsedToday >= usage.SuggestionsDailyLimit)
        {
            throw new ApiException(
                StatusCodes.Status429TooManyRequests,
                ErrorCodes.AiQuotaExceeded,
                "Voce atingiu o limite diario de sugestoes de alternativas do seu plano.",
                usage);
        }

        return usage;
    }

    /// <summary>
    /// Circuit breaker financeiro global: impede que um ataque coordenado ou bug esgote o orcamento
    /// diario/mensal em USD em provedores pagos. Provedores com tarifa zero (ex.: local) nao sao bloqueados.
    /// </summary>
    public async Task EnsureGlobalBudgetAvailableAsync(
        bool isPaidProvider,
        CancellationToken ct,
        DateTimeOffset? now = null)
    {
        if (!isPaidProvider)
        {
            return;
        }

        var guardrails = options.Guardrails;
        if (guardrails.MaxDailyBudgetUsd <= 0m && guardrails.MaxMonthlyBudgetUsd <= 0m)
        {
            return;
        }

        var (monthStartUtc, _, dayStartUtc) = GetPeriodBounds(now ?? DateTimeOffset.UtcNow);

        if (guardrails.MaxDailyBudgetUsd > 0m)
        {
            var dailySpend = await db.AiGenerations
                .AsNoTracking()
                .Where(g => g.CreatedAt >= dayStartUtc)
                .SumAsync(g => (decimal?)g.CostUsd, ct) ?? 0m;

            if (dailySpend >= guardrails.MaxDailyBudgetUsd)
            {
                AiMetrics.RecordGuardrailBlock("budget_circuit_breaker");
                throw new ApiException(
                    StatusCodes.Status503ServiceUnavailable,
                    ErrorCodes.AiBudgetExceeded,
                    "O limite diario operacional de IA foi atingido. Tente novamente mais tarde.");
            }
        }

        if (guardrails.MaxMonthlyBudgetUsd > 0m)
        {
            var monthlySpend = await db.AiGenerations
                .AsNoTracking()
                .Where(g => g.CreatedAt >= monthStartUtc)
                .SumAsync(g => (decimal?)g.CostUsd, ct) ?? 0m;

            if (monthlySpend >= guardrails.MaxMonthlyBudgetUsd)
            {
                AiMetrics.RecordGuardrailBlock("budget_circuit_breaker");
                throw new ApiException(
                    StatusCodes.Status503ServiceUnavailable,
                    ErrorCodes.AiBudgetExceeded,
                    "O limite mensal operacional de IA foi atingido. Tente novamente mais tarde.");
            }
        }
    }

    public (DateTimeOffset MonthStartUtc, DateTimeOffset ResetsAtUtc, DateTimeOffset DayStartUtc) GetPeriodBounds(DateTimeOffset instant)
    {
        var local = instant.ToOffset(_displayOffset);
        var monthStartLocal = new DateTimeOffset(local.Year, local.Month, 1, 0, 0, 0, _displayOffset);
        var nextMonthStartLocal = monthStartLocal.AddMonths(1);
        var dayStartLocal = new DateTimeOffset(local.Year, local.Month, local.Day, 0, 0, 0, _displayOffset);

        return (monthStartLocal.ToUniversalTime(), nextMonthStartLocal.ToUniversalTime(), dayStartLocal.ToUniversalTime());
    }
}
