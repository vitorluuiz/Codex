using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Codex.Api.Services.Ai;

public static class AiHttpClients
{
    public const string Name = "ai";
}

/// <summary>
/// Cliente unico para qualquer provedor que exponha <c>/v1/chat/completions</c> no formato da
/// OpenAI (LM Studio local, Gemini <c>/v1beta/openai</c>, OpenRouter, Groq, OpenAI).
/// </summary>
public class OpenAiCompatibleChatClient(IHttpClientFactory httpClientFactory) : IAiChatClient
{
    private readonly ConcurrentDictionary<string, bool> _unsupportedReasoningEndpoints = new(StringComparer.OrdinalIgnoreCase);

    public async Task<AiChatResult> CompleteJsonAsync(
        AiProviderOptions provider,
        string systemPrompt,
        string userPrompt,
        JsonObject jsonSchema,
        CancellationToken ct,
        AiCompletionSettings? settings = null)
    {
        var effectiveSystemPrompt = provider.SupportsJsonSchema
            ? systemPrompt
            : $"{systemPrompt}\n\nResponda APENAS com um objeto JSON valido seguindo exatamente este JSON Schema:\n{jsonSchema.ToJsonString()}";

        var responseFormat = provider.SupportsJsonSchema
            ? new JsonObject
            {
                ["type"] = "json_schema",
                ["json_schema"] = new JsonObject
                {
                    ["name"] = "codex_output",
                    ["strict"] = true,
                    ["schema"] = jsonSchema.DeepClone(),
                },
            }
            : new JsonObject
            {
                ["type"] = "json_object",
            };

        var endpoint = $"{provider.BaseUrl.TrimEnd('/')}/chat/completions";
        var temperature = settings?.TemperatureOverride ?? provider.Temperature;
        var reasoningEffort = settings?.ReasoningEffortOverride ?? provider.ReasoningEffort;
        var includeReasoningEffort =
            !string.IsNullOrWhiteSpace(reasoningEffort) &&
            !_unsupportedReasoningEndpoints.ContainsKey(endpoint);

        var payload = BuildPayload(
            provider.Model,
            temperature,
            effectiveSystemPrompt,
            userPrompt,
            responseFormat,
            settings?.MaxTokens,
            includeReasoningEffort ? reasoningEffort!.Trim() : null);

        var client = httpClientFactory.CreateClient(AiHttpClients.Name);
        var timeoutSeconds = provider.TimeoutSeconds > 0 ? provider.TimeoutSeconds : 60;
        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeoutCts.CancelAfter(TimeSpan.FromSeconds(timeoutSeconds));

        var stopwatch = Stopwatch.StartNew();
        var response = await SendAsync(client, endpoint, provider.ApiKey, payload, ct, timeoutCts.Token);

        if (response.StatusCode == HttpStatusCode.BadRequest && includeReasoningEffort)
        {
            response.Dispose();
            _unsupportedReasoningEndpoints[endpoint] = true;
            payload.Remove("reasoning_effort");
            response = await SendAsync(client, endpoint, provider.ApiKey, payload, ct, timeoutCts.Token);
        }

        using (response)
        {
            if (response.StatusCode == HttpStatusCode.TooManyRequests)
            {
                throw new AiProviderBusyException("O provedor de IA atingiu o limite de requisicoes.");
            }

            if (!response.IsSuccessStatusCode)
            {
                throw new AiProviderUnavailableException($"O provedor de IA respondeu com HTTP {(int)response.StatusCode}.");
            }

            string body;
            try
            {
                body = await response.Content.ReadAsStringAsync(timeoutCts.Token);
            }
            catch (OperationCanceledException ex) when (!ct.IsCancellationRequested)
            {
                throw new AiProviderUnavailableException("Tempo limite esgotado ao ler resposta do modelo de IA.", ex);
            }

            stopwatch.Stop();
            var parsed = ParseCompletionResponse(body, (int)stopwatch.ElapsedMilliseconds);

            var promptTokens = parsed.PromptTokens ?? (EstimateTokens(effectiveSystemPrompt) + EstimateTokens(userPrompt));
            var completionTokens = parsed.CompletionTokens ?? EstimateTokens(parsed.Json);
            return parsed with { PromptTokens = promptTokens, CompletionTokens = completionTokens };
        }
    }

