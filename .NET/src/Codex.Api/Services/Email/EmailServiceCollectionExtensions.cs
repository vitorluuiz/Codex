using Microsoft.Extensions.Options;

namespace Codex.Api.Services.Email;

public static class EmailServiceCollectionExtensions
{
    public static IServiceCollection AddCodexEmail(this IServiceCollection services, IConfiguration configuration)
    {
        services.Configure<EmailOptions>(configuration.GetSection(EmailOptions.SectionName));

        services.AddSingleton<AcsEmailSender>();
        services.AddSingleton<SmtpEmailSender>();
        services.AddSingleton<ConsoleEmailSender>();
        services.AddSingleton<IEmailSender>(sp =>
        {
            var options = sp.GetRequiredService<IOptions<EmailOptions>>().Value;
            if (options.Acs.IsConfigured)
            {
                return sp.GetRequiredService<AcsEmailSender>();
            }

            if (options.Smtp.IsConfigured)
            {
                return sp.GetRequiredService<SmtpEmailSender>();
            }

            return sp.GetRequiredService<ConsoleEmailSender>();
        });

        services.AddScoped<EmailVerificationService>();
        return services;
    }
}
