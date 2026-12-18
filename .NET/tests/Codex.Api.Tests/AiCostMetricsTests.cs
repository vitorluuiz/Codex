using System.Security.Claims;
using System.Text.Json.Nodes;
using Codex.Api.Common.Auth;
using Codex.Api.Common.Errors;
using Codex.Api.Contracts.Ai;
using Codex.Api.Data;
using Codex.Api.Domain;
using Codex.Api.Domain.Entities;
using Codex.Api.Services.Ai;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;

namespace Codex.Api.Tests;

public class AiCostMetricsTests
{
    private static readonly CancellationToken Ct = CancellationToken.None;

    [Fact]
    public async Task Accumulates_tokens_and_usd_cost_across_retries_and_even_on_failed_validation()
    {
        var options = new AiOptions
        {
            DefaultProvider = "cloud",
            PlanProviders = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            {
                ["Pro"] = "cloud",
            },
            Moderation = new AiModerationOptions { Enabled = true, Mode = "LexicalOnly" },
        };
        options.Providers["cloud"].ApiKey = "test-key";
        options.Providers["cloud"].InputCostPerMillionTokensUsd = 1.00m;  // $1 / 1M input
        options.Providers["cloud"].OutputCostPerMillionTokensUsd = 4.00m; // $4 / 1M output

        var dbOptions = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        await using var db = new AppDbContext(dbOptions);

        var user = new User { Id = Guid.NewGuid(), Name = "Prof. Ana", Email = "ana@escola.br", Plan = UserPlan.Pro };
        db.Users.Add(user);
        await db.SaveChangesAsync(Ct);

        var principal = new ClaimsPrincipal(
            new ClaimsIdentity([new Claim(CodexClaimTypes.UserId, user.Id.ToString())], "test"));

        var fakeChat = new QueueFakeChatClient();
        // Tentativa 1 (invalida) + Tentativa 2 (valida)
        fakeChat.Enqueue("""{"name":"Bad","question":"Q?","options":["A","B"],"correctIndexes":[0,1]}""", 1_000, 500);
        fakeChat.Enqueue("""{"name":"Good","question":"Q?","introTip":"","options":["A","B","C"],"correctIndexes":[0]}""", 1_200, 600);

        // Segunda operacao: ambas as tentativas falham na validacao -> Cost = 0 creditos, mas CostUsd registra as 2 chamadas!
        fakeChat.Enqueue("""{"invalid":true}""", 500, 250);
        fakeChat.Enqueue("""{"invalid":true}""", 500, 250);

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["CodexApi:DisplayUtcOffsetHours"] = "-3" })
            .Build();

        var router = new AiProviderRouter(options);
        var quota = new AiQuotaService(db, options, config);
        var ai = new AiService(
            db,
            options,
            router,
            quota,
            new InMemoryAiInflightLock(options),
            new InMemoryAiRateLimitGuard(options),
            new AiContentModerator(options, router, fakeChat, new DummyHttpFactory(), NullLogger<AiContentModerator>.Instance),
            fakeChat,
            NullLogger<AiService>.Instance);

        var now = new DateTimeOffset(2026, 12, 11, 15, 0, 0, TimeSpan.Zero);

        var ok = await ai.GeneratePhaseAsync(new GeneratePhaseRequest(PhaseKind.Quiz, "Matematica"), principal, Ct, now);
        var okRow = await db.AiGenerations.SingleAsync(g => g.Id == ok.GenerationId, Ct);

        // Prompt = 1000 + 1200 = 2200 -> $0.0022; Completion = 500 + 600 = 1100 -> $0.0044; Total = $0.0066
        Assert.Equal(2_200, okRow.PromptTokens);
        Assert.Equal(1_100, okRow.CompletionTokens);
        Assert.Equal(0.0066m, okRow.CostUsd);
        Assert.Equal(1, okRow.Cost);

        await Assert.ThrowsAsync<ApiException>(() =>
            ai.GeneratePhaseAsync(new GeneratePhaseRequest(PhaseKind.Quiz, "Fisica"), principal, Ct, now.AddSeconds(1)));

        var failedRow = await db.AiGenerations.SingleAsync(g => g.Status == AiGenerationStatus.Failed, Ct);
        // Prompt = 1000 -> $0.001; Completion = 500 -> $0.002; Total = $0.003; Creditos cobrados = 0
        Assert.Equal(0, failedRow.Cost);
        Assert.Equal(1_000, failedRow.PromptTokens);
        Assert.Equal(500, failedRow.CompletionTokens);
        Assert.Equal(0.003m, failedRow.CostUsd);
    }

    [Fact]
    public async Task Returns_per_user_usd_cost_ranking_and_detail_breakdowns_filtered_by_window()
    {
        var dbOptions = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        await using var db = new AppDbContext(dbOptions);

        var u1 = new User { Id = Guid.NewGuid(), Name = "Prof. Heavy", Email = "heavy@escola.br", Plan = UserPlan.Pro };
        var u2 = new User { Id = Guid.NewGuid(), Name = "Prof. Light", Email = "light@escola.br", Plan = UserPlan.Free };
        db.Users.AddRange(u1, u2);

        var now = new DateTimeOffset(2026, 12, 11, 15, 0, 0, TimeSpan.Zero);

        db.AiGenerations.AddRange(
            new AiGeneration
            {
                Id = Guid.NewGuid(),
                UserId = u1.Id,
                Operation = AiOperation.Phase,
                Provider = "cloud",
                Model = "gemini-2.5-flash",
                Status = AiGenerationStatus.Succeeded,
                Cost = 1,
                CostUsd = 0.0125m,
                PromptTokens = 5_000,
                CompletionTokens = 2_000,
                InputJson = "{}",
                CreatedAt = now.AddHours(-2),
            },
            new AiGeneration
            {
                Id = Guid.NewGuid(),
                UserId = u1.Id,
                Operation = AiOperation.ReportReview,
                Provider = "cloud",
                Model = "gemini-2.5-flash",
                Status = AiGenerationStatus.Failed,
                Cost = 0,
                CostUsd = 0.0050m,
                PromptTokens = 2_000,
                CompletionTokens = 500,
                InputJson = "{}",
                CreatedAt = now.AddHours(-1),
            },
            new AiGeneration
            {
                Id = Guid.NewGuid(),
                UserId = u2.Id,
                Operation = AiOperation.QuizOptions,
                Provider = "cloud",
                Model = "gemini-2.5-flash",
                Status = AiGenerationStatus.Succeeded,
                Cost = 0,
                CostUsd = 0.0020m,
                PromptTokens = 1_000,
                CompletionTokens = 200,
                InputJson = "{}",
                CreatedAt = now.AddHours(-3),
            },
            // Mes anterior: fora da janela padrao
            new AiGeneration
            {
                Id = Guid.NewGuid(),
                UserId = u2.Id,
                Operation = AiOperation.Phase,
                Provider = "cloud",
                Model = "gemini-2.5-flash",
                Status = AiGenerationStatus.Succeeded,
                Cost = 1,
                CostUsd = 9.99m,
                PromptTokens = 100_000,
                CompletionTokens = 50_000,
                InputJson = "{}",
                CreatedAt = now.AddMonths(-1),
            });
        await db.SaveChangesAsync(Ct);

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["CodexApi:DisplayUtcOffsetHours"] = "-3" })
            .Build();
        var quota = new AiQuotaService(db, new AiOptions(), config);
        var metricsService = new AiCostMetricsService(db, quota);

        var report = await metricsService.GetUsersCostReportAsync(null, null, 50, 0, Ct, now);

        Assert.Equal(0.0195m, report.TotalCostUsd);
        Assert.Equal(8_000, report.TotalPromptTokens);
        Assert.Equal(2_700, report.TotalCompletionTokens);
        Assert.Equal(3, report.TotalRequests);
        Assert.Equal(1, report.TotalFailedRequests);
        Assert.Equal(2, report.TotalUsersWithSpend);
        Assert.Equal(2, report.Users.Count);

        // Ordenado do maior gasto USD para o menor
        Assert.Equal(u1.Id, report.Users[0].UserId);
        Assert.Equal(0.0175m, report.Users[0].TotalCostUsd);
        Assert.Equal(u2.Id, report.Users[1].UserId);
        Assert.Equal(0.0020m, report.Users[1].TotalCostUsd);

        var detail = await metricsService.GetUserCostDetailAsync(u1.Id, null, null, Ct, now);
        Assert.Equal(0.0175m, detail.TotalCostUsd);
        Assert.Equal(2, detail.ByOperation.Count);
        Assert.Single(detail.ByModel);
        Assert.Equal("gemini-2.5-flash", detail.ByModel[0].Model);
    }

    [Fact]
    public async Task ReportReview_enforces_max_phases_cap_and_maps_compact_output_without_phaseId()
    {
        var options = new AiOptions
        {
            Guardrails = new AiGuardrailsOptions { MaxReportReviewPhases = 2 },
            Moderation = new AiModerationOptions { Enabled = true, Mode = "LexicalOnly" },
        };

        var dbOptions = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        await using var db = new AppDbContext(dbOptions);
        var user = new User { Id = Guid.NewGuid(), Name = "Prof", Email = "p@e.br", Plan = UserPlan.Free };
        db.Users.Add(user);
        await db.SaveChangesAsync(Ct);

        var principal = new ClaimsPrincipal(
            new ClaimsIdentity([new Claim(CodexClaimTypes.UserId, user.Id.ToString())], "test"));
        var fakeChat = new QueueFakeChatClient();
        // Resposta compacta SEM "phaseId", apenas "phaseNumber"
        fakeChat.Enqueue("""
        {
          "phases": [
            {
              "phaseNumber": 1,
              "verdict": "ok",
              "spelling": [],
              "conceptual": [],
              "clarity": [],
              "answerKey": "ok",
              "answerKeyNote": "",
              "suggestedRewrite": ""
            }
          ]
        }
        """, 120, 40);

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["CodexApi:DisplayUtcOffsetHours"] = "-3" })
            .Build();
        var router = new AiProviderRouter(options);
        var quota = new AiQuotaService(db, options, config);
        var ai = new AiService(
            db,
            options,
            router,
            quota,
            new InMemoryAiInflightLock(options),
            new InMemoryAiRateLimitGuard(options),
            new AiContentModerator(options, router, fakeChat, new DummyHttpFactory(), NullLogger<AiContentModerator>.Instance),
            fakeChat,
            NullLogger<AiService>.Instance);

        var threePhases = Enumerable.Range(1, 3)
            .Select(i => new ReportPhaseInputItem($"uuid-phase-{i}", i, "quiz", $"F{i}", $"Q{i}?", "A", 80, ["[CORRETA] A", "[DISTRATOR] B"]))
            .ToList();

        // Excede teto MaxReportReviewPhases = 2
        var capEx = await Assert.ThrowsAsync<ApiException>(() =>
            ai.ReviewReportQuestionsAsync("match-1", threePhases, principal, Ct));
        Assert.Equal(400, capEx.StatusCode);
        Assert.Equal(ErrorCodes.ValidationError, capEx.Code);

        // Dentro do teto, mapeia corretamente o PhaseId original a partir de phaseNumber
        var ok = await ai.ReviewReportQuestionsAsync("match-1", [threePhases[0]], principal, Ct);
        Assert.Single(ok.AiReview.Phases);
        Assert.Equal("uuid-phase-1", ok.AiReview.Phases[0].PhaseId);
        Assert.Equal(1, ok.AiReview.Phases[0].PhaseNumber);
    }

    private sealed class QueueFakeChatClient : IAiChatClient
    {
        private readonly Queue<AiChatResult> _queue = new();

        public void Enqueue(string json, int promptTokens, int completionTokens)
            => _queue.Enqueue(new AiChatResult(json, promptTokens, completionTokens, 15));

        public Task<AiChatResult> CompleteJsonAsync(
            AiProviderOptions provider,
            string systemPrompt,
            string userPrompt,
            JsonObject jsonSchema,
            CancellationToken ct,
            AiCompletionSettings? settings = null)
            => Task.FromResult(_queue.Dequeue());
    }

    private sealed class DummyHttpFactory : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new();
    }
}
