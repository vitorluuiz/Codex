using Microsoft.Extensions.Options;

namespace Codex.Api.Services.Email;

public static class EmailServiceCollectionExtensions
{
    public static IServiceCollection AddCodexEmail(this IServiceCollection services, IConfiguration configuration)
    {
        services.Configure<EmailOptions>(configuration.GetSection(EmailOptions.SectionName));

        services.AddSingleton<SmtpEmailSender>();
        services.AddSingleton<ConsoleEmailSender>();
        services.AddSingleton<IEmailSender>(sp =>
        {
            var options = sp.GetRequiredService<IOptions<EmailOptions>>().Value;
            return options.Smtp.IsConfigured
                ? sp.GetRequiredService<SmtpEmailSender>()
                : sp.GetRequiredService<ConsoleEmailSender>();
        });

        services.AddScoped<EmailVerificationService>();
        return services;
    }
}
