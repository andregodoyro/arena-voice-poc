using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.Json;

namespace ArenaVoicePocBackend.Services;

/// <summary>
/// Cofre local protegido por Windows DPAPI (CurrentUser) e ACLs NTFS restritivas.
/// Provisiona Installation ID e JWT Secret uma única vez na primeira execução e os mantém em memória.
/// </summary>
public sealed class LocalSecurityVaultService : ILocalSecurityVaultService
{
    public const int CurrentFormatVersion = 1;
    private const string VaultFileName = "vault.dat";
    private const string DbAppRoleFileName = "db_app_role.dat";

    private readonly string _vaultDirectory;
    private readonly string _vaultFilePath;
    private readonly ILogger<LocalSecurityVaultService>? _logger;

    private SecurityVaultStatus? _status;
    private byte[]? _jwtSecretBytes;
    private readonly object _initLock = new();

    public LocalSecurityVaultService(string? vaultDirectory = null, ILogger<LocalSecurityVaultService>? logger = null)
    {
        _logger = logger;
        _vaultDirectory = ResolveVaultDirectory(vaultDirectory);
        _vaultFilePath = Path.Combine(_vaultDirectory, VaultFileName);
    }

    public static string ResolveVaultDirectory(string? explicitDirectory = null)
    {
        if (!string.IsNullOrWhiteSpace(explicitDirectory))
        {
            return Path.GetFullPath(explicitDirectory);
        }

        var envDir = Environment.GetEnvironmentVariable("ARENA_VAULT_DIR");
        if (!string.IsNullOrWhiteSpace(envDir))
        {
            return Path.GetFullPath(envDir.Trim());
        }

        var programData = Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData);
        if (string.IsNullOrWhiteSpace(programData))
        {
            programData = Path.Combine(AppContext.BaseDirectory, "SecurityVault");
        }

