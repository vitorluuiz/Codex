using System.Text.Json.Nodes;

namespace Codex.Api.Services.Ai;

public sealed record AiCompletionSettings(
    int? MaxTokens = null,
    double? TemperatureOverride = null,
    string? ReasoningEffortOverride = null);

public interface IAiChatClient
{
    Task<AiChatResult> CompleteJsonAsync(
        AiProviderOptions provider,
        string systemPrompt,
        string userPrompt,
        JsonObject jsonSchema,
        CancellationToken ct,
        AiCompletionSettings? settings = null);
}

public sealed record AiChatResult(
    string Json,
    int? PromptTokens,
    int? CompletionTokens,
    int LatencyMs);

public class AiProviderUnavailableException(string message, Exception? inner = null) : Exception(message, inner);

public class AiProviderBusyException(string message, Exception? inner = null) : Exception(message, inner);
