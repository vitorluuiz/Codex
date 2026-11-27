namespace Codex.Api.Services.Email;

public sealed class EmailOptions
{
    public const string SectionName = "CodexApi:Email";

    /// <summary>Origem publica do frontend Next.js usada para montar links nos emails (ex.: http://localhost:3000).</summary>
    public string AppBaseUrl { get; set; } = string.Empty;

    public string FromEmail { get; set; } = "no-reply@playcodex.com.br";
    public string FromName { get; set; } = "Codex";

    public int VerificationTokenLifetimeHours { get; set; } = 24;
    public int ResendCooldownSeconds { get; set; } = 60;

    public AcsEmailOptions Acs { get; set; } = new();
    public SmtpOptions Smtp { get; set; } = new();
}

public sealed class AcsEmailOptions
{
    public string ConnectionString { get; set; } = string.Empty;

    /// <summary>
    /// Quando false (padrao), usa WaitUntil.Started e retorna assim que o ACS enfileira o envio.
    /// Quando true, aguarda o polling ate a conclusao no ACS.
    /// </summary>
    public bool WaitForCompletion { get; set; }

    public bool IsConfigured => !string.IsNullOrWhiteSpace(ConnectionString);
}

public sealed class SmtpOptions
{
    public string Host { get; set; } = string.Empty;
    public int Port { get; set; } = 587;
    public string Username { get; set; } = string.Empty;
    public string Password { get; set; } = string.Empty;
    public bool UseSsl { get; set; } = true;

    public bool IsConfigured => !string.IsNullOrWhiteSpace(Host);
}