    private static JsonObject BuildPayload(
        string model,
        double temperature,
        string systemPrompt,
        string userPrompt,
        JsonObject responseFormat,
        int? maxTokens,
        string? reasoningEffort)
    {
        var payload = new JsonObject
        {
            ["model"] = model,
            ["temperature"] = temperature,
            ["messages"] = new JsonArray
            {
                new JsonObject { ["role"] = "system", ["content"] = systemPrompt },
                new JsonObject { ["role"] = "user", ["content"] = userPrompt },
            },
            ["response_format"] = responseFormat,
        };

        if (maxTokens is > 0)
        {
            payload["max_tokens"] = maxTokens.Value;
        }

        if (!string.IsNullOrWhiteSpace(reasoningEffort))
        {
            payload["reasoning_effort"] = reasoningEffort;
        }

        return payload;
    }

    private static async Task<HttpResponseMessage> SendAsync(
        HttpClient client,
        string endpoint,
        string apiKey,
        JsonObject payload,
        CancellationToken callerCt,
        CancellationToken timeoutCt)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, endpoint)
        {
            Content = new StringContent(payload.ToJsonString(), Encoding.UTF8, "application/json"),
        };

        if (!string.IsNullOrWhiteSpace(apiKey))
        {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey.Trim());
        }

        try
        {
            return await client.SendAsync(request, timeoutCt);
        }
        catch (OperationCanceledException ex) when (!callerCt.IsCancellationRequested)
        {
            throw new AiProviderUnavailableException("Tempo limite esgotado ao aguardar resposta do modelo de IA.", ex);
        }
        catch (HttpRequestException ex)
        {
            throw new AiProviderUnavailableException("Nao foi possivel conectar ao provedor de IA.", ex);
        }
    }

    public static int EstimateTokens(string? text)
        => string.IsNullOrEmpty(text) ? 0 : Math.Max(1, (text.Length + 3) / 4);

    public static AiChatResult ParseCompletionResponse(string body, int latencyMs)
    {
        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(body);
        }
        catch (JsonException ex)
        {
            throw new AiProviderUnavailableException("Resposta do provedor de IA nao e um JSON valido.", ex);
        }

        using (doc)
        {
            var root = doc.RootElement;
            if (!root.TryGetProperty("choices", out var choices) ||
                choices.ValueKind != JsonValueKind.Array ||
                choices.GetArrayLength() == 0)
            {
                throw new AiProviderUnavailableException("Resposta do provedor de IA nao contem choices.");
            }

            var firstChoice = choices[0];
            if (!firstChoice.TryGetProperty("message", out var message) ||
                !message.TryGetProperty("content", out var contentElement) ||
                contentElement.ValueKind != JsonValueKind.String)
            {
                throw new AiProviderUnavailableException("Resposta do provedor de IA nao contem message.content.");
            }

            var rawContent = contentElement.GetString() ?? string.Empty;
            var cleanedJson = StripMarkdownFences(rawContent);

            int? promptTokens = null;
            int? completionTokens = null;
            if (root.TryGetProperty("usage", out var usage) && usage.ValueKind == JsonValueKind.Object)
            {
                if (usage.TryGetProperty("prompt_tokens", out var pt) && pt.TryGetInt32(out var ptVal))
                {
                    promptTokens = ptVal;
                }

                if (usage.TryGetProperty("completion_tokens", out var ct) && ct.TryGetInt32(out var ctVal))
                {
                    completionTokens = ctVal;
                }
            }

            return new AiChatResult(cleanedJson, promptTokens, completionTokens, latencyMs);
        }
    }

    /// <summary>Remove cercas ```json ... ``` que alguns modelos locais adicionam mesmo com json_schema.</summary>
    public static string StripMarkdownFences(string text)
    {
        var trimmed = text.Trim();
        if (!trimmed.StartsWith("```", StringComparison.Ordinal))
        {
            return trimmed;
        }

        var firstNewLine = trimmed.IndexOf('\n');
        if (firstNewLine >= 0)
        {
            trimmed = trimmed[(firstNewLine + 1)..];
        }
        else
        {
            trimmed = trimmed[3..];
        }

        trimmed = trimmed.TrimEnd();
        if (trimmed.EndsWith("```", StringComparison.Ordinal))
        {
            trimmed = trimmed[..^3];
        }

        return trimmed.Trim();
    }
}
