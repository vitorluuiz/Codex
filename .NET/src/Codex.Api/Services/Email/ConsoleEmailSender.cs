namespace Codex.Api.Services.Email;

/// <summary>
/// Fallback para desenvolvimento quando nenhum provedor de email (ACS ou SMTP) esta configurado:
/// imprime destinatario, assunto e corpo em texto puro (com o link clicavel de verificacao) no log da aplicacao.
/// </summary>
public sealed class ConsoleEmailSender(ILogger<ConsoleEmailSender> logger) : IEmailSender
{
    public Task SendAsync(EmailMessage message, CancellationToken ct)
    {
        logger.LogWarning(
            """
            [EMAIL DEV FALLBACK - provedor de email nao configurado]
            Para: {ToName} <{ToEmail}>
            Assunto: {Subject}
            ------------------------------------------------------------------
            {TextBody}
            ------------------------------------------------------------------
            """,
            message.ToName,
            message.ToEmail,
            message.Subject,
            message.TextBody);

        return Task.CompletedTask;
    }
}
