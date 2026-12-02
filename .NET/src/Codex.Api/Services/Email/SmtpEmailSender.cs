using MailKit.Net.Smtp;
using MailKit.Security;
using Microsoft.Extensions.Options;
using MimeKit;

namespace Codex.Api.Services.Email;

public sealed class SmtpEmailSender(IOptions<EmailOptions> options, ILogger<SmtpEmailSender> logger) : IEmailSender
{
    public async Task SendAsync(EmailMessage message, CancellationToken ct)
    {
        var emailOptions = options.Value;
        var smtp = emailOptions.Smtp;

        var mime = new MimeMessage();
        mime.From.Add(new MailboxAddress(emailOptions.FromName, emailOptions.FromEmail));
        mime.To.Add(new MailboxAddress(message.ToName, message.ToEmail));
        mime.Subject = message.Subject;

        var body = new BodyBuilder
        {
            HtmlBody = message.HtmlBody,
            TextBody = message.TextBody,
        };
        mime.Body = body.ToMessageBody();

        using var client = new SmtpClient();
        var socketOption = smtp.UseSsl
            ? (smtp.Port == 465 ? SecureSocketOptions.SslOnConnect : SecureSocketOptions.StartTls)
            : SecureSocketOptions.Auto;

        await client.ConnectAsync(smtp.Host, smtp.Port, socketOption, ct);

        if (!string.IsNullOrWhiteSpace(smtp.Username))
        {
            await client.AuthenticateAsync(smtp.Username, smtp.Password, ct);
        }

        await client.SendAsync(mime, ct);
        await client.DisconnectAsync(quit: true, ct);

        logger.LogInformation("Email enviado via SMTP para {Recipient} com assunto {Subject}.", message.ToEmail, message.Subject);
    }
}
