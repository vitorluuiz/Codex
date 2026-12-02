using Codex.Api.Services.Email;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Codex.Api.Tests;

public class EmailSenderTests
{
    private static IEmailSender ResolveSender(IDictionary<string, string?> values)
    {
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(values)
            .Build();

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddCodexEmail(configuration);

        using var provider = services.BuildServiceProvider();
        return provider.GetRequiredService<IEmailSender>();
    }

    [Fact]
    public void AddCodexEmail_selects_AcsEmailSender_when_connection_string_is_configured()
    {
        var sender = ResolveSender(new Dictionary<string, string?>
        {
            ["CodexApi:Email:Acs:ConnectionString"] = "endpoint=https://example.communication.azure.com/;accesskey=dGVzdA==",
        });

        Assert.IsType<AcsEmailSender>(sender);
    }

    [Fact]
    public void AddCodexEmail_prefers_AcsEmailSender_over_SmtpEmailSender_when_both_are_configured()
    {
        var sender = ResolveSender(new Dictionary<string, string?>
        {
            ["CodexApi:Email:Acs:ConnectionString"] = "endpoint=https://example.communication.azure.com/;accesskey=dGVzdA==",
            ["CodexApi:Email:Smtp:Host"] = "smtp.example.com",
        });

        Assert.IsType<AcsEmailSender>(sender);
    }

    [Fact]
    public void AddCodexEmail_selects_SmtpEmailSender_when_only_smtp_host_is_configured()
    {
        var sender = ResolveSender(new Dictionary<string, string?>
        {
            ["CodexApi:Email:Smtp:Host"] = "smtp.example.com",
        });

        Assert.IsType<SmtpEmailSender>(sender);
    }

    [Fact]
    public void AddCodexEmail_falls_back_to_ConsoleEmailSender_when_no_provider_is_configured()
    {
        var sender = ResolveSender(new Dictionary<string, string?>());

        Assert.IsType<ConsoleEmailSender>(sender);
    }

    [Fact]
    public void BuildAcsMessage_maps_sender_recipient_and_bodies()
    {
        var options = new EmailOptions
        {
            FromEmail = "no-reply@playcodex.com.br",
            FromName = "Codex",
        };
        var message = new EmailMessage(
            ToEmail: "ana@escola.br",
            ToName: "Ana Silva",
            Subject: "Confirme seu e-mail",
            HtmlBody: "<p>Ola</p>",
            TextBody: "Ola");

        var acsMessage = AcsEmailSender.BuildAcsMessage(options, message);

        Assert.Equal("no-reply@playcodex.com.br", acsMessage.SenderAddress);
        Assert.Equal("Confirme seu e-mail", acsMessage.Content.Subject);
        Assert.Equal("<p>Ola</p>", acsMessage.Content.Html);
        Assert.Equal("Ola", acsMessage.Content.PlainText);

        var recipient = Assert.Single(acsMessage.Recipients.To);
        Assert.Equal("ana@escola.br", recipient.Address);
        Assert.Equal("Ana Silva", recipient.DisplayName);
    }

    [Fact]
    public void BuildAcsMessage_throws_when_from_email_is_missing()
    {
        var options = new EmailOptions { FromEmail = "   " };
        var message = new EmailMessage("ana@escola.br", "Ana Silva", "Assunto", "<p>Hi</p>", "Hi");

        Assert.Throws<InvalidOperationException>(() => AcsEmailSender.BuildAcsMessage(options, message));
    }
}
