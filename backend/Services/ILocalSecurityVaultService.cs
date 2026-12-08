namespace ArenaVoicePocBackend.Services;

public sealed record SecurityVaultStatus(
    bool IsInitialized,
    string InstallationId,
    int FormatVersion,
    DateTimeOffset ProvisionedAtUtc,
    string VaultDirectory,
    string VaultFilePath,
    bool IsDpapiProtected,
    bool HasRestrictiveAcl,
    string ProtectionScope
);

public sealed class SecurityVaultException : InvalidOperationException
{
    public SecurityVaultException(string message) : base(message) { }
    public SecurityVaultException(string message, Exception innerException) : base(message, innerException) { }
}

/// <summary>
/// Abstração centralizada do cofre local de segurança (Etapa 1).
/// Os serviços de autenticação consomem os segredos em memória sem conhecer detalhes de DPAPI/ACLs.
/// </summary>
public interface ILocalSecurityVaultService
{
    SecurityVaultStatus GetStatus();
    string GetInstallationId();
    byte[] GetJwtSecretBytes();
    bool IsJwtSecretConfigured();
    string GetOrCreateAppDbPassword();
}
