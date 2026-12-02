using System.Text.RegularExpressions;
using Codex.Api.Services.Email;

namespace Codex.Api.Tests;

public sealed partial class RecordingEmailSender : IEmailSender
{
    public List<EmailMessage> Sent { get; } = [];

    public Task SendAsync(EmailMessage message, CancellationToken ct)
    {
        Sent.Add(message);
        return Task.CompletedTask;
    }

    public string ExtractLatestToken()
    {
        var last = Sent.LastOrDefault() ?? throw new InvalidOperationException("Nenhum email foi enviado.");
        var match = TokenRegex().Match(last.TextBody);
        if (!match.Success)
        {
            throw new InvalidOperationException($"Token nao encontrado no email:\n{last.TextBody}");
        }

        return Uri.UnescapeDataString(match.Groups[1].Value);
    }

    [GeneratedRegex(@"token=([^\s""<>]+)", RegexOptions.CultureInvariant)]
    private static partial Regex TokenRegex();
}
