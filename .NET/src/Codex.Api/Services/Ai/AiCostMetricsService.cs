using Codex.Api.Common.Errors;
using Codex.Api.Contracts.Ai;
using Codex.Api.Data;
using Codex.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Codex.Api.Services.Ai;

/// <summary>
/// Consultas administrativas de gasto financeiro (USD) e consumo de tokens de IA por usuario.
/// Alimenta <c>GET /ai/metrics/users</c> e <c>GET /ai/metrics/users/{userId}</c> (protegidas por
/// <c>x-service-token</c>).
/// </summary>
public class AiCostMetricsService(AppDbContext db, AiQuotaService quota)
{
    public const int DefaultLimit = 50;
    public const int MaxLimit = 200;

    public async Task<AiUsersCostReportResponse> GetUsersCostReportAsync(
        DateTimeOffset? from,
        DateTimeOffset? to,
        int limit,
        int offset,
        CancellationToken ct,
        DateTimeOffset? now = null)
    {
        var (windowStart, windowEnd) = ResolveWindow(from, to, now);
        var safeLimit = Math.Clamp(limit <= 0 ? DefaultLimit : limit, 1, MaxLimit);
        var safeOffset = Math.Max(0, offset);

        var grouped = await db.AiGenerations
            .AsNoTracking()
            .Where(g => g.CreatedAt >= windowStart && g.CreatedAt <= windowEnd)
            .GroupBy(g => g.UserId)
            .Select(grp => new
            {
                UserId = grp.Key,
                TotalCostUsd = grp.Sum(x => x.CostUsd),
                PromptTokens = grp.Sum(x => (long)(x.PromptTokens ?? 0)),
                CompletionTokens = grp.Sum(x => (long)(x.CompletionTokens ?? 0)),
                TotalRequests = grp.Count(),
                SucceededRequests = grp.Count(x => x.Status == AiGenerationStatus.Succeeded),
                FailedRequests = grp.Count(x => x.Status == AiGenerationStatus.Failed),
                CreditsUsed = grp.Sum(x => x.Cost),
                LastRequestAt = grp.Max(x => x.CreatedAt),
            })
            .ToListAsync(ct);

        var ordered = grouped
            .OrderByDescending(x => x.TotalCostUsd)
            .ThenByDescending(x => x.PromptTokens + x.CompletionTokens)
            .ThenByDescending(x => x.TotalRequests)
            .ToList();

        var totalCostUsd = ordered.Sum(x => x.TotalCostUsd);
        var totalPromptTokens = ordered.Sum(x => x.PromptTokens);
        var totalCompletionTokens = ordered.Sum(x => x.CompletionTokens);
        var totalRequests = ordered.Sum(x => x.TotalRequests);
        var totalFailedRequests = ordered.Sum(x => x.FailedRequests);
        var totalUsersWithSpend = ordered.Count(x => x.TotalCostUsd > 0m);

        var page = ordered.Skip(safeOffset).Take(safeLimit).ToList();
        var pageUserIds = page.Select(x => x.UserId).ToList();

        var usersById = await db.Users
            .AsNoTracking()
            .Where(u => pageUserIds.Contains(u.Id))
            .Select(u => new { u.Id, u.Name, u.Email, u.Plan })
            .ToDictionaryAsync(u => u.Id, ct);

        var userSummaries = page.Select(item =>
        {
            usersById.TryGetValue(item.UserId, out var user);
            return new AiUserCostSummaryDto(
                UserId: item.UserId,
                Name: user?.Name ?? "(usuario removido)",
                Email: user?.Email ?? string.Empty,
                Plan: (user?.Plan ?? UserPlan.Free).ToString().ToLowerInvariant(),
                TotalCostUsd: decimal.Round(item.TotalCostUsd, 8, MidpointRounding.AwayFromZero),
                PromptTokens: item.PromptTokens,
                CompletionTokens: item.CompletionTokens,
                TotalRequests: item.TotalRequests,
                SucceededRequests: item.SucceededRequests,
                FailedRequests: item.FailedRequests,
                CreditsUsed: item.CreditsUsed,
                LastRequestAt: item.LastRequestAt);
        }).ToList();

        return new AiUsersCostReportResponse(
            From: windowStart,
            To: windowEnd,
            TotalCostUsd: decimal.Round(totalCostUsd, 8, MidpointRounding.AwayFromZero),
            TotalPromptTokens: totalPromptTokens,
            TotalCompletionTokens: totalCompletionTokens,
            TotalRequests: totalRequests,
            TotalFailedRequests: totalFailedRequests,
            TotalUsersWithSpend: totalUsersWithSpend,
            Users: userSummaries);
    }

