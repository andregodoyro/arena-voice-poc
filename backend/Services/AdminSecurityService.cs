using System.Security.Cryptography;
using System.Text;
using ArenaVoicePocBackend.Configuration;
using ArenaVoicePocBackend.Domain;
using ArenaVoicePocBackend.Domain.DTOs;
using ArenaVoicePocBackend.Domain.Entities;
using ArenaVoicePocBackend.Domain.Enums;
using ArenaVoicePocBackend.Persistence;
using ArenaVoicePocBackend.Persistence.Options;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace ArenaVoicePocBackend.Services;

/// <summary>
/// Serviço da Central de Segurança e Credenciais do Painel Admin (P2).
/// Opera estritamente sem expor segredos armazenados (hash-only para chaves rotacionadas).
/// </summary>
public sealed class AdminSecurityService : IAdminSecurityService
{
    private readonly IAuthService _authService;
    private readonly IAuditEventPublisher _audit;
    private readonly IOptions<AuthOptions> _authOptions;
    private readonly IOptions<ArenaPersistenceOptions> _persistenceOptions;
    private readonly IHostEnvironment _env;
    private readonly ILogger<AdminSecurityService> _logger;
    private readonly IDbContextFactory<ArenaDbContext>? _dbFactory;
    private readonly ILocalSecurityVaultService? _vaultService;

    public AdminSecurityService(
        IAuthService authService,
        IAuditEventPublisher audit,
        IOptions<AuthOptions> authOptions,
        IOptions<ArenaPersistenceOptions> persistenceOptions,
        IHostEnvironment env,
        ILogger<AdminSecurityService> logger,
        IDbContextFactory<ArenaDbContext>? dbFactory = null,
        ILocalSecurityVaultService? vaultService = null)
    {
        _authService = authService;
        _audit = audit;
        _authOptions = authOptions;
        _persistenceOptions = persistenceOptions;
        _env = env;
        _logger = logger;
        _dbFactory = dbFactory;
        _vaultService = vaultService;
    }

