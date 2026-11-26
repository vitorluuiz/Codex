using System.Net;

namespace Codex.Api.Services.Email;

public static class EmailTemplates
{
    public static EmailMessage BuildSignupVerification(
        string recipientEmail,
        string userName,
        string verificationUrl,
        int lifetimeHours)
    {
        var safeName = WebUtility.HtmlEncode(userName);
        var safeEmail = WebUtility.HtmlEncode(recipientEmail);
        var safeUrl = WebUtility.HtmlEncode(verificationUrl);

        var subject = "Confirme seu e-mail para criar sua conta no Codex";

        var htmlBody = $"""
            <!DOCTYPE html>
            <html lang="pt-BR">
            <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #111827; line-height: 1.6; max-width: 560px; margin: 0 auto; padding: 24px;">
              <h1 style="font-size: 22px; margin: 0 0 16px;">Confirme seu e-mail no Codex</h1>
              <p>Olá, <strong>{safeName}</strong>!</p>
              <p>O endereço <strong>{safeEmail}</strong> está sendo usado para criar uma conta na plataforma <strong>Codex</strong>.</p>
              <p>Para validar e ativar a sua conta — ou recusar caso você não tenha solicitado este cadastro — acesse o link abaixo:</p>
              <p style="margin: 24px 0;">
                <a href="{safeUrl}" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; font-weight: 600; padding: 12px 24px; border-radius: 999px;">
                  Revisar e confirmar e-mail
                </a>
              </p>
              <p style="font-size: 13px; color: #4b5563;">Se o botão não funcionar, copie e cole este endereço no navegador:<br /><a href="{safeUrl}">{safeUrl}</a></p>
              <p style="font-size: 13px; color: #4b5563;">Não foi você? Abra o link acima e clique em <strong>Recusar</strong> para cancelar o cadastro e remover a conta pendente. Este link expira em {lifetimeHours} horas.</p>
            </body>
            </html>
            """;

        var textBody = $"""
            Olá, {userName}!

            O endereço {recipientEmail} está sendo usado para criar uma conta na plataforma Codex.

            Para validar e ativar a conta — ou recusar caso você não tenha feito este cadastro — acesse o link abaixo:
            {verificationUrl}

            Se não foi você, abra o link e clique em "Recusar" para cancelar a criação da conta.
            Este link expira em {lifetimeHours} horas.
            """;

        return new EmailMessage(recipientEmail, userName, subject, htmlBody, textBody);
    }

    public static EmailMessage BuildEmailChangeVerification(
        string recipientEmail,
        string userName,
        string verificationUrl,
        int lifetimeHours)
    {
        var safeName = WebUtility.HtmlEncode(userName);
        var safeEmail = WebUtility.HtmlEncode(recipientEmail);
        var safeUrl = WebUtility.HtmlEncode(verificationUrl);

        var subject = "Confirme a alteração de e-mail da sua conta no Codex";

        var htmlBody = $"""
            <!DOCTYPE html>
            <html lang="pt-BR">
            <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #111827; line-height: 1.6; max-width: 560px; margin: 0 auto; padding: 24px;">
              <h1 style="font-size: 22px; margin: 0 0 16px;">Confirme seu novo e-mail no Codex</h1>
              <p>Olá, <strong>{safeName}</strong>!</p>
              <p>O endereço <strong>{safeEmail}</strong> foi informado como novo e-mail da sua conta na plataforma <strong>Codex</strong>.</p>
              <p>Acesse o link abaixo para aceitar a alteração ou recusar caso você não tenha solicitado esta mudança:</p>
              <p style="margin: 24px 0;">
                <a href="{safeUrl}" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; font-weight: 600; padding: 12px 24px; border-radius: 999px;">
                  Revisar e confirmar e-mail
                </a>
              </p>
              <p style="font-size: 13px; color: #4b5563;">Se o botão não funcionar, copie e cole este endereço no navegador:<br /><a href="{safeUrl}">{safeUrl}</a></p>
              <p style="font-size: 13px; color: #4b5563;">Se você recusar ou ignorar este e-mail, o endereço atual da conta permanecerá inalterado. Este link expira em {lifetimeHours} horas.</p>
            </body>
            </html>
            """;

        var textBody = $"""
            Olá, {userName}!

            O endereço {recipientEmail} foi informado como novo e-mail da sua conta na plataforma Codex.

            Acesse o link abaixo para aceitar a alteração ou recusar caso você não tenha solicitado:
            {verificationUrl}

            Se você recusar ou ignorar este e-mail, o endereço atual da conta permanecerá inalterado.
            Este link expira em {lifetimeHours} horas.
            """;

        return new EmailMessage(recipientEmail, userName, subject, htmlBody, textBody);
    }
}
