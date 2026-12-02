using Azure;
using Azure.Communication.Email;
using Microsoft.Extensions.Options;
using AcsEmailMessage = Azure.Communication.Email.EmailMessage;

namespace Codex.Api.Services.Email;

public sealed class AcsEmailSender : IEmailSender
{
    private readonly IOptions<EmailOptions> _options;
    private readonly ILogger<AcsEmailSender> _logger;
    private readonly Lazy<EmailClient> _client;

    public AcsEmailSender(IOptions<EmailOptions> options, ILogger<AcsEmailSender> logger)
    {
        _options = options;
        _logger = logger;
        _client = new Lazy<EmailClient>(() =>
        {
            var connectionString = _options.Value.Acs.ConnectionString;
            if (string.IsNullOrWhiteSpace(connectionString))
            {
                throw new InvalidOperationException("CodexApi:Email:Acs:ConnectionString nao configurada.");
            }

            return new EmailClient(connectionString);
        });
    }

    public async Task SendAsync(EmailMessage message, CancellationToken ct)
    {
        var emailOptions = _options.Value;
        var acsMessage = BuildAcsMessage(emailOptions, message);
        var waitUntil = emailOptions.Acs.WaitForCompletion ? WaitUntil.Completed : WaitUntil.Started;

        try
        {
            var operation = await _client.Value.SendAsync(waitUntil, acsMessage, ct);
            _logger.LogInformation(
                "Email enfileirado via ACS (OperationId={OperationId}) para {Recipient} com assunto {Subject}.",
                operation.Id,
                message.ToEmail,
                message.Subject);
        }
        catch (RequestFailedException ex)
        {
            _logger.LogError(
                ex,
                "Falha ao enviar email via ACS (Status={Status}, ErrorCode={ErrorCode}) para {Recipient}.",
                ex.Status,
                ex.ErrorCode,
                message.ToEmail);
            throw;
        }
    }

    internal static AcsEmailMessage BuildAcsMessage(EmailOptions options, EmailMessage message)
    {
        if (string.IsNullOrWhiteSpace(options.FromEmail))
        {
            throw new InvalidOperationException("CodexApi:Email:FromEmail nao configurado.");
        }

        var content = new EmailContent(message.Subject)
        {
            Html = message.HtmlBody,
            PlainText = message.TextBody,
        };

        var recipients = new EmailRecipients([new EmailAddress(message.ToEmail, message.ToName)]);
        return new AcsEmailMessage(options.FromEmail, recipients, content);
    }
}