    public async Task<SecurityOverviewDto> GetOverviewAsync(CancellationToken ct = default)
    {
        var showMode = (Environment.GetEnvironmentVariable("ARENA_SHOW_MODE") ?? "cloud").Trim().ToLowerInvariant();
        var storageEngine = _persistenceOptions.Value.StorageEngine;
        var alerts = new List<SecurityAlertDto>();

        var dbSource = !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("DATABASE_URL"))
            ? "ENV:DATABASE_URL"
            : !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("CONNECTION_STRING"))
                ? "ENV:CONNECTION_STRING"
                : !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("ArenaPersistence__ConnectionString"))
                    ? "ENV:ArenaPersistence__ConnectionString"
                    : "CONFIG:ArenaPersistence:ConnectionString";

        var vaultActive = _vaultService is not null && _vaultService.IsJwtSecretConfigured();
        var envJwtPresent = !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("JWT_SECRET"))
                         || !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("ArenaAuth__JwtSecret"));

        SecurityStatusItemDto jwtItem;
        if (vaultActive)
        {
            jwtItem = new SecurityStatusItemDto(
                Status: "Configured",
                Source: "VAULT:DPAPI:CurrentUser",
                IsValid: true,
                Detail: "JWT Secret gerenciada pelo cofre local protegido (DPAPI CurrentUser)."
            );

            if (envJwtPresent)
            {
                alerts.Add(new SecurityAlertDto(
                    Severity: "info",
                    Code: "ENV_JWT_IGNORED_BY_VAULT",
                    Title: "JWT_SECRET do .env ignorada pelo cofre oficial",
                    Message: "O cofre local DPAPI é a fonte oficial do JWT Secret. A variável JWT_SECRET no ambiente não sobrescreve a identidade da instalação."
                ));
            }
        }
        else
        {
            var jwtSource = !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("JWT_SECRET"))
                ? "ENV:JWT_SECRET"
                : !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("ArenaAuth__JwtSecret"))
                    ? "ENV:ArenaAuth__JwtSecret"
                    : !string.IsNullOrWhiteSpace(_authOptions.Value.JwtSecret)
                        ? "CONFIG:ArenaAuth:JwtSecret"
                        : "FALLBACK_LOCAL";

            var isFallbackJwt = AuthService.IsUsingFallbackJwtSecret(_authOptions.Value, _vaultService);
            var jwtStatus = isFallbackJwt
                ? (jwtSource == "FALLBACK_LOCAL" ? "FallbackLocal" : "InvalidOrWeak")
                : "Configured";
            jwtItem = new SecurityStatusItemDto(
                Status: jwtStatus,
                Source: jwtSource,
                IsValid: !isFallbackJwt,
                Detail: isFallbackJwt
                    ? "JWT_SECRET usando fallback local de desenvolvimento. Gere uma chave >= 32 caracteres para produção."
                    : "Chave HMAC-SHA256 configurada com >= 32 caracteres."
            );

            if (isFallbackJwt)
            {
                alerts.Add(new SecurityAlertDto(
                    Severity: _env.IsProduction() ? "critical" : "warning",
                    Code: "JWT_FALLBACK_ACTIVE",
                    Title: "JWT Secret em fallback local",
                    Message: "O backend está assinando tokens com o segredo padrão de desenvolvimento.",
                    ActionHint: "Defina JWT_SECRET (>= 32 caracteres aleatórios) no .env local ou painel do servidor."
                ));
            }
        }

        await _authService.RefreshDeviceKeyCacheAsync(ct);
        var keySnap = _authService.GetDeviceKeyRuntimeSnapshot();
        var hasValidKey = keySnap.HasAnyDbKey
            ? keySnap.HasDbActiveKey
            : (keySnap.HasEnvKey && !keySnap.EnvKeyRevoked);
        var effectiveKeySource = keySnap.HasAnyDbKey
            ? (keySnap.HasDbActiveKey ? "POSTGRES:security_api_keys" : "POSTGRES:REVOKED")
            : (keySnap.HasEnvKey ? (keySnap.EnvKeyRevoked ? $"{keySnap.EnvSource} (REVOGADA)" : keySnap.EnvSource) : "NONE");

        var deviceKeyItem = new SecurityStatusItemDto(
            Status: hasValidKey ? "Configured" : "Missing",
            Source: effectiveKeySource,
            IsValid: hasValidKey,
            Detail: hasValidKey
                ? (keySnap.HasDbGraceKey
                    ? "Chave ativa configurada com janela de transição (Grace Mode) para a chave anterior."
                    : "Autenticação X-Device-Key operacional para os dispositivos ESP32.")
                : "Nenhuma ARENA_DEVICE_API_KEY válida ativa. Os ESP32 receberão HTTP 401."
        );

        if (!hasValidKey)
        {
            alerts.Add(new SecurityAlertDto(
                Severity: "critical",
                Code: "DEVICE_KEY_MISSING",
                Title: "Device API Key ausente ou revogada",
                Message: "Os microcontroladores ESP32 não conseguirão autenticar em /api/devices/initialize ou /api/chair-press.",
                ActionHint: "Gere uma nova chave na aba 'Credenciais & Chaves' e grave no config_secrets.h dos ESP32."
            ));
        }
        else if (keySnap.HasDbGraceKey)
        {
            alerts.Add(new SecurityAlertDto(
                Severity: "info",
                Code: "DEVICE_KEY_GRACE_ACTIVE",
                Title: "Rotação em transição (Grace Mode ativo)",
                Message: "A chave anterior ainda é aceita temporariamente para não derrubar os 5 ESP32 simultaneamente.",
                ActionHint: "Após atualizar o config_secrets.h de todas as cadeiras, revogue a chave anterior."
            ));
        }

        if (keySnap.EnvKeyRevoked && !keySnap.HasDbActiveKey)
        {
            alerts.Add(new SecurityAlertDto(
                Severity: "warning",
                Code: "ENV_DEVICE_KEY_REVOKED",
                Title: "Variável ARENA_DEVICE_API_KEY antiga ainda presente",
                Message: "A chave da variável de ambiente foi revogada. Atualize o .env local para manter consistência após reinícios."
            ));
        }

        var pgConnected = false;
        var usersSummary = new SecurityUsersSummaryDto(0, 0, 0, 0, 0, 0, 0);
        var devicesSummary = new SecurityDevicesSummaryDto(0, 0, 0, 0, 0, 0, 5);
        IReadOnlyList<SecurityKeyMetadataDto> keyHistory = Array.Empty<SecurityKeyMetadataDto>();

        if (_dbFactory != null)
        {
            await using var db = await _dbFactory.CreateDbContextAsync(ct);
            pgConnected = await db.Database.CanConnectAsync(ct);

            if (pgConnected)
            {
                var users = await db.Users.AsNoTracking().ToListAsync(ct);
                usersSummary = new SecurityUsersSummaryDto(
                    Total: users.Count,
                    Active: users.Count(u => u.IsActive),
                    Inactive: users.Count(u => !u.IsActive),
                    Admins: users.Count(u => u.Role == UserRole.Admin),
                    ActiveAdmins: users.Count(u => u.Role == UserRole.Admin && u.IsActive),
                    Operators: users.Count(u => u.Role == UserRole.Operator),
                    Viewers: users.Count(u => u.Role == UserRole.Viewer)
                );

                if (usersSummary.ActiveAdmins == 0)
                {
                    alerts.Add(new SecurityAlertDto(
                        Severity: "critical",
                        Code: "NO_ACTIVE_ADMIN",
                        Title: "Nenhum Administrador ativo no banco",
                        Message: "O sistema não possui nenhuma conta Admin ativa.",
                        ActionHint: "Execute scripts\\admin-bootstrap.cmd no servidor local."
                    ));
                }
                else if (usersSummary.ActiveAdmins == 1)
                {
                    alerts.Add(new SecurityAlertDto(
                        Severity: "info",
                        Code: "SINGLE_ADMIN",
                        Title: "Apenas 1 Administrador ativo",
                        Message: "Considere manter uma segunda conta Admin de contingência ou conhecer o procedimento scripts\\admin-bootstrap.cmd."
                    ));
                }

                var cutoff = DateTimeOffset.UtcNow.AddSeconds(-30);
                var devices = await db.DeviceRegistrations.AsNoTracking().ToListAsync(ct);
                var provisionedChairs = devices.Where(d => !d.IsRevoked && d.ChairId is >= 1 and <= 5)
                    .Select(d => d.ChairId).Distinct().Count();

                devicesSummary = new SecurityDevicesSummaryDto(
                    Total: devices.Count,
                    Ready: devices.Count(d => !d.IsRevoked && d.Status == "READY"),
                    Pending: devices.Count(d => !d.IsRevoked && d.Status == "PENDING"),
                    Offline: devices.Count(d => !d.IsRevoked && d.Status == "OFFLINE"),
                    Revoked: devices.Count(d => d.IsRevoked),
                    StaleNoHeartbeat: devices.Count(d => !d.IsRevoked && d.LastSeenAt < cutoff),
                    UnprovisionedChairs: Math.Max(0, 5 - provisionedChairs)
                );

                if (devicesSummary.Offline > 0)
                {
                    alerts.Add(new SecurityAlertDto(
                        Severity: "warning",
                        Code: "DEVICES_OFFLINE",
                        Title: $"{devicesSummary.Offline} dispositivo(s) ESP32 offline",
                        Message: "Há cadeiras cadastradas sem heartbeat recente (> 30s)."
                    ));
                }

                keyHistory = await db.SecurityApiKeys
                    .AsNoTracking()
                    .OrderByDescending(k => k.CreatedAt)
                    .Take(10)
                    .Select(k => new SecurityKeyMetadataDto(
                        k.Id,
                        k.Label,
                        k.KeyHint,
                        k.IsActive,
                        k.IsGracePrevious,
                        k.IsRevoked,
                        k.CreatedAt,
                        k.RotatedAt,
                        k.RevokedAt,
                        k.CreatedBy
                    ))
                    .ToListAsync(ct);
            }
        }
        else
        {
            alerts.Add(new SecurityAlertDto(
                Severity: "warning",
                Code: "MEMORY_STORAGE_ACTIVE",
                Title: "Persistência em memória volátil",
                Message: "ARENA_STORAGE_ENGINE=memory está ativo. Dados não serão mantidos após reiniciar."
            ));
        }

        if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("ARENA_OPERATOR_PASSWORD")) && !_env.IsProduction())
        {
            alerts.Add(new SecurityAlertDto(
                Severity: "info",
                Code: "OPERATOR_DEFAULT_DEV_PASSWORD",
                Title: "Senha padrão de desenvolvimento para Operator/Viewer",
                Message: "ARENA_OPERATOR_PASSWORD não definida no .env. Em operação presencial ou produção, defina senhas próprias ou redefina na aba Usuários."
            ));
        }

        var securityValid = hasValidKey && (_dbFactory == null || pgConnected) && usersSummary.ActiveAdmins > 0;

        return new SecurityOverviewDto(
            BackendOperational: true,
            Environment: _env.EnvironmentName,
            ShowMode: showMode,
            StorageEngine: storageEngine,
            PostgresConnected: pgConnected,
            DatabaseSource: dbSource,
            SecurityValid: securityValid,
            Jwt: jwtItem,
            DeviceApiKey: deviceKeyItem,
            RequireDeviceKey: _authOptions.Value.RequireDeviceKey,
            EnvDeviceKeyRevoked: keySnap.EnvKeyRevoked,
            HasGracePreviousKey: keySnap.HasDbGraceKey,
            ActiveKeyHint: keySnap.ActiveKeyHint ?? (keySnap.HasEnvKey && !keySnap.EnvKeyRevoked ? "ENV (oculta)" : null),
            Users: usersSummary,
            Devices: devicesSummary,
            KeyHistory: keyHistory,
            Alerts: alerts,
            CheckedAt: DateTimeOffset.UtcNow
        );
    }

    public async Task<RotateDeviceKeyResponseDto> RotateDeviceApiKeyAsync(
        RotateDeviceKeyRequestDto dto,
        string actorId,
        string actorName,
        CancellationToken ct = default)
    {
        if (_dbFactory == null)
            throw new InvalidOperationException("A rotação gerenciada de Device API Key exige PostgreSQL.");

        var rawBytes = RandomNumberGenerator.GetBytes(32);
        var generatedKey = "avk_" + Convert.ToBase64String(rawBytes)
            .Replace('+', '-')
            .Replace('/', '_')
            .TrimEnd('=');
        var newHash = ComputeSha256(generatedKey);
        var hint = $"••••{generatedKey[^4..]}";
        var now = DateTimeOffset.UtcNow;

        await using var db = await _dbFactory.CreateDbContextAsync(ct);
        var existingKeys = await db.SecurityApiKeys.ToListAsync(ct);

        // Se havia chave vinda de ENV que ainda não está rastreada no ring, registra seu hash em grace/revoked
        var snap = _authService.GetDeviceKeyRuntimeSnapshot();
        if (snap.HasEnvKey && !string.IsNullOrWhiteSpace(snap.EnvKeyHash) &&
            !existingKeys.Any(k => k.KeyHash == snap.EnvKeyHash))
        {
            db.SecurityApiKeys.Add(new SecurityApiKey
            {
                Label = "Chave Baseline (.env / Ambiente)",
                KeyHash = snap.EnvKeyHash,
                KeyHint = "ENV-ORIG",
                IsActive = false,
                IsGracePrevious = dto.KeepPreviousInGrace,
                IsRevoked = !dto.KeepPreviousInGrace,
                CreatedAt = now,
                RotatedAt = now,
                RevokedAt = dto.KeepPreviousInGrace ? null : now,
                CreatedBy = actorName
            });
        }

        foreach (var prev in existingKeys)
        {
            if (prev.IsRevoked) continue;

            if (dto.KeepPreviousInGrace)
            {
                if (prev.IsActive)
                {
                    prev.IsActive = false;
                    prev.IsGracePrevious = true;
                    prev.RotatedAt = now;
                }
                else if (prev.IsGracePrevious)
                {
                    // Uma eventual chave de graça mais antiga ainda é revogada ao rotacionar novamente
                    prev.IsGracePrevious = false;
                    prev.IsRevoked = true;
                    prev.RevokedAt = now;
                }
            }
            else
            {
                prev.IsActive = false;
                prev.IsGracePrevious = false;
                prev.IsRevoked = true;
                prev.RotatedAt ??= now;
                prev.RevokedAt = now;
            }
        }

        var cleanLabel = string.IsNullOrWhiteSpace(dto.Label)
            ? $"Rotação {now.ToLocalTime():dd/MM HH:mm}"
            : dto.Label.Trim();

        db.SecurityApiKeys.Add(new SecurityApiKey
        {
            Label = cleanLabel,
            KeyHash = newHash,
            KeyHint = hint,
            IsActive = true,
            IsGracePrevious = false,
            IsRevoked = false,
            CreatedAt = now,
            CreatedBy = actorName
        });

        await db.SaveChangesAsync(ct);
        await _authService.RefreshDeviceKeyCacheAsync(ct);

        _audit.TryPublish(new AuditEventRecord(
            EventType: "SECURITY_DEVICE_KEY_ROTATED",
            AggregateType: "SecurityKey",
            AggregateId: hint,
            ActorType: ActorType.Operator,
            ActorId: actorId,
            ActorName: actorName,
            Success: true,
            Payload: new { keyHint = hint, graceMode = dto.KeepPreviousInGrace, label = cleanLabel }
        ));

        _logger.LogInformation("Admin {Actor} rotacionou Device API Key ({Hint}, grace={Grace}).", actorName, hint, dto.KeepPreviousInGrace);

        return new RotateDeviceKeyResponseDto(
            Success: true,
            GeneratedKey: generatedKey,
            KeyHint: hint,
            GraceModeActive: dto.KeepPreviousInGrace,
            Message: dto.KeepPreviousInGrace
                ? "Nova Device API Key gerada! A chave anterior permanece válida em transição (Grace Mode) até ser revogada."
                : "Nova Device API Key gerada e chaves anteriores revogadas imediatamente.",
            EnvUpdateInstruction: $"ARENA_DEVICE_API_KEY={generatedKey}",
            FirmwareDefineLine: $"#define DEVICE_API_KEY \"{generatedKey}\""
        );
    }

    public async Task<RevokePreviousKeysResponseDto> RevokePreviousDeviceKeysAsync(
        string actorId,
        string actorName,
        CancellationToken ct = default)
    {
        if (_dbFactory == null)
            throw new InvalidOperationException("Operação disponível apenas no modo PostgreSQL.");

        await using var db = await _dbFactory.CreateDbContextAsync(ct);
        var graceKeys = await db.SecurityApiKeys
            .Where(k => k.IsGracePrevious && !k.IsRevoked)
            .ToListAsync(ct);

        var now = DateTimeOffset.UtcNow;
        foreach (var k in graceKeys)
        {
            k.IsGracePrevious = false;
            k.IsActive = false;
            k.IsRevoked = true;
            k.RevokedAt = now;
        }

        await db.SaveChangesAsync(ct);
        await _authService.RefreshDeviceKeyCacheAsync(ct);

        var snap = _authService.GetDeviceKeyRuntimeSnapshot();

        _audit.TryPublish(new AuditEventRecord(
            EventType: "SECURITY_DEVICE_KEY_REVOKED",
            AggregateType: "SecurityKey",
            AggregateId: "grace-previous",
            ActorType: ActorType.Operator,
            ActorId: actorId,
            ActorName: actorName,
            Success: true,
            Payload: new { revokedCount = graceKeys.Count, envKeyMatchesRevoked = snap.EnvKeyRevoked }
        ));

        return new RevokePreviousKeysResponseDto(
            Success: true,
            RevokedCount: graceKeys.Count,
            EnvKeyMatchesRevoked: snap.EnvKeyRevoked,
            Message: graceKeys.Count > 0
                ? $"{graceKeys.Count} chave(s) anterior(es) revogada(s). Apenas os ESP32 com a chave atual permanecem autorizados."
                : "Nenhuma chave anterior em período de transição para revogar."
        );
    }

    private static string ComputeSha256(string input)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(input));
        return Convert.ToHexString(bytes).ToLowerInvariant();
    }
}