    public async Task<AiUserCostDetailResponse> GetUserCostDetailAsync(
        Guid userId,
        DateTimeOffset? from,
        DateTimeOffset? to,
        CancellationToken ct,
        DateTimeOffset? now = null)
    {
        var (windowStart, windowEnd) = ResolveWindow(from, to, now);

        var user = await db.Users
            .AsNoTracking()
            .Where(u => u.Id == userId)
            .Select(u => new { u.Id, u.Name, u.Email, u.Plan })
            .FirstOrDefaultAsync(ct);

        if (user is null)
        {
            throw new ApiException(
                StatusCodes.Status404NotFound,
                ErrorCodes.UserNotFound,
                "Usuario nao encontrado.");
        }

        var rows = await db.AiGenerations
            .AsNoTracking()
            .Where(g => g.UserId == userId && g.CreatedAt >= windowStart && g.CreatedAt <= windowEnd)
            .Select(g => new
            {
                g.Operation,
                g.Provider,
                g.Model,
                g.Status,
                g.Cost,
                g.CostUsd,
                PromptTokens = (long)(g.PromptTokens ?? 0),
                CompletionTokens = (long)(g.CompletionTokens ?? 0),
            })
            .ToListAsync(ct);

        var byOperation = rows
            .GroupBy(r => r.Operation)
            .Select(grp => new AiOperationCostBreakdownDto(
                Operation: grp.Key.ToString().ToLowerInvariant(),
                CostUsd: decimal.Round(grp.Sum(x => x.CostUsd), 8, MidpointRounding.AwayFromZero),
                PromptTokens: grp.Sum(x => x.PromptTokens),
                CompletionTokens: grp.Sum(x => x.CompletionTokens),
                Requests: grp.Count(),
                FailedRequests: grp.Count(x => x.Status == AiGenerationStatus.Failed)))
            .OrderByDescending(x => x.CostUsd)
            .ThenByDescending(x => x.Requests)
            .ToList();

        var byModel = rows
            .GroupBy(r => new { r.Provider, r.Model })
            .Select(grp => new AiModelCostBreakdownDto(
                Provider: grp.Key.Provider,
                Model: grp.Key.Model,
                CostUsd: decimal.Round(grp.Sum(x => x.CostUsd), 8, MidpointRounding.AwayFromZero),
                PromptTokens: grp.Sum(x => x.PromptTokens),
                CompletionTokens: grp.Sum(x => x.CompletionTokens),
                Requests: grp.Count()))
            .OrderByDescending(x => x.CostUsd)
            .ThenByDescending(x => x.Requests)
            .ToList();

        return new AiUserCostDetailResponse(
            UserId: user.Id,
            Name: user.Name,
            Email: user.Email,
            Plan: user.Plan.ToString().ToLowerInvariant(),
            From: windowStart,
            To: windowEnd,
            TotalCostUsd: decimal.Round(rows.Sum(x => x.CostUsd), 8, MidpointRounding.AwayFromZero),
            TotalPromptTokens: rows.Sum(x => x.PromptTokens),
            TotalCompletionTokens: rows.Sum(x => x.CompletionTokens),
            TotalRequests: rows.Count,
            SucceededRequests: rows.Count(x => x.Status == AiGenerationStatus.Succeeded),
            FailedRequests: rows.Count(x => x.Status == AiGenerationStatus.Failed),
            CreditsUsed: rows.Sum(x => x.Cost),
            ByOperation: byOperation,
            ByModel: byModel);
    }

    private (DateTimeOffset Start, DateTimeOffset End) ResolveWindow(
        DateTimeOffset? from,
        DateTimeOffset? to,
        DateTimeOffset? now)
    {
        var current = (now ?? DateTimeOffset.UtcNow).ToUniversalTime();
        var (monthStartUtc, _, _) = quota.GetPeriodBounds(current);

        var start = (from ?? monthStartUtc).ToUniversalTime();
        var end = (to ?? current).ToUniversalTime();

        if (start > end)
        {
            throw new ApiException(
                StatusCodes.Status400BadRequest,
                ErrorCodes.ValidationError,
                "Parametro 'from' nao pode ser posterior a 'to'.");
        }

        return (start, end);
    }
}