        return Path.Combine(programData, "ArenaVoice", "Security");
    }

    /// <summary>
    /// Inicializa um novo cofre na primeira execução ou carrega e valida o cofre existente.
    /// Nunca gera silenciosamente uma nova identidade se o cofre existir e estiver corrompido/inacessível.
    /// </summary>
    public void InitializeOrLoad()
    {
        if (_status is not null && _jwtSecretBytes is not null)
        {
            return;
        }

        lock (_initLock)
        {
            if (_status is not null && _jwtSecretBytes is not null)
            {
                return;
            }

            if (!OperatingSystem.IsWindows())
            {
                throw new SecurityVaultException(
                    "LocalSecurityVaultService requer Windows (DPAPI e ACLs NTFS) nesta versão.");
            }

            using var mutex = AcquireVaultMutex(_vaultFilePath);

            EnsureVaultDirectoryWithAcl();

            if (File.Exists(_vaultFilePath))
            {
                LoadExistingVault();
            }
            else
            {
                ProvisionNewVault();
            }
        }
    }

    /// <summary>
    /// Provisiona explicitamente um novo cofre, falhando se já existir um cofre no caminho configurado.
    /// </summary>
    public void ProvisionNewOnly()
    {
        if (!OperatingSystem.IsWindows())
        {
            throw new SecurityVaultException(
                "LocalSecurityVaultService requer Windows (DPAPI e ACLs NTFS) nesta versão.");
        }

        lock (_initLock)
        {
            using var mutex = AcquireVaultMutex(_vaultFilePath);
            EnsureVaultDirectoryWithAcl();

            if (File.Exists(_vaultFilePath))
            {
                throw new SecurityVaultException(
                    $"Provisionamento duplicado rejeitado: já existe um cofre em '{_vaultFilePath}'.");
            }

            ProvisionNewVault();
        }
    }

    public SecurityVaultStatus GetStatus()
    {
        EnsureLoaded();
        return _status!;
    }

    public string GetInstallationId()
    {
        EnsureLoaded();
        return _status!.InstallationId;
    }

    public byte[] GetJwtSecretBytes()
    {
        EnsureLoaded();
        var copy = new byte[_jwtSecretBytes!.Length];
        Buffer.BlockCopy(_jwtSecretBytes, 0, copy, 0, _jwtSecretBytes.Length);
        return copy;
    }

    public bool IsJwtSecretConfigured()
    {
        return _jwtSecretBytes is not null && _jwtSecretBytes.Length >= 32;
    }

    private string? _cachedAppDbPassword;

    [SupportedOSPlatform("windows")]
    public string GetOrCreateAppDbPassword()
    {
        EnsureLoaded();
        if (!string.IsNullOrEmpty(_cachedAppDbPassword))
        {
            return _cachedAppDbPassword;
        }

        lock (_initLock)
        {
            if (!string.IsNullOrEmpty(_cachedAppDbPassword))
            {
                return _cachedAppDbPassword;
            }

            if (!OperatingSystem.IsWindows())
            {
                throw new SecurityVaultException("GetOrCreateAppDbPassword requer Windows DPAPI.");
            }

            var dbFilePath = Path.Combine(_vaultDirectory, DbAppRoleFileName);
            using var mutex = AcquireVaultMutex(dbFilePath);
            EnsureVaultDirectoryWithAcl();

            var entropy = Encoding.UTF8.GetBytes($"ArenaVoice.AppDbRole.v1:{_status!.InstallationId}");
            if (File.Exists(dbFilePath))
            {
                var raw = File.ReadAllBytes(dbFilePath);
                var plain = WindowsDpapi.UnprotectCurrentUser(raw, entropy);
                try
                {
                    _cachedAppDbPassword = Encoding.UTF8.GetString(plain);
                    return _cachedAppDbPassword;
                }
                finally
                {
                    CryptographicOperations.ZeroMemory(plain);
                }
            }

            var passBytes = RandomNumberGenerator.GetBytes(32);
            var password = Convert.ToBase64String(passBytes)
                .Replace('+', '-')
                .Replace('/', '_')
                .TrimEnd('=');
            var plainBytes = Encoding.UTF8.GetBytes(password);
            var protectedBytes = WindowsDpapi.ProtectCurrentUser(plainBytes, entropy);
            CryptographicOperations.ZeroMemory(plainBytes);

            var tempFile = Path.Combine(_vaultDirectory, $"{DbAppRoleFileName}.{Guid.NewGuid():N}.tmp");
            try
            {
                File.WriteAllBytes(tempFile, protectedBytes);
                ApplyRestrictiveFileAcl(tempFile);
                File.Move(tempFile, dbFilePath, overwrite: false);
                ApplyRestrictiveFileAcl(dbFilePath);
            }
            finally
            {
                SafeDeleteTemp(tempFile);
            }

            _cachedAppDbPassword = password;
            return _cachedAppDbPassword;
        }
    }

    private void EnsureLoaded()
    {
        if (_status is null || _jwtSecretBytes is null)
        {
            throw new SecurityVaultException(
                "Cofre local de segurança ainda não foi inicializado. Execute InitializeOrLoad() no startup.");
        }
    }

    [SupportedOSPlatform("windows")]
    private void EnsureVaultDirectoryWithAcl()
    {
        try
        {
            if (!Directory.Exists(_vaultDirectory))
            {
                Directory.CreateDirectory(_vaultDirectory);
            }

            ApplyRestrictiveDirectoryAcl(_vaultDirectory);
        }
        catch (UnauthorizedAccessException ex)
        {
            throw new SecurityVaultException(
                $"Acesso negado ao diretório do cofre '{_vaultDirectory}'. Verifique as permissões NTFS da conta de execução.",
                ex);
        }
        catch (Exception ex) when (ex is not SecurityVaultException)
        {
            throw new SecurityVaultException(
                $"Falha ao preparar o diretório do cofre '{_vaultDirectory}': {ex.Message}",
                ex);
        }
    }

    [SupportedOSPlatform("windows")]
    private void ProvisionNewVault()
    {
        var installationId = Guid.NewGuid().ToString("D");
        var provisionedAt = DateTimeOffset.UtcNow;

        // 48 bytes criptograficamente aleatórios -> 64 chars base64url (>= 32 bytes para HMAC-SHA256)
        var jwtSecretRaw = RandomNumberGenerator.GetBytes(48);
        var jwtSecretString = Convert.ToBase64String(jwtSecretRaw)
            .Replace('+', '-')
            .Replace('/', '_')
            .TrimEnd('=');
        var jwtSecretBytes = Encoding.UTF8.GetBytes(jwtSecretString);

        var payload = new VaultSecretPayload(
            InstallationId: installationId,
            JwtSecret: jwtSecretString,
            ProvisionedAtUtc: provisionedAt,
            FormatVersion: CurrentFormatVersion
        );

        var payloadJson = JsonSerializer.SerializeToUtf8Bytes(payload);
        var entropy = BuildEntropy(installationId, CurrentFormatVersion);
        var protectedBytes = WindowsDpapi.ProtectCurrentUser(payloadJson, entropy);
        var protectedBase64 = Convert.ToBase64String(protectedBytes);
        var integrityHash = ComputeEnvelopeHash(CurrentFormatVersion, installationId, provisionedAt, protectedBase64);

        var envelope = new VaultEnvelope(
            FormatVersion: CurrentFormatVersion,
            InstallationId: installationId,
            ProvisionedAtUtc: provisionedAt,
            ProtectionScope: "DPAPI:CurrentUser",
            ProtectedPayloadBase64: protectedBase64,
            IntegritySha256: integrityHash
        );

        var envelopeJson = JsonSerializer.SerializeToUtf8Bytes(envelope, new JsonSerializerOptions
        {
            WriteIndented = true
        });

        var tempFile = Path.Combine(_vaultDirectory, $"{VaultFileName}.{Guid.NewGuid():N}.tmp");
        try
        {
            File.WriteAllBytes(tempFile, envelopeJson);
            ApplyRestrictiveFileAcl(tempFile);
            File.Move(tempFile, _vaultFilePath, overwrite: false);
            ApplyRestrictiveFileAcl(_vaultFilePath);
        }
        catch (IOException ex) when (File.Exists(_vaultFilePath))
        {
            SafeDeleteTemp(tempFile);
            throw new SecurityVaultException(
                $"Conflito de provisionamento simultâneo detectado em '{_vaultFilePath}'.",
                ex);
        }
        catch (UnauthorizedAccessException ex)
        {
            SafeDeleteTemp(tempFile);
            throw new SecurityVaultException(
                $"Acesso negado ao gravar o cofre em '{_vaultFilePath}'.",
                ex);
        }
        finally
        {
            SafeDeleteTemp(tempFile);
            CryptographicOperations.ZeroMemory(payloadJson);
        }

        // Valida imediatamente a leitura do arquivo recém-gravado antes de expor em memória
        var verified = ReadAndValidateVaultFile();
        _jwtSecretBytes = jwtSecretBytes;
        _status = new SecurityVaultStatus(
            IsInitialized: true,
            InstallationId: verified.InstallationId,
            FormatVersion: verified.FormatVersion,
            ProvisionedAtUtc: verified.ProvisionedAtUtc,
            VaultDirectory: _vaultDirectory,
            VaultFilePath: _vaultFilePath,
            IsDpapiProtected: true,
            HasRestrictiveAcl: VerifyRestrictiveAcl(_vaultFilePath),
            ProtectionScope: "DPAPI:CurrentUser"
        );

        _logger?.LogInformation(
            "Cofre local provisionado com sucesso. InstallationId={InstallationId}, FormatVersion={FormatVersion}, Scope={Scope}.",
            _status.InstallationId,
            _status.FormatVersion,
            _status.ProtectionScope);
    }

    [SupportedOSPlatform("windows")]
    private void LoadExistingVault()
    {
        var verified = ReadAndValidateVaultFile();
        _jwtSecretBytes = Encoding.UTF8.GetBytes(verified.JwtSecret);
        _status = new SecurityVaultStatus(
            IsInitialized: true,
            InstallationId: verified.InstallationId,
            FormatVersion: verified.FormatVersion,
            ProvisionedAtUtc: verified.ProvisionedAtUtc,
            VaultDirectory: _vaultDirectory,
            VaultFilePath: _vaultFilePath,
            IsDpapiProtected: true,
            HasRestrictiveAcl: VerifyRestrictiveAcl(_vaultFilePath),
            ProtectionScope: "DPAPI:CurrentUser"
        );

        _logger?.LogInformation(
            "Cofre local carregado com sucesso. InstallationId={InstallationId}, FormatVersion={FormatVersion}.",
            _status.InstallationId,
            _status.FormatVersion);
    }

    [SupportedOSPlatform("windows")]
    private VaultSecretPayload ReadAndValidateVaultFile()
    {
        byte[] rawBytes;
        try
        {
            rawBytes = File.ReadAllBytes(_vaultFilePath);
        }
        catch (UnauthorizedAccessException ex)
        {
            throw new SecurityVaultException(
                $"Acesso negado ao ler o cofre em '{_vaultFilePath}'. Verifique a identidade Windows da execução.",
                ex);
        }
        catch (Exception ex)
        {
            throw new SecurityVaultException(
                $"Não foi possível ler o cofre em '{_vaultFilePath}': {ex.Message}",
                ex);
        }

        if (rawBytes.Length == 0)
        {
            throw new SecurityVaultException(
                $"Cofre corrompido em '{_vaultFilePath}': arquivo vazio. Recuperação manual necessária.");
        }

        VaultEnvelope? envelope;
        try
        {
            envelope = JsonSerializer.Deserialize<VaultEnvelope>(rawBytes);
        }
        catch (JsonException ex)
        {
            throw new SecurityVaultException(
                $"Cofre corrompido em '{_vaultFilePath}': JSON inválido. Recuperação manual necessária.",
                ex);
        }

        if (envelope is null ||
            envelope.FormatVersion != CurrentFormatVersion ||
            !Guid.TryParse(envelope.InstallationId, out _) ||
            string.IsNullOrWhiteSpace(envelope.ProtectedPayloadBase64) ||
            string.IsNullOrWhiteSpace(envelope.IntegritySha256))
        {
            throw new SecurityVaultException(
                $"Cofre inválido ou versão não suportada em '{_vaultFilePath}'.");
        }

        var expectedHash = ComputeEnvelopeHash(
            envelope.FormatVersion,
            envelope.InstallationId,
            envelope.ProvisionedAtUtc,
            envelope.ProtectedPayloadBase64);

        var actualBytes = Encoding.ASCII.GetBytes(envelope.IntegritySha256);
        var expectedBytes = Encoding.ASCII.GetBytes(expectedHash);
        if (actualBytes.Length != expectedBytes.Length ||
            !CryptographicOperations.FixedTimeEquals(actualBytes, expectedBytes))
        {
            throw new SecurityVaultException(
                $"Falha de integridade no cofre '{_vaultFilePath}': hash divergente (possível adulteração ou corrupção).");
        }

        byte[] protectedBytes;
        try
        {
            protectedBytes = Convert.FromBase64String(envelope.ProtectedPayloadBase64);
        }
        catch (FormatException ex)
        {
            throw new SecurityVaultException(
                $"Cofre corrompido em '{_vaultFilePath}': payload Base64 inválido.",
                ex);
        }

        var entropy = BuildEntropy(envelope.InstallationId, envelope.FormatVersion);
        byte[] decryptedBytes;
        try
        {
            decryptedBytes = WindowsDpapi.UnprotectCurrentUser(protectedBytes, entropy);
        }
        catch (Exception ex)
        {
            throw new SecurityVaultException(
                $"Falha ao descriptografar o cofre DPAPI em '{_vaultFilePath}'. O arquivo pode estar corrompido ou pertencer a outra conta de usuário Windows.",
                ex);
        }

        try
        {
            var payload = JsonSerializer.Deserialize<VaultSecretPayload>(decryptedBytes);
            if (payload is null ||
                payload.InstallationId != envelope.InstallationId ||
                payload.FormatVersion != envelope.FormatVersion ||
                string.IsNullOrWhiteSpace(payload.JwtSecret) ||
                Encoding.UTF8.GetByteCount(payload.JwtSecret) < 32)
            {
                throw new SecurityVaultException(
                    $"Payload interno do cofre inconsistente ou inválido em '{_vaultFilePath}'.");
            }

            return payload;
        }
        catch (JsonException ex)
        {
            throw new SecurityVaultException(
                $"Payload descriptografado do cofre inválido em '{_vaultFilePath}'.",
                ex);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(decryptedBytes);
        }
    }

    private static byte[] BuildEntropy(string installationId, int formatVersion)
    {
        return Encoding.UTF8.GetBytes($"ArenaVoice.Vault.v{formatVersion}:{installationId}");
    }

    private static string ComputeEnvelopeHash(
        int formatVersion,
        string installationId,
        DateTimeOffset provisionedAtUtc,
        string protectedBase64)
    {
        var input = $"{formatVersion}|{installationId}|{provisionedAtUtc.ToUniversalTime():O}|{protectedBase64}";
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(input));
        return Convert.ToHexString(hash).ToLowerInvariant();
    }

    private static Mutex AcquireVaultMutex(string vaultFilePath)
    {
        var pathHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(vaultFilePath.ToUpperInvariant())))[..16];
        var mutex = new Mutex(false, $@"Local\ArenaVoice.Vault.{pathHash}");
        try
        {
            if (!mutex.WaitOne(TimeSpan.FromSeconds(10)))
            {
                mutex.Dispose();
                throw new SecurityVaultException("Timeout aguardando lock exclusivo do cofre local de segurança.");
            }
        }
        catch (AbandonedMutexException)
        {
            // Processo anterior encerrou abruptamente mantendo o mutex; seguimos com segurança
        }

        return mutex;
    }

    private static void SafeDeleteTemp(string path)
    {
        try
        {
            if (File.Exists(path))
            {
                File.Delete(path);
            }
        }
        catch
        {
            // Ignora erro de limpeza de temporário
        }
    }

    [SupportedOSPlatform("windows")]
    private static void ApplyRestrictiveDirectoryAcl(string dirPath)
    {
        var dirInfo = new DirectoryInfo(dirPath);
        var security = new DirectorySecurity();
        security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);

        var currentUser = WindowsIdentity.GetCurrent().User
            ?? throw new SecurityVaultException("Não foi possível identificar o SID do usuário Windows atual.");
        var systemSid = new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null);
        var adminsSid = new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null);

        const InheritanceFlags inherit = InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit;
        security.AddAccessRule(new FileSystemAccessRule(currentUser, FileSystemRights.FullControl, inherit, PropagationFlags.None, AccessControlType.Allow));
        security.AddAccessRule(new FileSystemAccessRule(systemSid, FileSystemRights.FullControl, inherit, PropagationFlags.None, AccessControlType.Allow));
        security.AddAccessRule(new FileSystemAccessRule(adminsSid, FileSystemRights.FullControl, inherit, PropagationFlags.None, AccessControlType.Allow));

        dirInfo.SetAccessControl(security);
    }

    [SupportedOSPlatform("windows")]
    private static void ApplyRestrictiveFileAcl(string filePath)
    {
        var fileInfo = new FileInfo(filePath);
        var security = new FileSecurity();
        security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);

        var currentUser = WindowsIdentity.GetCurrent().User
            ?? throw new SecurityVaultException("Não foi possível identificar o SID do usuário Windows atual.");
        var systemSid = new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null);
        var adminsSid = new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null);

        security.AddAccessRule(new FileSystemAccessRule(currentUser, FileSystemRights.FullControl, AccessControlType.Allow));
        security.AddAccessRule(new FileSystemAccessRule(systemSid, FileSystemRights.FullControl, AccessControlType.Allow));
        security.AddAccessRule(new FileSystemAccessRule(adminsSid, FileSystemRights.FullControl, AccessControlType.Allow));

        fileInfo.SetAccessControl(security);
    }

    [SupportedOSPlatform("windows")]
    private static bool VerifyRestrictiveAcl(string filePath)
    {
        try
        {
            var fileInfo = new FileInfo(filePath);
            var security = fileInfo.GetAccessControl();
            if (!security.AreAccessRulesProtected)
            {
                return false;
            }

            var usersSid = new SecurityIdentifier(WellKnownSidType.BuiltinUsersSid, null);
            var everyoneSid = new SecurityIdentifier(WellKnownSidType.WorldSid, null);
            var authUsersSid = new SecurityIdentifier(WellKnownSidType.AuthenticatedUserSid, null);

            foreach (FileSystemAccessRule rule in security.GetAccessRules(true, true, typeof(SecurityIdentifier)))
            {
                if (rule.AccessControlType == AccessControlType.Allow &&
                    (rule.IdentityReference.Equals(usersSid) ||
                     rule.IdentityReference.Equals(everyoneSid) ||
                     rule.IdentityReference.Equals(authUsersSid)))
                {
                    return false;
                }
            }

            return true;
        }
        catch
        {
            return false;
        }
    }

    private sealed record VaultEnvelope(
        int FormatVersion,
        string InstallationId,
        DateTimeOffset ProvisionedAtUtc,
        string ProtectionScope,
        string ProtectedPayloadBase64,
        string IntegritySha256
    );

    private sealed record VaultSecretPayload(
        string InstallationId,
        string JwtSecret,
        DateTimeOffset ProvisionedAtUtc,
        int FormatVersion
    );

    [SupportedOSPlatform("windows")]
    private static class WindowsDpapi
    {
        private const int CryptProtectUiForbidden = 0x1;

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct DataBlob
        {
            public int cbData;
            public IntPtr pbData;
        }

        [DllImport("crypt32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool CryptProtectData(
            ref DataBlob pDataIn,
            string? szDataDescr,
            ref DataBlob pOptionalEntropy,
            IntPtr pvReserved,
            IntPtr pPromptStruct,
            int dwFlags,
            out DataBlob pDataOut);

        [DllImport("crypt32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool CryptUnprotectData(
            ref DataBlob pDataIn,
            IntPtr ppszDataDescr,
            ref DataBlob pOptionalEntropy,
            IntPtr pvReserved,
            IntPtr pPromptStruct,
            int dwFlags,
            out DataBlob pDataOut);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr LocalFree(IntPtr hMem);

        public static byte[] ProtectCurrentUser(byte[] plainBytes, byte[] entropyBytes)
        {
            var dataIn = AllocBlob(plainBytes);
            var entropy = AllocBlob(entropyBytes);
            DataBlob dataOut = default;

            try
            {
                if (!CryptProtectData(
                    ref dataIn,
                    "ArenaVoice.SecurityVault",
                    ref entropy,
                    IntPtr.Zero,
                    IntPtr.Zero,
                    CryptProtectUiForbidden,
                    out dataOut))
                {
                    throw new CryptographicException(Marshal.GetLastWin32Error());
                }

                var result = new byte[dataOut.cbData];
                Marshal.Copy(dataOut.pbData, result, 0, dataOut.cbData);
                return result;
            }
            finally
            {
                FreeManagedBlob(dataIn);
                FreeManagedBlob(entropy);
                if (dataOut.pbData != IntPtr.Zero) LocalFree(dataOut.pbData);
            }
        }

        public static byte[] UnprotectCurrentUser(byte[] protectedBytes, byte[] entropyBytes)
        {
            var dataIn = AllocBlob(protectedBytes);
            var entropy = AllocBlob(entropyBytes);
            DataBlob dataOut = default;

            try
            {
                if (!CryptUnprotectData(
                    ref dataIn,
                    IntPtr.Zero,
                    ref entropy,
                    IntPtr.Zero,
                    IntPtr.Zero,
                    CryptProtectUiForbidden,
                    out dataOut))
                {
                    throw new CryptographicException(Marshal.GetLastWin32Error());
                }

                var result = new byte[dataOut.cbData];
                Marshal.Copy(dataOut.pbData, result, 0, dataOut.cbData);
                return result;
            }
            finally
            {
                FreeManagedBlob(dataIn);
                FreeManagedBlob(entropy);
                if (dataOut.pbData != IntPtr.Zero) LocalFree(dataOut.pbData);
            }
        }

        private static DataBlob AllocBlob(byte[] bytes)
        {
            var ptr = Marshal.AllocHGlobal(bytes.Length);
            Marshal.Copy(bytes, 0, ptr, bytes.Length);
            return new DataBlob { cbData = bytes.Length, pbData = ptr };
        }

        private static void FreeManagedBlob(DataBlob blob)
        {
            if (blob.pbData != IntPtr.Zero)
            {
                Marshal.FreeHGlobal(blob.pbData);
            }
        }
    }
}
