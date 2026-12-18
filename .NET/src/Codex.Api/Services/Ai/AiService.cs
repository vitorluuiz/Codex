using System.Diagnostics;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Codex.Api.Common.Auth;
using Codex.Api.Common.Errors;
using Codex.Api.Contracts.Ai;
using Codex.Api.Contracts.PhaseSets;
using Codex.Api.Data;
using Codex.Api.Domain;
using Codex.Api.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace Codex.Api.Services.Ai;

/// <summary>
/// Orquestra as operacoes de IA da plataforma:
/// <list type="bullet">
///   <item><description><c>POST /ai/phases/generate</c> — gera 1 fase a partir de tipo + topico + dificuldade + notas.</description></item>
///   <item><description><c>POST /ai/phases/variations</c> — gera de 1 a 5 variacoes de uma fase do rascunho.</description></item>
///   <item><description><c>POST /ai/quiz/options/suggest</c> — sugere alternativas para uma fase quiz.</description></item>
///   <item><description><c>POST /matches/{id}/report/ai-review</c> — audita fases de uma partida encerrada.</description></item>
/// </list>
/// Aplica guardrails de rate limit anti-DDoS, sanitizacao/anti-injection, moderacao de conteudo
/// sensivel, circuit breaker de orcamento global em USD e contabilizacao completa de tokens/USD.
/// </summary>
public class AiService(
    AppDbContext db,
    AiOptions options,
    AiProviderRouter router,
    AiQuotaService quota,
    IAiInflightLock inflightLock,
    IAiRateLimitGuard rateLimitGuard,
    IAiContentModerator contentModerator,
    IAiChatClient chatClient,
    ILogger<AiService> logger)
{
    public const int MaxTopicLength = 200;
    public const int MaxNotesLength = 500;
    public const int MaxVariationsCount = 5;
    public const int MaxQuizSuggestionsCount = 6;

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    public async Task<AiUsageDto> GetUsageAsync(
        ClaimsPrincipal principal,
        CancellationToken ct,
        DateTimeOffset? now = null)
    {
        var user = await RequireUserAsync(principal, ct);
        return await quota.GetUsageAsync(user, ct, now);
    }

    public async Task<AiPhaseResponse> GeneratePhaseAsync(
        GeneratePhaseRequest request,
        ClaimsPrincipal principal,
        CancellationToken ct,
        DateTimeOffset? now = null)
    {
        var user = await RequireUserAsync(principal, ct);
        await rateLimitGuard.EnsureAllowedAsync(user.Id, ct, now);

        var topic = AiPromptGuard.SanitizeText(request.Topic, allowMultiline: false);
        if (string.IsNullOrEmpty(topic) || topic.Length > MaxTopicLength)
        {
            throw Validation($"topic deve ter entre 1 e {MaxTopicLength} caracteres.");
        }

        var notes = AiPromptGuard.SanitizeText(request.Notes, allowMultiline: true);
        if (notes is { Length: > MaxNotesLength })
        {
            throw Validation($"notes deve ter no maximo {MaxNotesLength} caracteres.");
        }

        AiPromptGuard.EnsureNoPromptInjection(("topic", topic), ("notes", notes));

        var normalizedRequest = request with
        {
            Topic = topic,
            Notes = string.IsNullOrEmpty(notes) ? null : notes,
        };

        await using var _ = await inflightLock.AcquireAsync(user.Id, ct);

        var (providerName, provider) = router.Resolve(user.Plan);
        var cost = Math.Max(0, options.Costs.Phase);
        var currentUsage = await quota.EnsureAvailableAsync(user, AiOperation.Phase, cost, ct, now);
        await quota.EnsureGlobalBudgetAvailableAsync(options.IsPaidProvider(providerName, provider.Model), ct, now);

        var nonce = AiPromptGuard.CreateNonce();
        var systemPrompt = AiPrompts.BuildPhaseSystemPrompt(normalizedRequest.Kind, nonce);
        var userPrompt = AiPrompts.BuildGeneratePhaseUserPrompt(normalizedRequest, nonce);
        var schema = AiSchemas.ForPhase(normalizedRequest.Kind);
        var inputJson = JsonSerializer.Serialize(normalizedRequest, JsonOptions);
        var maxTokens = normalizedRequest.Kind == PhaseKind.Code
            ? options.MaxTokens.PhaseCode
            : options.MaxTokens.PhaseDefault;
        var moderationText = string.IsNullOrEmpty(normalizedRequest.Notes)
            ? normalizedRequest.Topic
            : $"{normalizedRequest.Topic}\n{normalizedRequest.Notes}";

        var (phase, generation) = await ExecuteAndRecordAsync<DraftPhaseDto>(
            user: user,
            operation: AiOperation.Phase,
            kind: normalizedRequest.Kind,
            cost: cost,
            inputJson: inputJson,
            initialProviderName: providerName,
            initialProvider: provider,
            systemPrompt: systemPrompt,
            userPrompt: userPrompt,
            nonce: nonce,
            schema: schema,
            completionSettings: new AiCompletionSettings(MaxTokens: maxTokens),
            moderationText: moderationText,
            precomputedModeration: null,
            parseAndValidate: json => AiPhaseMapper.MapAndValidatePhase(json, normalizedRequest.Kind),
            serializeResult: dto => JsonSerializer.Serialize(dto, JsonOptions),
            now: now,
            ct: ct);

        return new AiPhaseResponse(
            GenerationId: generation.Id,
            Phase: phase,
            Usage: currentUsage.After(cost));
    }

    public async Task<AiVariationsResponse> GenerateVariationsAsync(
        GenerateVariationsRequest request,
        ClaimsPrincipal principal,
        CancellationToken ct,
        DateTimeOffset? now = null)
    {
        var user = await RequireUserAsync(principal, ct);
        await rateLimitGuard.EnsureAllowedAsync(user.Id, ct, now);

        if (request.Source is null)
        {
            throw Validation("source e obrigatorio.");
        }

        var sanitizedSource = AiPromptGuard.ValidateAndSanitizeSourcePhase(request.Source);

        var varOptions = request.Options ?? new AiVariationOptions();
        if (varOptions.Count is < 1 or > MaxVariationsCount)
        {
            throw Validation($"options.count deve estar entre 1 e {MaxVariationsCount}.");
        }

        var notes = AiPromptGuard.SanitizeText(varOptions.Notes, allowMultiline: true);
        if (notes is { Length: > MaxNotesLength })
        {
            throw Validation($"options.notes deve ter no maximo {MaxNotesLength} caracteres.");
        }

        var injectionFields = new List<(string, string?)>
        {
            ("source.name", sanitizedSource.Name),
            ("source.question", sanitizedSource.Question),
            ("source.introTip", sanitizedSource.IntroTip),
            ("source.expectedAnswer", sanitizedSource.ExpectedAnswer),
            ("source.starterCode", sanitizedSource.StarterCode),
            ("options.notes", notes),
        };
        if (sanitizedSource.Options is not null)
        {
            injectionFields.AddRange(sanitizedSource.Options.Select((o, i) => ($"source.options[{i}]", (string?)o)));
        }
        if (sanitizedSource.Words is not null)
        {
            injectionFields.AddRange(sanitizedSource.Words.Select((w, i) => ($"source.words[{i}]", (string?)w)));
        }
        AiPromptGuard.EnsureNoPromptInjection([.. injectionFields]);

        var normalizedOptions = varOptions with
        {
            Notes = string.IsNullOrEmpty(notes) ? null : notes,
        };

        await using var _ = await inflightLock.AcquireAsync(user.Id, ct);

        var (providerName, provider) = router.Resolve(user.Plan);
        var baseVariationCost = Math.Max(0, options.Costs.Variation);
        var cost = normalizedOptions.Count <= 3 ? baseVariationCost : baseVariationCost * 2;

        var currentUsage = await quota.EnsureAvailableAsync(user, AiOperation.Variations, cost, ct, now);
        await quota.EnsureGlobalBudgetAvailableAsync(options.IsPaidProvider(providerName, provider.Model), ct, now);

        var nonce = AiPromptGuard.CreateNonce();
        var systemPrompt = AiPrompts.BuildVariationsSystemPrompt(sanitizedSource.Kind, normalizedOptions.Count, nonce);
        var userPrompt = AiPrompts.BuildVariationsUserPrompt(sanitizedSource, normalizedOptions, nonce);
        var schema = AiSchemas.ForVariations(sanitizedSource.Kind, normalizedOptions.Count);
        var inputJson = JsonSerializer.Serialize(new
        {
            sourceId = sanitizedSource.Id,
            kind = sanitizedSource.Kind.ToString().ToLowerInvariant(),
            options = normalizedOptions,
        }, JsonOptions);

        var perItemMaxTokens = sanitizedSource.Kind == PhaseKind.Code
            ? options.MaxTokens.VariationCodePerItem
            : options.MaxTokens.VariationPerItem;
        var maxTokens = perItemMaxTokens * normalizedOptions.Count;
        var moderationText = BuildModerationText(sanitizedSource, normalizedOptions.Notes);

        var ((phases, discarded), generation) = await ExecuteAndRecordAsync<(IReadOnlyList<DraftPhaseDto> Phases, int Discarded)>(
            user: user,
            operation: AiOperation.Variations,
            kind: sanitizedSource.Kind,
            cost: cost,
            inputJson: inputJson,
            initialProviderName: providerName,
            initialProvider: provider,
            systemPrompt: systemPrompt,
            userPrompt: userPrompt,
            nonce: nonce,
            schema: schema,
            completionSettings: new AiCompletionSettings(MaxTokens: maxTokens),
            moderationText: moderationText,
            precomputedModeration: null,
            parseAndValidate: json => AiPhaseMapper.MapAndValidateVariations(json, sanitizedSource, normalizedOptions),
            serializeResult: tuple => JsonSerializer.Serialize(new { phases = tuple.Phases, discarded = tuple.Discarded }, JsonOptions),
            now: now,
            ct: ct);

        return new AiVariationsResponse(
            GenerationId: generation.Id,
            Phases: phases,
            Discarded: discarded,
            Usage: currentUsage.After(cost));
    }

    public async Task<AiQuizOptionsResponse> SuggestQuizOptionsAsync(
        SuggestQuizOptionsRequest request,
        ClaimsPrincipal principal,
        CancellationToken ct,
        DateTimeOffset? now = null)
    {
        var user = await RequireUserAsync(principal, ct);
        await rateLimitGuard.EnsureAllowedAsync(user.Id, ct, now);

        var question = AiPromptGuard.SanitizeText(request.Question, allowMultiline: true);
        if (string.IsNullOrEmpty(question) || question.Length > PhaseLimits.MaxQuestionLength)
        {
            throw Validation($"question deve ter entre 1 e {PhaseLimits.MaxQuestionLength} caracteres.");
        }

        if (request.Count is < 1 or > MaxQuizSuggestionsCount)
        {
            throw Validation($"count deve estar entre 1 e {MaxQuizSuggestionsCount}.");
        }

        if (request.Options is { Count: > PhaseDraftValidator.MaxOptions })
        {
            throw Validation($"options aceita no maximo {PhaseDraftValidator.MaxOptions} alternativas.");
        }

        List<string>? sanitizedOptions = null;
        if (request.Options is not null)
        {
            sanitizedOptions = new List<string>(request.Options.Count);
            foreach (var opt in request.Options)
            {
                var cleaned = AiPromptGuard.SanitizeText(opt, allowMultiline: false) ?? string.Empty;
                if (cleaned.Length > PhaseLimits.MaxOptionLength)
                {
                    throw Validation($"options aceita no maximo {PhaseLimits.MaxOptionLength} caracteres por alternativa.");
                }
                sanitizedOptions.Add(cleaned);
            }
        }

        var injectionFields = new List<(string, string?)> { ("question", question) };
        if (sanitizedOptions is not null)
        {
            injectionFields.AddRange(sanitizedOptions.Select((o, i) => ($"options[{i}]", (string?)o)));
        }
        AiPromptGuard.EnsureNoPromptInjection([.. injectionFields]);

        var normalizedRequest = request with
        {
            Question = question,
            Options = sanitizedOptions,
        };

        await using var _ = await inflightLock.AcquireAsync(user.Id, ct);

        var (providerName, provider) = router.Resolve(user.Plan);
        var cost = Math.Max(0, options.Costs.QuizOptions);
        var currentUsage = await quota.EnsureAvailableAsync(user, AiOperation.QuizOptions, cost, ct, now);
        await quota.EnsureGlobalBudgetAvailableAsync(options.IsPaidProvider(providerName, provider.Model), ct, now);

        var nonce = AiPromptGuard.CreateNonce();
        var systemPrompt = AiPrompts.BuildQuizOptionsSystemPrompt(nonce);
        var userPrompt = AiPrompts.BuildQuizOptionsUserPrompt(normalizedRequest, nonce);
        var schema = AiSchemas.ForQuizOptions(normalizedRequest.Count);
        var inputJson = JsonSerializer.Serialize(new
        {
            questionLength = question.Length,
            existingOptionsCount = sanitizedOptions?.Count ?? 0,
            count = normalizedRequest.Count,
            mode = normalizedRequest.Mode.ToString().ToLowerInvariant(),
        }, JsonOptions);

        var moderationText = sanitizedOptions is { Count: > 0 }
            ? $"{question}\n{string.Join("\n", sanitizedOptions)}"
            : question;

        var (suggestions, generation) = await ExecuteAndRecordAsync<IReadOnlyList<QuizOptionSuggestionDto>>(
            user: user,
            operation: AiOperation.QuizOptions,
            kind: PhaseKind.Quiz,
            cost: cost,
            inputJson: inputJson,
            initialProviderName: providerName,
            initialProvider: provider,
            systemPrompt: systemPrompt,
            userPrompt: userPrompt,
            nonce: nonce,
            schema: schema,
            completionSettings: new AiCompletionSettings(MaxTokens: options.MaxTokens.QuizOptions),
            moderationText: moderationText,
            precomputedModeration: null,
            parseAndValidate: json => AiPhaseMapper.MapAndValidateQuizOptions(json, normalizedRequest),
            serializeResult: list => JsonSerializer.Serialize(new { suggestions = list }, JsonOptions),
            now: now,
            ct: ct);

        return new AiQuizOptionsResponse(
            GenerationId: generation.Id,
            Suggestions: suggestions,
            Usage: currentUsage.After(cost, suggestionsDelta: 1));
    }

    public async Task<AiReportReviewResponse> ReviewReportQuestionsAsync(
        string matchId,
        IReadOnlyList<ReportPhaseInputItem> phases,
        ClaimsPrincipal principal,
        CancellationToken ct,
        DateTimeOffset? now = null)
    {
        var user = await RequireUserAsync(principal, ct);
        await rateLimitGuard.EnsureAllowedAsync(user.Id, ct, now);

        if (phases is not { Count: > 0 })
        {
            throw Validation("A partida nao possui fases para revisao por IA.");
        }

        var maxPhases = options.Guardrails.MaxReportReviewPhases > 0
            ? options.Guardrails.MaxReportReviewPhases
            : 60;
        if (phases.Count > maxPhases)
        {
            throw Validation($"A revisao por IA aceita no maximo {maxPhases} fases por partida.");
        }

        var sanitizedPhases = phases.Select(AiPromptGuard.SanitizeReportPhaseItem).ToList();
        var injectionFields = new List<(string, string?)>();
        foreach (var p in sanitizedPhases)
        {
            injectionFields.Add(($"phase[{p.PhaseNumber}].question", p.Question));
            injectionFields.Add(($"phase[{p.PhaseNumber}].correctAnswer", p.CorrectAnswerText));
            foreach (var opt in p.Options)
            {
                injectionFields.Add(($"phase[{p.PhaseNumber}].option", opt));
            }
        }
        AiPromptGuard.EnsureNoPromptInjection([.. injectionFields]);

        await using var _ = await inflightLock.AcquireAsync(user.Id, ct);

        var (providerName, provider) = router.Resolve(user.Plan);
        var cost = Math.Max(0, options.Costs.ReportReview);
        var currentUsage = await quota.EnsureAvailableAsync(user, AiOperation.ReportReview, cost, ct, now);
        await quota.EnsureGlobalBudgetAvailableAsync(options.IsPaidProvider(providerName, provider.Model), ct, now);

        // Modera o conjunto de questoes uma unica vez antes do loop de lotes para economizar tokens.
        var combinedModerationText = BuildReportModerationText(sanitizedPhases);
        var modSw = Stopwatch.StartNew();
        var reportModResult = await contentModerator.ModerateAsync(combinedModerationText, providerName, provider, ct);
        modSw.Stop();

        if (!reportModResult.Allowed)
        {
            await RecordModerationBlockedAsync(
                user: user,
                operation: AiOperation.ReportReview,
                kind: PhaseKind.Quiz,
                providerName: providerName,
                provider: provider,
                inputJson: JsonSerializer.Serialize(new { matchId, phasesCount = sanitizedPhases.Count }, JsonOptions),
                modResult: reportModResult,
                latencyMs: (int)modSw.ElapsedMilliseconds,
                now: now,
                ct: ct);

            throw ContentFlagged();
        }

        var allReviewed = new List<AiPhaseReviewDto>(sanitizedPhases.Count);
        AiGeneration? lastGeneration = null;

        const int batchSize = 15;
        for (var offset = 0; offset < sanitizedPhases.Count; offset += batchSize)
        {
            var batch = sanitizedPhases.Skip(offset).Take(batchSize).ToList();
            var batchCost = offset == 0 ? cost : 0;
            var nonce = AiPromptGuard.CreateNonce();
            var systemPrompt = AiPrompts.BuildReportReviewSystemPrompt(nonce);
            var userPrompt = AiPrompts.BuildReportReviewUserPrompt(batch, nonce);
            var schema = AiSchemas.ForReportReview(batch.Count);
            var inputJson = JsonSerializer.Serialize(new
            {
                matchId,
                batchOffset = offset,
                phasesCount = batch.Count,
            }, JsonOptions);

            var maxTokens = Math.Max(300, options.MaxTokens.ReportReviewPerPhase * batch.Count);
            var (batchResult, generation) = await ExecuteAndRecordAsync<IReadOnlyList<AiPhaseReviewDto>>(
                user: user,
                operation: AiOperation.ReportReview,
                kind: PhaseKind.Quiz,
                cost: batchCost,
                inputJson: inputJson,
                initialProviderName: providerName,
                initialProvider: provider,
                systemPrompt: systemPrompt,
                userPrompt: userPrompt,
                nonce: nonce,
                schema: schema,
                completionSettings: new AiCompletionSettings(MaxTokens: maxTokens),
                moderationText: null,
                precomputedModeration: offset == 0 ? reportModResult : null,
                parseAndValidate: json => AiPhaseMapper.MapAndValidateReportReview(json, batch),
                serializeResult: list => JsonSerializer.Serialize(new { phases = list }, JsonOptions),
                now: now,
                ct: ct);

            allReviewed.AddRange(batchResult);
            lastGeneration = generation;
        }

        var reviewDto = new ReportAiReviewDto(
            GeneratedAt: (now ?? DateTimeOffset.UtcNow).UtcDateTime.ToString("O"),
            RequestedByUserId: user.Id.ToString(),
            Provider: lastGeneration?.Provider ?? providerName,
            Model: lastGeneration?.Model ?? provider.Model,
            Phases: allReviewed.OrderBy(p => p.PhaseNumber).ToList());

        return new AiReportReviewResponse(
            GenerationId: lastGeneration?.Id ?? Guid.NewGuid(),
            AiReview: reviewDto,
            Usage: currentUsage.After(cost));
    }

    public async Task RecordDecisionAsync(
        Guid generationId,
        AiDecisionRequest request,
        ClaimsPrincipal principal,
        CancellationToken ct,
        DateTimeOffset? now = null)
    {
        var user = await RequireUserAsync(principal, ct);

        if (request.AcceptedCount is < 0)
        {
            throw Validation("acceptedCount nao pode ser negativo.");
        }

        var generation = await db.AiGenerations
            .FirstOrDefaultAsync(g => g.Id == generationId && g.UserId == user.Id, ct);

        if (generation is null)
        {
            throw new ApiException(
                StatusCodes.Status404NotFound,
                ErrorCodes.AiGenerationNotFound,
                "Geracao de IA nao encontrada.");
        }

        generation.Decision = request.Decision;
        generation.DecidedAt = now ?? DateTimeOffset.UtcNow;

        await db.SaveChangesAsync(ct);
    }

    private async Task<(T Result, AiGeneration Generation)> ExecuteAndRecordAsync<T>(
        User user,
        AiOperation operation,
        PhaseKind kind,
        int cost,
        string inputJson,
        string initialProviderName,
        AiProviderOptions initialProvider,
        string systemPrompt,
        string userPrompt,
        string nonce,
        JsonObject schema,
        AiCompletionSettings completionSettings,
        string? moderationText,
        AiModerationResult? precomputedModeration,
        Func<string, T> parseAndValidate,
        Func<T, string> serializeResult,
        DateTimeOffset? now,
        CancellationToken ct)
    {
        var accumulator = new AiTokenAccumulator(options, operation);
        var activeProviderName = initialProviderName;
        var activeProvider = initialProvider;
        var sw = Stopwatch.StartNew();

        try
        {
            if (precomputedModeration?.Usage is { } preUsage)
            {
                accumulator.Add(preUsage.ProviderName, preUsage.Model, preUsage.PromptTokens, preUsage.CompletionTokens);
            }
            else if (!string.IsNullOrWhiteSpace(moderationText))
            {
                var modResult = await contentModerator.ModerateAsync(moderationText, activeProviderName, activeProvider, ct);
                if (modResult.Usage is { } modUsage)
                {
                    accumulator.Add(modUsage.ProviderName, modUsage.Model, modUsage.PromptTokens, modUsage.CompletionTokens);
                }

                if (!modResult.Allowed)
                {
                    AiMetrics.RecordGuardrailBlock("sensitive_content");
                    throw ContentFlagged();
                }
            }

            var (parsed, usedName, usedProvider) = await CallWithRetryAsync(
                activeProviderName,
                activeProvider,
                systemPrompt,
                userPrompt,
                nonce,
                schema,
                completionSettings,
                accumulator,
                parseAndValidate,
                ct);

            sw.Stop();
            var generation = new AiGeneration
            {
                Id = Guid.NewGuid(),
                UserId = user.Id,
                Operation = operation,
                Kind = kind,
                Provider = usedName,
                Model = usedProvider.Model,
                Status = AiGenerationStatus.Succeeded,
                Cost = cost,
                CostUsd = accumulator.TotalCostUsd,
                PromptTokens = accumulator.HasRecordedTokens ? accumulator.TotalPromptTokens : null,
                CompletionTokens = accumulator.HasRecordedTokens ? accumulator.TotalCompletionTokens : null,
                LatencyMs = (int)sw.ElapsedMilliseconds,
                InputJson = inputJson,
                OutputJson = serializeResult(parsed),
                CreatedAt = now ?? DateTimeOffset.UtcNow,
            };

            db.AiGenerations.Add(generation);
            await db.SaveChangesAsync(ct);

            AiMetrics.RecordGeneration(
                usedName,
                usedProvider.Model,
                operation,
                user.Plan,
                status: "succeeded",
                costUsd: accumulator.TotalCostUsd,
                durationSeconds: sw.Elapsed.TotalSeconds);

            return (parsed, generation);
        }
        catch (Exception ex) when (ex is AiProviderUnavailableException or AiProviderBusyException or ApiException)
        {
            sw.Stop();
            var apiEx = MapProviderException(ex);

            var failedProviderName = accumulator.LastProviderName ?? activeProviderName;
            var failedModel = accumulator.LastModel ?? activeProvider.Model;

            var failedGeneration = new AiGeneration
            {
                Id = Guid.NewGuid(),
                UserId = user.Id,
                Operation = operation,
                Kind = kind,
                Provider = failedProviderName,
                Model = failedModel,
                Status = AiGenerationStatus.Failed,
                Cost = 0,
                CostUsd = accumulator.TotalCostUsd,
                PromptTokens = accumulator.HasRecordedTokens ? accumulator.TotalPromptTokens : null,
                CompletionTokens = accumulator.HasRecordedTokens ? accumulator.TotalCompletionTokens : null,
                LatencyMs = (int)sw.ElapsedMilliseconds,
                ErrorCode = apiEx.Code,
                InputJson = inputJson,
                CreatedAt = now ?? DateTimeOffset.UtcNow,
            };

            db.AiGenerations.Add(failedGeneration);
            await db.SaveChangesAsync(ct);

            AiMetrics.RecordGeneration(
                failedProviderName,
                failedModel,
                operation,
                user.Plan,
                status: "failed",
                costUsd: accumulator.TotalCostUsd,
                durationSeconds: sw.Elapsed.TotalSeconds);

            throw apiEx;
        }
    }

    private async Task RecordModerationBlockedAsync(
        User user,
        AiOperation operation,
        PhaseKind kind,
        string providerName,
        AiProviderOptions provider,
        string inputJson,
        AiModerationResult modResult,
        int latencyMs,
        DateTimeOffset? now,
        CancellationToken ct)
    {
        AiMetrics.RecordGuardrailBlock("sensitive_content");
        var accumulator = new AiTokenAccumulator(options, operation);
        if (modResult.Usage is { } modUsage)
        {
            accumulator.Add(modUsage.ProviderName, modUsage.Model, modUsage.PromptTokens, modUsage.CompletionTokens);
        }

        var usedProvider = accumulator.LastProviderName ?? providerName;
        var usedModel = accumulator.LastModel ?? provider.Model;

        var failedGeneration = new AiGeneration
        {
            Id = Guid.NewGuid(),
            UserId = user.Id,
            Operation = operation,
            Kind = kind,
            Provider = usedProvider,
            Model = usedModel,
            Status = AiGenerationStatus.Failed,
            Cost = 0,
            CostUsd = accumulator.TotalCostUsd,
            PromptTokens = accumulator.HasRecordedTokens ? accumulator.TotalPromptTokens : null,
            CompletionTokens = accumulator.HasRecordedTokens ? accumulator.TotalCompletionTokens : null,
            LatencyMs = latencyMs,
            ErrorCode = ErrorCodes.AiContentFlagged,
            InputJson = inputJson,
            CreatedAt = now ?? DateTimeOffset.UtcNow,
        };

        db.AiGenerations.Add(failedGeneration);
        await db.SaveChangesAsync(ct);

        AiMetrics.RecordGeneration(
            usedProvider,
            usedModel,
            operation,
            user.Plan,
            status: "failed",
            costUsd: accumulator.TotalCostUsd,
            durationSeconds: latencyMs / 1000.0);
    }

    private async Task<(T Parsed, string ProviderName, AiProviderOptions Provider)> CallWithRetryAsync<T>(
        string providerName,
        AiProviderOptions provider,
        string systemPrompt,
        string userPrompt,
        string nonce,
        JsonObject schema,
        AiCompletionSettings completionSettings,
        AiTokenAccumulator accumulator,
        Func<string, T> parseAndValidate,
        CancellationToken ct)
    {
        var currentName = providerName;
        var currentProvider = provider;
        var currentPrompt = userPrompt;
        Exception? lastValidationError = null;

        for (var attempt = 0; attempt < 2; attempt++)
        {
            AiChatResult chatResult;
            try
            {
                await using var _ = await router.AcquireSlotAsync(currentName, currentProvider, ct);
                chatResult = await chatClient.CompleteJsonAsync(
                    currentProvider,
                    systemPrompt,
                    currentPrompt,
                    schema,
                    ct,
                    completionSettings);
            }
            catch (Exception ex) when (ex is AiProviderUnavailableException or AiProviderBusyException)
            {
                if (router.TryGetFallback(currentName, out var fallbackName, out var fallbackProvider))
                {
                    logger.LogWarning(
                        ex,
                        "Provedor de IA '{Provider}' indisponivel; recorrendo ao fallback '{Fallback}'.",
                        currentName,
                        fallbackName);

                    currentName = fallbackName;
                    currentProvider = fallbackProvider;

                    await using var _ = await router.AcquireSlotAsync(currentName, currentProvider, ct);
                    chatResult = await chatClient.CompleteJsonAsync(
                        currentProvider,
                        systemPrompt,
                        currentPrompt,
                        schema,
                        ct,
                        completionSettings);
                }
                else
                {
                    throw;
                }
            }

            // Contabiliza tokens e custo USD de TODAS as tentativas HTTP bem-sucedidas, mesmo que falhem na validacao.
            accumulator.Add(currentName, currentProvider.Model, chatResult.PromptTokens, chatResult.CompletionTokens);

            try
            {
                AiPromptGuard.EnsureOutputSafe(chatResult.Json, nonce);
                var parsed = parseAndValidate(chatResult.Json);
                return (parsed, currentName, currentProvider);
            }
            catch (ApiException ex) when (ex.Code is ErrorCodes.AiInvalidOutput or ErrorCodes.ValidationError)
            {
                lastValidationError = ex;
                logger.LogWarning(
                    "Saida do modelo falhou na validacao (tentativa {Attempt}/2): {Message}",
                    attempt + 1,
                    ex.Message);

                currentPrompt = $"{userPrompt}\n\nATENCAO: Sua resposta anterior falhou na validacao pelo seguinte motivo: {ex.Message}\nCorrija o JSON para respeitar estritamente todas as regras.";
            }
        }

        throw new ApiException(
            StatusCodes.Status502BadGateway,
            ErrorCodes.AiInvalidOutput,
            lastValidationError?.Message ?? "O modelo de IA retornou uma resposta invalida apos nova tentativa.");
    }

    private static string BuildModerationText(DraftPhaseDto source, string? notes)
    {
        var sb = new StringBuilder();
        if (!string.IsNullOrWhiteSpace(source.Name)) sb.AppendLine(source.Name);
        if (!string.IsNullOrWhiteSpace(source.Question)) sb.AppendLine(source.Question);
        if (!string.IsNullOrWhiteSpace(source.IntroTip)) sb.AppendLine(source.IntroTip);
        if (source.Options is { Count: > 0 }) sb.AppendLine(string.Join(" | ", source.Options));
        if (source.Words is { Count: > 0 }) sb.AppendLine(string.Join(" | ", source.Words));
        if (!string.IsNullOrWhiteSpace(source.ExpectedAnswer)) sb.AppendLine(source.ExpectedAnswer);
        if (!string.IsNullOrWhiteSpace(source.StarterCode)) sb.AppendLine(source.StarterCode);
        if (!string.IsNullOrWhiteSpace(notes)) sb.AppendLine(notes);
        return sb.ToString().Trim();
    }

    private static string BuildReportModerationText(IReadOnlyList<ReportPhaseInputItem> phases)
    {
        var sb = new StringBuilder();
        foreach (var p in phases)
        {
            sb.AppendLine(p.Question);
            if (p.Options.Count > 0)
            {
                sb.AppendLine(string.Join(" | ", p.Options));
            }
            if (sb.Length >= 2_500)
            {
                break;
            }
        }

        return sb.ToString().Trim();
    }

    private async Task<User> RequireUserAsync(ClaimsPrincipal principal, CancellationToken ct)
    {
        var userId = principal.GetUserId() ?? throw AccountRequired();
        var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId, ct);
        return user ?? throw AccountRequired();
    }

    private static ApiException MapProviderException(Exception ex) => ex switch
    {
        ApiException apiEx => apiEx,
        AiProviderBusyException busy => new ApiException(
            StatusCodes.Status503ServiceUnavailable,
            ErrorCodes.AiBusy,
            busy.Message),
        AiProviderUnavailableException unavail => new ApiException(
            StatusCodes.Status503ServiceUnavailable,
            ErrorCodes.AiProviderUnavailable,
            unavail.Message),
        _ => new ApiException(
            StatusCodes.Status503ServiceUnavailable,
            ErrorCodes.AiProviderUnavailable,
            "Nao foi possivel concluir a solicitacao ao provedor de IA."),
    };

    private static ApiException AccountRequired() => new(
        StatusCodes.Status403Forbidden,
        ErrorCodes.AccountRequired,
        "E preciso ter uma conta para usar recursos de IA.");

    private static ApiException Validation(string message) => new(
        StatusCodes.Status400BadRequest,
        ErrorCodes.ValidationError,
        message);

    private static ApiException ContentFlagged() => new(
        StatusCodes.Status400BadRequest,
        ErrorCodes.AiContentFlagged,
        "O conteudo informado viola as diretrizes de seguranca da plataforma.");

    private sealed class AiTokenAccumulator(AiOptions options, AiOperation operation)
    {
        public int TotalPromptTokens { get; private set; }
        public int TotalCompletionTokens { get; private set; }
        public decimal TotalCostUsd { get; private set; }
        public bool HasRecordedTokens { get; private set; }
        public string? LastProviderName { get; private set; }
        public string? LastModel { get; private set; }

        public void Add(string providerName, string model, int? promptTokens, int? completionTokens)
        {
            var pt = Math.Max(0, promptTokens ?? 0);
            var ct = Math.Max(0, completionTokens ?? 0);

            if (promptTokens.HasValue || completionTokens.HasValue)
            {
                HasRecordedTokens = true;
            }

            TotalPromptTokens += pt;
            TotalCompletionTokens += ct;
            TotalCostUsd += options.CalculateCostUsd(providerName, model, pt, ct);
            LastProviderName = providerName;
            LastModel = model;

            AiMetrics.RecordTokens(providerName, model, operation, pt, ct);
        }
    }
}
