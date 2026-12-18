using Codex.Api.Common.Errors;
using Codex.Api.Data;
using Codex.Api.Domain;
using Codex.Api.Domain.Entities;
using Codex.Api.Services.Ai;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;

namespace Codex.Api.Tests;

public class AiRateLimitAndBudgetTests
{
    private static readonly CancellationToken Ct = CancellationToken.None;

    [Fact]
    public async Task Enforces_per_user_minute_and_hour_rate_limits()
    {
        var options = new AiOptions
        {
            Guardrails = new AiGuardrailsOptions
            {
                UserRequestsPerMinute = 2,
                UserRequestsPerHour = 3,
                GlobalRequestsPerMinute = 100,
            },
        };
        var guard = new InMemoryAiRateLimitGuard(options);
        var userId = Guid.NewGuid();
        var t0 = new DateTimeOffset(2026, 12, 11, 14, 0, 10, TimeSpan.Zero);

        await guard.EnsureAllowedAsync(userId, Ct, t0);
        await guard.EnsureAllowedAsync(userId, Ct, t0.AddSeconds(5));

        // 3a no mesmo minuto -> bloqueia por minuto
        var exMinute = await Assert.ThrowsAsync<ApiException>(() =>
            guard.EnsureAllowedAsync(userId, Ct, t0.AddSeconds(10)));
        Assert.Equal(429, exMinute.StatusCode);
        Assert.Equal(ErrorCodes.RateLimited, exMinute.Code);

        // No minuto seguinte, ainda dentro da mesma hora, permite a 3a da hora
        var tNextMinute = t0.AddMinutes(1);
        await guard.EnsureAllowedAsync(userId, Ct, tNextMinute);

        // 4a na mesma hora -> bloqueia por hora
        var exHour = await Assert.ThrowsAsync<ApiException>(() =>
            guard.EnsureAllowedAsync(userId, Ct, tNextMinute.AddSeconds(5)));
        Assert.Equal(429, exHour.StatusCode);
        Assert.Equal(ErrorCodes.RateLimited, exHour.Code);
    }

    [Fact]
    public async Task Enforces_global_minute_rate_limit_across_multiple_users()
    {
        var options = new AiOptions
        {
            Guardrails = new AiGuardrailsOptions
            {
                UserRequestsPerMinute = 10,
                UserRequestsPerHour = 100,
                GlobalRequestsPerMinute = 2,
            },
        };
        var guard = new InMemoryAiRateLimitGuard(options);
        var now = new DateTimeOffset(2026, 12, 11, 14, 5, 0, TimeSpan.Zero);

        await guard.EnsureAllowedAsync(Guid.NewGuid(), Ct, now);
        await guard.EnsureAllowedAsync(Guid.NewGuid(), Ct, now);

        var ex = await Assert.ThrowsAsync<ApiException>(() =>
            guard.EnsureAllowedAsync(Guid.NewGuid(), Ct, now));
        Assert.Equal(429, ex.StatusCode);
        Assert.Equal(ErrorCodes.RateLimited, ex.Code);
    }

    [Fact]
    public async Task Global_budget_circuit_breaker_blocks_paid_providers_but_allows_free_local_provider()
    {
        var dbOptions = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        await using var db = new AppDbContext(dbOptions);

        var user = new User { Id = Guid.NewGuid(), Name = "Prof", Email = "prof@escola.br", Plan = UserPlan.Pro };
        db.Users.Add(user);

        var now = new DateTimeOffset(2026, 12, 11, 15, 0, 0, TimeSpan.Zero);
        db.AiGenerations.Add(new AiGeneration
        {
            Id = Guid.NewGuid(),
            UserId = user.Id,
            Operation = AiOperation.Phase,
            Provider = "cloud",
            Model = "gemini-2.5-flash",
            Status = AiGenerationStatus.Succeeded,
            Cost = 1,
            CostUsd = 5.00m,
            InputJson = "{}",
            CreatedAt = now.AddMinutes(-10),
        });
        await db.SaveChangesAsync(Ct);

        var aiOptions = new AiOptions
        {
            Guardrails = new AiGuardrailsOptions
            {
                MaxDailyBudgetUsd = 5.00m,
                MaxMonthlyBudgetUsd = 50.00m,
            },
        };
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["CodexApi:DisplayUtcOffsetHours"] = "-3" })
            .Build();

        var quota = new AiQuotaService(db, aiOptions, config);

        // Provedor pago -> bloqueado pelo circuit breaker diario
        var ex = await Assert.ThrowsAsync<ApiException>(() =>
            quota.EnsureGlobalBudgetAvailableAsync(isPaidProvider: true, Ct, now));
        Assert.Equal(503, ex.StatusCode);
        Assert.Equal(ErrorCodes.AiBudgetExceeded, ex.Code);

        // Provedor gratuito (local) -> permitido
        var freeEx = await Record.ExceptionAsync(() =>
            quota.EnsureGlobalBudgetAvailableAsync(isPaidProvider: false, Ct, now));
        Assert.Null(freeEx);
    }
}
