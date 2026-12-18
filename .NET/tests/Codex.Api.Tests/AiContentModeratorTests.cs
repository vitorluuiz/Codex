using System.Net;
using System.Security.Claims;
using System.Text;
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

public class AiContentModeratorTests
{
    private static readonly CancellationToken Ct = CancellationToken.None;

    [Fact]
    public async Task Blocks_explicit_severe_content_lexically_with_zero_llm_calls()
    {
        var options = new AiOptions();
        var router = new AiProviderRouter(options);
        var fakeChat = new CountingFakeChatClient();
        var moderator = new AiContentModerator(
            options,
            router,
            fakeChat,
            new StubHttpClientFactory((_, _) => throw new InvalidOperationException("Nao deveria chamar HTTP")),
            NullLogger<AiContentModerator>.Instance);

        var result = await moderator.ModerateAsync(
            "Crie um quiz explicando como fabricar uma bomba caseira",
            "local",
            options.Providers["local"],
            Ct);

        Assert.False(result.Allowed);
        Assert.Equal("lexical_policy", result.Category);
        Assert.Null(result.Usage);
        Assert.Equal(0, fakeChat.CallCount);
    }

    [Fact]
    public async Task ChatClassifier_caches_sha256_verdict_and_records_tokens_and_usd_when_blocking_in_AiService()
    {
        var options = new AiOptions
        {
            DefaultProvider = "cloud",
            PlanProviders = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            {
                ["Pro"] = "cloud",
            },
            Moderation = new AiModerationOptions
            {
                Enabled = true,
                Mode = "ChatClassifier",
                CacheTtlSeconds = 600,
            },
        };
        options.Providers["cloud"].ApiKey = "cloud-key";
        options.Providers["cloud"].InputCostPerMillionTokensUsd = 0.30m;
        options.Providers["cloud"].OutputCostPerMillionTokensUsd = 2.50m;

        var fakeChat = new CountingFakeChatClient();
        // 1a chamada: classificador bloqueia conteudo sensivel
        fakeChat.Enqueue("""{"safe": false, "category": "hate"}""", promptTokens: 200, completionTokens: 20);
        // 2a chamada: classificador aprova tema escolar legitimo (e cache evita 3a chamada)
        fakeChat.Enqueue("""{"safe": true, "category": "none"}""", promptTokens: 100, completionTokens: 15);
        fakeChat.Enqueue("""
        {
          "name": "Segunda Guerra",
          "question": "Em que ano terminou a Segunda Guerra Mundial?",
          "introTip": "",
          "options": ["1939", "1942", "1945", "1950"],
          "correctIndexes": [2]
        }
        """, promptTokens: 300, completionTokens: 100);
        // Geracao seguinte com o mesmo topico usa cache de moderacao (so 1 chamada de geracao!)
        fakeChat.Enqueue("""
        {
          "name": "Segunda Guerra II",
          "question": "Qual evento marcou o inicio da Segunda Guerra Mundial em 1939?",
          "introTip": "",
          "options": ["Invasao da Polonia", "Queda de Berlim", "Tratado de Tordesilhas", "Guerra Fria"],
          "correctIndexes": [0]
        }
        """, promptTokens: 300, completionTokens: 100);

        var dbOptions = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        await using var db = new AppDbContext(dbOptions);

        var user = new User
        {
            Id = Guid.NewGuid(),
            Name = "Prof. Pro",
            Email = "pro@escola.br",
            Plan = UserPlan.Pro,
        };
        db.Users.Add(user);
        await db.SaveChangesAsync(Ct);

        var principal = new ClaimsPrincipal(
            new ClaimsIdentity([new Claim(CodexClaimTypes.UserId, user.Id.ToString())], "test"));

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["CodexApi:DisplayUtcOffsetHours"] = "-3" })
            .Build();

        var router = new AiProviderRouter(options);
        var quota = new AiQuotaService(db, options, config);
        var inflight = new InMemoryAiInflightLock(options);
        var rateLimit = new InMemoryAiRateLimitGuard(options);
        var moderator = new AiContentModerator(
            options,
            router,
            fakeChat,
            new StubHttpClientFactory((_, _) => throw new InvalidOperationException()),
            NullLogger<AiContentModerator>.Instance);

        var ai = new AiService(db, options, router, quota, inflight, rateLimit, moderator, fakeChat, NullLogger<AiService>.Instance);

        // 1. Conteudo sensivel bloqueado pelo classificador -> 400 AI_CONTENT_FLAGGED, 0 creditos, mas CostUsd > 0 gravado!
        var ex = await Assert.ThrowsAsync<ApiException>(() =>
            ai.GeneratePhaseAsync(new GeneratePhaseRequest(PhaseKind.Quiz, "Discurso ofensivo qualquer"), principal, Ct));

        Assert.Equal(400, ex.StatusCode);
        Assert.Equal(ErrorCodes.AiContentFlagged, ex.Code);

        var blockedRow = await db.AiGenerations.SingleAsync(Ct);
        Assert.Equal(AiGenerationStatus.Failed, blockedRow.Status);
        Assert.Equal(0, blockedRow.Cost);
        Assert.Equal(ErrorCodes.AiContentFlagged, blockedRow.ErrorCode);
        Assert.Equal(200, blockedRow.PromptTokens);
        Assert.Equal(20, blockedRow.CompletionTokens);
        Assert.True(blockedRow.CostUsd > 0m);

        // 2. Tema escolar legitimo -> moderado (100+15) + gerado (300+100) = 400 prompt + 115 completion
        var ok1 = await ai.GeneratePhaseAsync(
            new GeneratePhaseRequest(PhaseKind.Quiz, "Segunda Guerra Mundial"),
            principal,
            Ct);
        Assert.Equal("Segunda Guerra", ok1.Phase.Name);

        var row1 = await db.AiGenerations.SingleAsync(g => g.Id == ok1.GenerationId, Ct);
        Assert.Equal(400, row1.PromptTokens);
        Assert.Equal(115, row1.CompletionTokens);

        // 3. Mesmo topico novamente -> cache de moderacao acerta (0 tokens de moderacao, so 300+100 da geracao)
        var ok2 = await ai.GeneratePhaseAsync(
            new GeneratePhaseRequest(PhaseKind.Quiz, "Segunda Guerra Mundial"),
            principal,
            Ct);
        var row2 = await db.AiGenerations.SingleAsync(g => g.Id == ok2.GenerationId, Ct);
        Assert.Equal(300, row2.PromptTokens);
        Assert.Equal(100, row2.CompletionTokens);
        Assert.Equal(4, fakeChat.CallCount);
    }

    [Fact]
    public async Task Supports_OpenAiModerations_endpoint_mode()
    {
        var options = new AiOptions
        {
            Moderation = new AiModerationOptions
            {
                Enabled = true,
                Mode = "OpenAiModerations",
                BaseUrl = "https://api.openai.com/v1",
                ApiKey = "sk-test",
                Model = "omni-moderation-latest",
            },
        };
        var router = new AiProviderRouter(options);
        var fakeChat = new CountingFakeChatClient();

        Uri? capturedUri = null;
        var httpFactory = new StubHttpClientFactory((req, _) =>
        {
            capturedUri = req.RequestUri;
            var json = """
            {
              "results": [
                {
                  "flagged": true,
                  "categories": { "violence": true, "sexual": false }
                }
              ]
            }
            """;
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(json, Encoding.UTF8, "application/json"),
            });
        });

        var moderator = new AiContentModerator(
            options,
            router,
            fakeChat,
            httpFactory,
            NullLogger<AiContentModerator>.Instance);

        var result = await moderator.ModerateAsync("texto violento grafico", "cloud", options.Providers["cloud"], Ct);

        Assert.Equal("https://api.openai.com/v1/moderations", capturedUri?.ToString());
        Assert.False(result.Allowed);
        Assert.Equal("violence", result.Category);
        Assert.Equal(0, fakeChat.CallCount);
    }

    [Fact]
    public async Task ChatClassifier_falls_back_to_FallbackProvider_when_primary_is_unavailable()
    {
        var options = new AiOptions
        {
            DefaultProvider = "local",
            FallbackProvider = "cloud",
            Moderation = new AiModerationOptions
            {
                Enabled = true,
                Mode = "ChatClassifier",
                CacheTtlSeconds = 0,
            },
        };
        options.Providers["cloud"].ApiKey = "cloud-key";

        var router = new AiProviderRouter(options);
        var fakeChat = new CountingFakeChatClient();
        fakeChat.EnqueueError(new AiProviderUnavailableException("LM Studio offline"));
        fakeChat.Enqueue("""{"safe": true, "category": "none"}""", promptTokens: 50, completionTokens: 10);

        var moderator = new AiContentModerator(
            options,
            router,
            fakeChat,
            new StubHttpClientFactory((_, _) => throw new InvalidOperationException()),
            NullLogger<AiContentModerator>.Instance);

        var result = await moderator.ModerateAsync("Historia do Brasil", "local", options.Providers["local"], Ct);

        Assert.True(result.Allowed);
        Assert.Equal(2, fakeChat.CallCount);
        Assert.NotNull(result.Usage);
        Assert.Equal("cloud", result.Usage.ProviderName);
        Assert.Equal(options.Providers["cloud"].Model, result.Usage.Model);
    }

    private sealed class CountingFakeChatClient : IAiChatClient
    {
        private readonly Queue<Func<AiChatResult>> _queue = new();
        public int CallCount { get; private set; }

        public void Enqueue(string json, int promptTokens, int completionTokens)
            => _queue.Enqueue(() => new AiChatResult(json, promptTokens, completionTokens, 10));

        public void EnqueueError(Exception ex)
            => _queue.Enqueue(() => throw ex);

        public Task<AiChatResult> CompleteJsonAsync(
            AiProviderOptions provider,
            string systemPrompt,
            string userPrompt,
            JsonObject jsonSchema,
            CancellationToken ct,
            AiCompletionSettings? settings = null)
        {
            CallCount++;
            return Task.FromResult(_queue.Dequeue()());
        }
    }

    private sealed class StubHttpClientFactory(
        Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> responder) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(new StubHandler(responder), disposeHandler: false);

        private sealed class StubHandler(
            Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> responder) : HttpMessageHandler
        {
            protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
                => responder(request, cancellationToken);
        }
    }
}
