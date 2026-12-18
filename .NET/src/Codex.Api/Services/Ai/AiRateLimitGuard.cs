using System.Collections.Concurrent;
using Codex.Api.Common.Errors;
using Codex.Api.Services.Realtime;
using Codex.Api.Services.Redis;
using StackExchange.Redis;

namespace Codex.Api.Services.Ai;

/// <summary>
/// Protecao anti-DDoS para geracao de IA em janela curta: limita rajadas por usuario
/// (por minuto e por hora, contabilizando inclusive tentativas que falham) e impoe um
/// teto global de chamadas por minuto em toda a plataforma.
/// </summary>
public interface IAiRateLimitGuard
{
    Task EnsureAllowedAsync(Guid userId, CancellationToken ct, DateTimeOffset? now = null);
}

public sealed class RedisAiRateLimitGuard(
    IRealtimeConnection connection,
    AiOptions options,
    ILogger<RedisAiRateLimitGuard> logger) : IAiRateLimitGuard
{
    private readonly InMemoryAiRateLimitGuard _fallback = new(options);

    public async Task EnsureAllowedAsync(Guid userId, CancellationToken ct, DateTimeOffset? now = null)
    {
        var utcNow = (now ?? DateTimeOffset.UtcNow).ToUniversalTime();
        var minuteBucket = utcNow.ToUnixTimeSeconds() / 60;
        var hourBucket = utcNow.ToUnixTimeSeconds() / 3600;
        var userIdText = userId.ToString("N");
        var guardrails = options.Guardrails;

        IDatabase db;
        try
        {
            db = (await connection.GetAsync(ct)).GetDatabase();
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Redis indisponivel para rate limit de IA; usando fallback em memoria.");
            await _fallback.EnsureAllowedAsync(userId, ct, utcNow);
            return;
        }

        try
        {
            if (guardrails.GlobalRequestsPerMinute > 0)
            {
                var globalKey = RedisKeys.AiGlobalMinuteRate(minuteBucket);
                var count = await IncrementWithTtlAsync(db, globalKey, TimeSpan.FromSeconds(120));
                if (count > guardrails.GlobalRequestsPerMinute)
                {
                    AiMetrics.RecordGuardrailBlock("rate_limit_global");
                    throw GlobalRateLimited();
                }
            }

            if (guardrails.UserRequestsPerMinute > 0)
            {
                var userMinuteKey = RedisKeys.AiUserMinuteRate(userIdText, minuteBucket);
                var count = await IncrementWithTtlAsync(db, userMinuteKey, TimeSpan.FromSeconds(120));
                if (count > guardrails.UserRequestsPerMinute)
                {
                    AiMetrics.RecordGuardrailBlock("rate_limit_user");
                    throw UserMinuteRateLimited();
                }
            }

            if (guardrails.UserRequestsPerHour > 0)
            {
                var userHourKey = RedisKeys.AiUserHourRate(userIdText, hourBucket);
                var count = await IncrementWithTtlAsync(db, userHourKey, TimeSpan.FromHours(2));
                if (count > guardrails.UserRequestsPerHour)
                {
                    AiMetrics.RecordGuardrailBlock("rate_limit_user");
                    throw UserHourRateLimited();
                }
            }
        }
        catch (ApiException)
        {
            throw;
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Falha ao atualizar contadores Redis de rate limit de IA; usando fallback em memoria.");
            await _fallback.EnsureAllowedAsync(userId, ct, utcNow);
        }
    }

    private static async Task<long> IncrementWithTtlAsync(IDatabase db, string key, TimeSpan ttl)
    {
        var count = await db.StringIncrementAsync(key);
        if (count == 1)
        {
            await db.KeyExpireAsync(key, ttl);
        }

        return count;
    }

    internal static ApiException GlobalRateLimited() => new(
        StatusCodes.Status429TooManyRequests,
        ErrorCodes.RateLimited,
        "O servico de IA recebeu muitas solicitacoes simultaneas. Aguarde alguns segundos.");

    internal static ApiException UserMinuteRateLimited() => new(
        StatusCodes.Status429TooManyRequests,
        ErrorCodes.RateLimited,
        "Voce enviou muitas solicitacoes de IA em sequencia. Aguarde alguns segundos.");

    internal static ApiException UserHourRateLimited() => new(
        StatusCodes.Status429TooManyRequests,
        ErrorCodes.RateLimited,
        "Voce atingiu o limite horario de solicitacoes de IA. Tente novamente mais tarde.");
}

/// <summary>Fallback em memoria quando o Redis nao esta configurado (dev local sem Redis e testes).</summary>
public sealed class InMemoryAiRateLimitGuard(AiOptions options) : IAiRateLimitGuard
{
    private sealed class BucketCounter(DateTimeOffset expiresAt)
    {
        private long _count;
        public DateTimeOffset ExpiresAt { get; } = expiresAt;
        public long Increment() => Interlocked.Increment(ref _count);
    }

    private readonly ConcurrentDictionary<string, BucketCounter> _counters = new(StringComparer.Ordinal);
    private int _opsSinceCleanup;

    public Task EnsureAllowedAsync(Guid userId, CancellationToken ct, DateTimeOffset? now = null)
    {
        var utcNow = (now ?? DateTimeOffset.UtcNow).ToUniversalTime();
        var minuteBucket = utcNow.ToUnixTimeSeconds() / 60;
        var hourBucket = utcNow.ToUnixTimeSeconds() / 3600;
        var userIdText = userId.ToString("N");
        var guardrails = options.Guardrails;

        if (Interlocked.Increment(ref _opsSinceCleanup) % 256 == 0)
        {
            PruneExpired(utcNow);
        }

        if (guardrails.GlobalRequestsPerMinute > 0)
        {
            var key = RedisKeys.AiGlobalMinuteRate(minuteBucket);
            if (Increment(key, utcNow.AddSeconds(120)) > guardrails.GlobalRequestsPerMinute)
            {
                AiMetrics.RecordGuardrailBlock("rate_limit_global");
                throw RedisAiRateLimitGuard.GlobalRateLimited();
            }
        }

        if (guardrails.UserRequestsPerMinute > 0)
        {
            var key = RedisKeys.AiUserMinuteRate(userIdText, minuteBucket);
            if (Increment(key, utcNow.AddSeconds(120)) > guardrails.UserRequestsPerMinute)
            {
                AiMetrics.RecordGuardrailBlock("rate_limit_user");
                throw RedisAiRateLimitGuard.UserMinuteRateLimited();
            }
        }

        if (guardrails.UserRequestsPerHour > 0)
        {
            var key = RedisKeys.AiUserHourRate(userIdText, hourBucket);
            if (Increment(key, utcNow.AddHours(2)) > guardrails.UserRequestsPerHour)
            {
                AiMetrics.RecordGuardrailBlock("rate_limit_user");
                throw RedisAiRateLimitGuard.UserHourRateLimited();
            }
        }

        return Task.CompletedTask;
    }

    private long Increment(string key, DateTimeOffset expiresAt)
    {
        var counter = _counters.GetOrAdd(key, _ => new BucketCounter(expiresAt));
        return counter.Increment();
    }

    private void PruneExpired(DateTimeOffset utcNow)
    {
        foreach (var (key, value) in _counters)
        {
            if (value.ExpiresAt <= utcNow)
            {
                _counters.TryRemove(key, out _);
            }
        }
    }
}
