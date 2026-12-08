using System.Collections.Concurrent;
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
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
using Microsoft.IdentityModel.Tokens;

namespace ArenaVoicePocBackend.Services;

public sealed class AuthService : IAuthService
{
    private readonly AuthOptions _options;
    private readonly IDbContextFactory<ArenaDbContext>? _dbFactory;
    private readonly IAuditEventPublisher _auditPublisher;
    private readonly ILogger<AuthService> _logger;
    private readonly ArenaPersistenceOptions? _persistenceOptions;
    private readonly byte[] _jwtKeyBytes;

    // Fallback para modo ARENA_STORAGE=memory
    private readonly ConcurrentDictionary<string, User> _memoryUsers = new(StringComparer.OrdinalIgnoreCase);

    // Rate-limiting por chave (IP + email) para proteção contra força bruta
    private sealed record FailedAttemptInfo(int Count, DateTimeOffset WindowStart, DateTimeOffset? LockedUntil);
    private readonly ConcurrentDictionary<string, FailedAttemptInfo> _failedAttempts = new();

    private const int MaxFailedAttempts = 5;
    private static readonly TimeSpan FailureWindow = TimeSpan.FromMinutes(5);
    private static readonly TimeSpan LockoutDuration = TimeSpan.FromMinutes(5);

    // Cache em memória dos hashes de SecurityApiKey (atualizado no startup e em rotações/revogações)
    private sealed record CachedSecurityKeys(
        IReadOnlyList<string> ActiveOrGraceHashes,
        IReadOnlySet<string> RevokedHashes,
        bool HasDbActiveKey,
        bool HasDbGraceKey,
        string? ActiveHint,
        bool HasAnyDbKey = false
    );
    private volatile CachedSecurityKeys _cachedKeys = new(Array.Empty<string>(), new HashSet<string>(StringComparer.OrdinalIgnoreCase), false, false, null);

    public AuthService(
        IOptions<AuthOptions> options,
        IAuditEventPublisher auditPublisher,
        ILogger<AuthService> logger,
        IDbContextFactory<ArenaDbContext>? dbFactory = null,
        ILocalSecurityVaultService? vaultService = null,
        IOptions<ArenaPersistenceOptions>? persistenceOptions = null)
    {
        _options = options.Value;
        _auditPublisher = auditPublisher;
        _logger = logger;
        _dbFactory = dbFactory;
        _persistenceOptions = persistenceOptions?.Value;

        if (vaultService is not null && vaultService.IsJwtSecretConfigured())
        {
            _jwtKeyBytes = vaultService.GetJwtSecretBytes();
        }
        else
        {
            var resolvedSecret = ResolveJwtSecret(_options);
            _jwtKeyBytes = Encoding.UTF8.GetBytes(resolvedSecret);
    
        }

    }

    public const string LocalDevFallbackJwtSecret = "ArenaVoice-LocalDev-Fallback-JWT-Secret-Key-2026-MustBeAtLeast32Bytes!";

    public static bool IsUsingFallbackJwtSecret(AuthOptions options, ILocalSecurityVaultService? vaultService = null)
    {
        var secret = Environment.GetEnvironmentVariable("JWT_SECRET")
                  ?? Environment.GetEnvironmentVariable("ArenaAuth__JwtSecret")
                  ?? options.JwtSecret;

        if (vaultService is not null && vaultService.IsJwtSecretConfigured()) return false;
        return string.IsNullOrWhiteSpace(secret) || secret.Length < 32 || secret == LocalDevFallbackJwtSecret;
    }

    public static string ResolveJwtSecret(AuthOptions options)
    {
        var secret = Environment.GetEnvironmentVariable("JWT_SECRET")
                  ?? Environment.GetEnvironmentVariable("ArenaAuth__JwtSecret")
                  ?? options.JwtSecret;

        if (string.IsNullOrWhiteSpace(secret) || secret.Length < 32)
        {
            // Fallback determinístico exclusivo para ambiente local de desenvolvimento
            secret = LocalDevFallbackJwtSecret;
        }

        return secret;
    }

    public bool IsDeviceKeyRequired()
    {
        var key = ResolveDeviceApiKey();
        return _options.RequireDeviceKey || !string.IsNullOrWhiteSpace(key) || _cachedKeys.HasDbActiveKey;
    }

    public bool ValidateDeviceKey(string? providedKey)
    {
        var snapshot = _cachedKeys;
        // PostgreSQL é a fonte oficial quando existem chaves registradas em security_api_keys.
        // Isso garante que .env antigo nunca burle rotação ou revogação feita no painel.
        if (snapshot.HasAnyDbKey)
        {
            if (snapshot.ActiveOrGraceHashes.Count == 0)
            {
                return !_options.RequireDeviceKey;
            }

            if (string.IsNullOrWhiteSpace(providedKey))
            {
                return false;
            }

            var trimmedDb = providedKey.Trim();
            var providedDbHashBytes = Encoding.UTF8.GetBytes(ComputeSha256(trimmedDb));
            foreach (var candidateHash in snapshot.ActiveOrGraceHashes)
            {
                var expectedHashBytes = Encoding.UTF8.GetBytes(candidateHash);
                if (expectedHashBytes.Length == providedDbHashBytes.Length &&
                    CryptographicOperations.FixedTimeEquals(expectedHashBytes, providedDbHashBytes))
                {
                    return true;
                }
            }

            return false;
        }

        var (envKey, _) = ResolveDeviceApiKeyWithSource();
        var envHash = string.IsNullOrWhiteSpace(envKey) ? null : ComputeSha256(envKey.Trim());
        var envUsable = !string.IsNullOrWhiteSpace(envKey) &&
                        (envHash == null || !snapshot.RevokedHashes.Contains(envHash));

        if (!envUsable && snapshot.ActiveOrGraceHashes.Count == 0)
        {
            return !_options.RequireDeviceKey;
        }

        if (string.IsNullOrWhiteSpace(providedKey))
        {
            return false;
        }

        var trimmed = providedKey.Trim();
        var providedHashBytes = Encoding.UTF8.GetBytes(ComputeSha256(trimmed));

        foreach (var candidateHash in snapshot.ActiveOrGraceHashes)
        {
            var expectedHashBytes = Encoding.UTF8.GetBytes(candidateHash);
            if (expectedHashBytes.Length == providedHashBytes.Length &&
                CryptographicOperations.FixedTimeEquals(expectedHashBytes, providedHashBytes))
            {
                return true;
            }
        }

        if (envUsable && !string.IsNullOrWhiteSpace(envKey))
        {
            var expectedBytes = Encoding.UTF8.GetBytes(envKey.Trim());
            var providedBytes = Encoding.UTF8.GetBytes(trimmed);
            if (expectedBytes.Length == providedBytes.Length &&
                CryptographicOperations.FixedTimeEquals(expectedBytes, providedBytes))
            {
                return true;
            }
        }

        return false;
    }

    public async Task RefreshDeviceKeyCacheAsync(CancellationToken cancellationToken = default)
    {
        if (_dbFactory == null) return;

        try
        {
    using var _rlsScope = ArenaVoicePocBackend.Persistence.Security.ArenaDbSecurityContext.BeginSystemAuth();
            await using var db = await _dbFactory.CreateDbContextAsync(cancellationToken);
            await using var tx = await db.Database.BeginTransactionAsync(cancellationToken);
            var keys = await db.SecurityApiKeys.AsNoTracking().ToListAsync(cancellationToken);

            // Bootstrap controlado: se security_api_keys estiver vazia e houver ARENA_DEVICE_API_KEY real no ambiente,
            // registra seu hash SHA-256 no PostgreSQL como fonte oficial inicial (sem armazenar texto puro).
            if (keys.Count == 0)
            {
                var (envKey, _) = ResolveDeviceApiKeyWithSource();
                const string placeholderKey = "substitua-por-uma-chave-esp32-local";
                if (!string.IsNullOrWhiteSpace(envKey) &&
                    !string.Equals(envKey.Trim(), placeholderKey, StringComparison.OrdinalIgnoreCase))
                {
                    var bootKey = new SecurityApiKey
                    {
                        Id = $"key-boot-{Guid.NewGuid():N}"[..20],
                        Label = "Chave Inicial (.env bootstrap)",
                        KeyHash = ComputeSha256(envKey.Trim()),
                        KeyHint = "ENV-ORIG",
                        IsActive = true,
                        IsGracePrevious = false,
                        IsRevoked = false,
                        CreatedAt = DateTimeOffset.UtcNow,
                        CreatedBy = "system-bootstrap"
                    };
                    db.SecurityApiKeys.Add(bootKey);
                    await db.SaveChangesAsync(cancellationToken);
                    keys = await db.SecurityApiKeys.AsNoTracking().ToListAsync(cancellationToken);
                }
            }

            var activeOrGrace = keys
                .Where(k => !k.IsRevoked && (k.IsActive || k.IsGracePrevious))
                .Select(k => k.KeyHash)
                .ToList();

            var revoked = keys
                .Where(k => k.IsRevoked)
                .Select(k => k.KeyHash)
                .ToHashSet(StringComparer.OrdinalIgnoreCase);

            var active = keys.FirstOrDefault(k => k.IsActive && !k.IsRevoked);
            var hasGrace = keys.Any(k => k.IsGracePrevious && !k.IsRevoked);

            await tx.CommitAsync(cancellationToken);
            _cachedKeys = new CachedSecurityKeys(
                activeOrGrace,
                revoked,
                active != null,
                hasGrace,
                active?.KeyHint,
                keys.Count > 0
            );
        }

        catch (Exception ex)
        {
            _logger.LogWarning(ex, "AuthService: não foi possível carregar cache de security_api_keys.");
        }
    }

    public DeviceKeyRuntimeSnapshot GetDeviceKeyRuntimeSnapshot()
    {
        var snapshot = _cachedKeys;
        var (envKey, envSource) = ResolveDeviceApiKeyWithSource();
        var hasEnv = !string.IsNullOrWhiteSpace(envKey);
        var envHash = hasEnv ? ComputeSha256(envKey!.Trim()) : null;
        var envRevoked = envHash != null && snapshot.RevokedHashes.Contains(envHash);

        return new DeviceKeyRuntimeSnapshot(
            HasEnvKey: hasEnv,
            EnvSource: envSource,
            EnvKeyHash: envHash,
            EnvKeyRevoked: envRevoked,
            HasDbActiveKey: snapshot.HasDbActiveKey,
            HasDbGraceKey: snapshot.HasDbGraceKey,
            ActiveKeyHint: snapshot.ActiveHint,
            HasAnyDbKey: snapshot.HasAnyDbKey
        );
    }

    private string ResolveDeviceApiKey() => ResolveDeviceApiKeyWithSource().Value;

    private (string Value, string Source) ResolveDeviceApiKeyWithSource()
    {
        var envPrimary = Environment.GetEnvironmentVariable("ARENA_DEVICE_API_KEY");
        if (!string.IsNullOrWhiteSpace(envPrimary)) return (envPrimary, "ENV:ARENA_DEVICE_API_KEY");

        var envAlt = Environment.GetEnvironmentVariable("ArenaAuth__DeviceApiKey");
        if (!string.IsNullOrWhiteSpace(envAlt)) return (envAlt, "ENV:ArenaAuth__DeviceApiKey");

        if (!string.IsNullOrWhiteSpace(_options.DeviceApiKey)) return (_options.DeviceApiKey, "CONFIG:ArenaAuth:DeviceApiKey");

        return (string.Empty, "NONE");
    }

    private async Task<ArenaDbContext> CreateBootstrapDbContextAsync(CancellationToken cancellationToken)
    {
        if (_persistenceOptions is not null &&
            !string.IsNullOrWhiteSpace(_persistenceOptions.ConnectionString) &&
            !string.Equals(_persistenceOptions.StorageEngine, "memory", StringComparison.OrdinalIgnoreCase))
        {
            var builder = new DbContextOptionsBuilder<ArenaDbContext>();
            builder.UseNpgsql(_persistenceOptions.ConnectionString, npgsqlOpt =>
            {
                npgsqlOpt.CommandTimeout(_persistenceOptions.CommandTimeoutSeconds);
            });
            builder.ConfigureWarnings(w => w.Ignore(Microsoft.EntityFrameworkCore.Diagnostics.RelationalEventId.PendingModelChangesWarning));
            return new ArenaDbContext(builder.Options);
        }

        return await _dbFactory!.CreateDbContextAsync(cancellationToken);
    }

    public async Task EnsureSeedUsersAsync(CancellationToken cancellationToken = default)
    {
        var adminEmail = (Environment.GetEnvironmentVariable("ARENA_ADMIN_EMAIL") ?? _options.SeedAdminEmail).Trim().ToLowerInvariant();
        var adminPass = Environment.GetEnvironmentVariable("ARENA_ADMIN_PASSWORD") ?? _options.SeedAdminPassword;
        var adminName = Environment.GetEnvironmentVariable("ARENA_ADMIN_NAME") ?? _options.SeedAdminName;

        var isStrictProduction = string.Equals(Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT"), "Production", StringComparison.OrdinalIgnoreCase)
                              || !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("RENDER"));

        var opPassEnv = Environment.GetEnvironmentVariable("ARENA_OPERATOR_PASSWORD");
        var viewerPassEnv = Environment.GetEnvironmentVariable("ARENA_VIEWER_PASSWORD");

        var seedList = new List<(string Id, string Name, string Email, string Password, UserRole Role)>
        {
            ("usr-admin-01", adminName, adminEmail, adminPass, UserRole.Admin)
        };

        // Em Produção estrita, só cria contas Operator/Viewer seed se as senhas forem explicitamente definidas via ambiente.
        // Em Desenvolvimento/Teste local, mantém compatibilidade com suítes automatizadas, registrando alerta se padrão POC estiver ativo.
        if (!isStrictProduction || !string.IsNullOrWhiteSpace(opPassEnv))
        {
            seedList.Add(("usr-operator-01", "Operador Mesa Técnica", "operator@arenavoice.local",
                !string.IsNullOrWhiteSpace(opPassEnv) ? opPassEnv : "ArenaOperator@2026", UserRole.Operator));
        }

        if (!isStrictProduction || !string.IsNullOrWhiteSpace(viewerPassEnv))
        {
            seedList.Add(("usr-viewer-01", "Visualizador Palco", "viewer@arenavoice.local",
                !string.IsNullOrWhiteSpace(viewerPassEnv) ? viewerPassEnv : "ArenaViewer@2026", UserRole.Viewer));
        }

        if (!isStrictProduction && (string.IsNullOrWhiteSpace(opPassEnv) || string.IsNullOrWhiteSpace(viewerPassEnv)))
        {
            _logger.LogWarning("⚠️ AuthService: Contas Operator/Viewer locais usando senha padrão de desenvolvimento. Defina ARENA_OPERATOR_PASSWORD e ARENA_VIEWER_PASSWORD no .env para hardening.");
        }

        if (_dbFactory == null)
        {
            foreach (var item in seedList)
            {
                _memoryUsers.TryAdd(item.Email, new User
                {
                    Id = item.Id,
                    Name = item.Name,
                    Email = item.Email,
                    PasswordHash = BCrypt.Net.BCrypt.HashPassword(item.Password, workFactor: 11),
                    Role = item.Role,
                    IsActive = true
                });
            }
            _logger.LogInformation("ℹ️ AuthService: Seed de usuários inicializado em memória ({Count} perfis).", _memoryUsers.Count);
            return;
        }

using var _rlsScope = ArenaVoicePocBackend.Persistence.Security.ArenaDbSecurityContext.BeginSystemAuth();
            await using var db = await _dbFactory.CreateDbContextAsync(cancellationToken);
        await using var bootstrapDb = await CreateBootstrapDbContextAsync(cancellationToken);
        var added = 0;

        foreach (var item in seedList)
        {
            var exists = await bootstrapDb.Users.AnyAsync(u => u.Id == item.Id || u.Email == item.Email, cancellationToken);
            if (!exists)
            {
                bootstrapDb.Users.Add(new User
                {
                    Id = item.Id,
                    Name = item.Name,
                    Email = item.Email,
                    PasswordHash = BCrypt.Net.BCrypt.HashPassword(item.Password, workFactor: 11),
                    Role = item.Role,
                    IsActive = true,
                    CreatedAt = DateTimeOffset.UtcNow,
                    UpdatedAt = DateTimeOffset.UtcNow
                });
                added++;
            }
        }

        if (added > 0)
        {
            await bootstrapDb.SaveChangesAsync(cancellationToken);
            _logger.LogInformation("✅ AuthService: {Count} usuário(s) iniciais semeados no PostgreSQL.", added);
            added = 0;
        }
        if (added > 0)
        {
            await db.SaveChangesAsync(cancellationToken);
            _logger.LogInformation("✅ AuthService: {Count} usuário(s) iniciais semeados no PostgreSQL.", added);
        }

        await RefreshDeviceKeyCacheAsync(cancellationToken);
    }

    public async Task<(bool Success, string Message)> BootstrapAdminAsync(
        string email, string password, string? name = null, CancellationToken cancellationToken = default)
    {
        return await CreateOrResetLocalUserCliAsync(email, password, UserRole.Admin, name ?? "Administrador Arena", cancellationToken);
    }

    public async Task<(bool Success, string Message)> CreateOrResetLocalUserCliAsync(
        string email, string password, UserRole role, string? name = null, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(email) || !email.Contains('@'))
            return (false, "E-mail inválido.");
        if (string.IsNullOrWhiteSpace(password) || password.Length < 8)
            return (false, "A senha deve ter no mínimo 8 caracteres.");
        if (_dbFactory == null)
            return (false, "Bootstrap CLI requer ARENA_STORAGE_ENGINE=postgres.");

        var normalizedEmail = email.Trim().ToLowerInvariant();
        var displayName = string.IsNullOrWhiteSpace(name) ? $"{role} Arena" : name.Trim();

using var _rlsScope = ArenaVoicePocBackend.Persistence.Security.ArenaDbSecurityContext.BeginSystemAuth();
            await using var db = await _dbFactory.CreateDbContextAsync(cancellationToken);
        var existing = await db.Users.FirstOrDefaultAsync(u => u.Email == normalizedEmail, cancellationToken);
        var now = DateTimeOffset.UtcNow;

        if (existing != null)
        {
            existing.PasswordHash = BCrypt.Net.BCrypt.HashPassword(password, workFactor: 11);
            existing.Role = role;
            existing.IsActive = true;
            if (!string.IsNullOrWhiteSpace(name)) existing.Name = displayName;
            existing.RefreshTokenHash = null;
            existing.RefreshTokenExpiresAt = null;
            existing.UpdatedAt = now;
            await db.SaveChangesAsync(cancellationToken);

            db.AuditEvents.Add(new AuditEvent
            {
                EventType = "ADMIN_BOOTSTRAP_EXECUTED",
                AggregateType = "User",
                AggregateId = existing.Id,
                ActorType = ActorType.System,
                ActorName = "LocalCLI",
                OccurredAt = now,
                Success = true,
                Payload = System.Text.Json.JsonSerializer.Serialize(new { action = "reset", email = normalizedEmail, role = role.ToString() })
            });
            await db.SaveChangesAsync(cancellationToken);
            return (true, $"Credenciais redefinidas e conta ativada para '{normalizedEmail}' (role: {role}).");
        }

        var user = new User
        {
            Id = $"usr-{Guid.NewGuid():N}"[..20],
            Name = displayName,
            Email = normalizedEmail,
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(password, workFactor: 11),
            Role = role,
            IsActive = true,
            CreatedAt = now,
            UpdatedAt = now
        };
        db.Users.Add(user);
        db.AuditEvents.Add(new AuditEvent
        {
            EventType = "ADMIN_BOOTSTRAP_EXECUTED",
            AggregateType = "User",
            AggregateId = user.Id,
            ActorType = ActorType.System,
            ActorName = "LocalCLI",
            OccurredAt = now,
            Success = true,
            Payload = System.Text.Json.JsonSerializer.Serialize(new { action = "created", email = normalizedEmail, role = role.ToString() })
        });
        await db.SaveChangesAsync(cancellationToken);
        return (true, $"Usuário '{normalizedEmail}' criado com sucesso (role: {role}).");
    }

    public async Task<AuthOperationResult> AuthenticateAsync(string email, string password, string? sourceIp, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(email) || string.IsNullOrWhiteSpace(password))
        {
            return new AuthOperationResult(false, IsUnauthorized: true, ErrorMessage: "E-mail e senha são obrigatórios.");
        }

        var normalizedEmail = email.Trim().ToLowerInvariant();
        var rateKey = $"{sourceIp ?? "unknown"}:{normalizedEmail}";

        if (IsLockedOut(rateKey, out var retryAfterSeconds))
        {
            _auditPublisher.TryPublish(new AuditEventRecord(
                EventType: "USER_LOGIN_FAILED",
                AggregateType: "User",
                AggregateId: normalizedEmail,
                ActorType: ActorType.System,
                ActorName: normalizedEmail,
                Success: false,
                ErrorMessage: "Bloqueio temporário por excesso de tentativas.",
                SourceIp: sourceIp,
                Payload: new { reason = "RATE_LIMITED", retryAfterSeconds }
            ));

            return new AuthOperationResult(
                false,
                IsRateLimited: true,
                ErrorMessage: $"Muitas tentativas inválidas. Aguarde {Math.Max(1, retryAfterSeconds / 60)} minuto(s) e tente novamente."
            );
        }

        User? user;
        if (_dbFactory == null)
        {
            _memoryUsers.TryGetValue(normalizedEmail, out user);
        }
        else
        {
    using var _rlsScope = ArenaVoicePocBackend.Persistence.Security.ArenaDbSecurityContext.BeginSystemAuth();
            await using var db = await _dbFactory.CreateDbContextAsync(cancellationToken);
            await using var tx = await db.Database.BeginTransactionAsync(cancellationToken);
            user = await db.Users.FirstOrDefaultAsync(u => u.Email == normalizedEmail, cancellationToken);
            await tx.CommitAsync(cancellationToken);
        }

        if (user == null || !user.IsActive || !BCrypt.Net.BCrypt.Verify(password, user.PasswordHash))
        {
            RegisterFailure(rateKey);
            _auditPublisher.TryPublish(new AuditEventRecord(
                EventType: "USER_LOGIN_FAILED",
                AggregateType: "User",
                AggregateId: user?.Id ?? normalizedEmail,
                ActorType: ActorType.Operator,
                ActorId: user?.Id,
                ActorName: normalizedEmail,
                Success: false,
                ErrorMessage: user == null || !user.IsActive ? "Usuário inexistente ou inativo." : "Senha incorreta.",
                SourceIp: sourceIp
            ));

            return new AuthOperationResult(false, IsUnauthorized: true, ErrorMessage: "Credenciais inválidas.");
        }

        ClearFailures(rateKey);
        var response = await IssueTokensAsync(user, cancellationToken);

        _auditPublisher.TryPublish(new AuditEventRecord(
            EventType: "USER_LOGIN",
            AggregateType: "User",
            AggregateId: user.Id,
            ActorType: ActorType.Operator,
            ActorId: user.Id,
            ActorName: user.Name,
            Success: true,
            SourceIp: sourceIp,
            Payload: new { email = user.Email, role = user.Role.ToString() }
        ));

        return new AuthOperationResult(true, Data: response);
    }

    public async Task<AuthOperationResult> RefreshAsync(string refreshToken, string? sourceIp, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(refreshToken))
        {
            return new AuthOperationResult(false, IsUnauthorized: true, ErrorMessage: "Refresh token ausente.");
        }

        var tokenHash = ComputeSha256(refreshToken.Trim());
        var now = DateTimeOffset.UtcNow;

        User? user;
        if (_dbFactory == null)
        {
            user = _memoryUsers.Values.FirstOrDefault(u =>
                u.IsActive &&
                u.RefreshTokenHash == tokenHash &&
                u.RefreshTokenExpiresAt.HasValue &&
                u.RefreshTokenExpiresAt.Value > now);
        }
        else
        {
    using var _rlsScope = ArenaVoicePocBackend.Persistence.Security.ArenaDbSecurityContext.BeginSystemAuth();
            await using var db = await _dbFactory.CreateDbContextAsync(cancellationToken);
            await using var tx = await db.Database.BeginTransactionAsync(cancellationToken);
            user = await db.Users.FirstOrDefaultAsync(u =>
                u.IsActive &&
                u.RefreshTokenHash == tokenHash &&
                u.RefreshTokenExpiresAt != null &&
                u.RefreshTokenExpiresAt > now, cancellationToken);
            await tx.CommitAsync(cancellationToken);
        }

        if (user == null)
        {
            return new AuthOperationResult(false, IsUnauthorized: true, ErrorMessage: "Sessão expirada ou refresh token inválido.");
        }

        var response = await IssueTokensAsync(user, cancellationToken);

        _auditPublisher.TryPublish(new AuditEventRecord(
            EventType: "TOKEN_REFRESHED",
            AggregateType: "User",
            AggregateId: user.Id,
            ActorType: ActorType.Operator,
            ActorId: user.Id,
            ActorName: user.Name,
            Success: true,
            SourceIp: sourceIp
        ));

        return new AuthOperationResult(true, Data: response);
    }

    public async Task LogoutAsync(string userId, string? sourceIp, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(userId)) return;

        string? userName = null;
        if (_dbFactory == null)
        {
            var user = _memoryUsers.Values.FirstOrDefault(u => u.Id == userId);
            if (user != null)
            {
                user.RefreshTokenHash = null;
                user.RefreshTokenExpiresAt = null;
                user.UpdatedAt = DateTimeOffset.UtcNow;
                userName = user.Name;
            }
        }
        else
        {
    using var _rlsScope = ArenaVoicePocBackend.Persistence.Security.ArenaDbSecurityContext.BeginSystemAuth();
            await using var db = await _dbFactory.CreateDbContextAsync(cancellationToken);
            await using var tx = await db.Database.BeginTransactionAsync(cancellationToken);
            var user = await db.Users.FirstOrDefaultAsync(u => u.Id == userId, cancellationToken);
            if (user != null)
            {
                user.RefreshTokenHash = null;
                user.RefreshTokenExpiresAt = null;
                user.UpdatedAt = DateTimeOffset.UtcNow;
                userName = user.Name;
                await db.SaveChangesAsync(cancellationToken);
            await tx.CommitAsync(cancellationToken);
            }
        }

        _auditPublisher.TryPublish(new AuditEventRecord(
            EventType: "USER_LOGOUT",
            AggregateType: "User",
            AggregateId: userId,
            ActorType: ActorType.Operator,
            ActorId: userId,
            ActorName: userName ?? userId,
            Success: true,
            SourceIp: sourceIp
        ));
    }

    public async Task<UserProfileDto?> GetProfileAsync(string userId, CancellationToken cancellationToken = default)
    {
        User? user;
        if (_dbFactory == null)
        {
            user = _memoryUsers.Values.FirstOrDefault(u => u.Id == userId && u.IsActive);
        }
        else
        {
    using var _rlsScope = ArenaVoicePocBackend.Persistence.Security.ArenaDbSecurityContext.BeginSystemAuth();
            await using var db = await _dbFactory.CreateDbContextAsync(cancellationToken);
            await using var tx = await db.Database.BeginTransactionAsync(cancellationToken);
            user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId && u.IsActive, cancellationToken);
            await tx.CommitAsync(cancellationToken);
        }

        return user == null ? null : MapProfile(user);
    }

    public void RecordUnauthorizedAttempt(string path, string method, string? sourceIp, string? actorId = null, string? reason = null)
    {
        _auditPublisher.TryPublish(new AuditEventRecord(
            EventType: "UNAUTHORIZED_ACCESS_ATTEMPT",
            AggregateType: "Security",
            AggregateId: path,
            ActorType: ActorType.System,
            ActorId: actorId,
            ActorName: actorId ?? "Anonymous",
            Success: false,
            ErrorMessage: reason ?? "Acesso negado pela política de autorização.",
            SourceIp: sourceIp,
            Payload: new { method, path }
        ));
    }

    private async Task<AuthResponseDto> IssueTokensAsync(User user, CancellationToken cancellationToken)
    {
        var now = DateTimeOffset.UtcNow;
        var expiresAt = now.AddMinutes(Math.Max(15, _options.AccessTokenExpirationMinutes));
        var refreshRaw = Convert.ToBase64String(RandomNumberGenerator.GetBytes(48));
        var refreshHash = ComputeSha256(refreshRaw);
        var refreshExpiresAt = now.AddDays(Math.Max(1, _options.RefreshTokenExpirationDays));

        if (_dbFactory == null)
        {
            user.RefreshTokenHash = refreshHash;
            user.RefreshTokenExpiresAt = refreshExpiresAt;
            user.LastLoginAt = now;
            user.UpdatedAt = now;
        }
        else
        {
    using var _rlsScope = ArenaVoicePocBackend.Persistence.Security.ArenaDbSecurityContext.BeginSystemAuth();
            await using var db = await _dbFactory.CreateDbContextAsync(cancellationToken);
            await using var tx = await db.Database.BeginTransactionAsync(cancellationToken);
            var tracked = await db.Users.FirstAsync(u => u.Id == user.Id, cancellationToken);
            tracked.RefreshTokenHash = refreshHash;
            tracked.RefreshTokenExpiresAt = refreshExpiresAt;
            tracked.LastLoginAt = now;
            tracked.UpdatedAt = now;
            await db.SaveChangesAsync(cancellationToken);
            await db.SaveChangesAsync(cancellationToken);
            await tx.CommitAsync(cancellationToken);
            user = tracked;
        }

        var claims = new List<Claim>
        {
            new(JwtRegisteredClaimNames.Sub, user.Id),
            new(ClaimTypes.NameIdentifier, user.Id),
            new(JwtRegisteredClaimNames.Email, user.Email),
            new(ClaimTypes.Name, user.Name),
            new(ClaimTypes.Role, user.Role.ToString()),
            new("role", user.Role.ToString())
        };

        var creds = new SigningCredentials(new SymmetricSecurityKey(_jwtKeyBytes), SecurityAlgorithms.HmacSha256);
        var token = new JwtSecurityToken(
            issuer: _options.Issuer,
            audience: _options.Audience,
            claims: claims,
            notBefore: now.UtcDateTime,
            expires: expiresAt.UtcDateTime,
            signingCredentials: creds
        );

        var jwt = new JwtSecurityTokenHandler().WriteToken(token);
        return new AuthResponseDto(jwt, refreshRaw, expiresAt, MapProfile(user));
    }

    private bool IsLockedOut(string key, out int retryAfterSeconds)
    {
        retryAfterSeconds = 0;
        if (!_failedAttempts.TryGetValue(key, out var info)) return false;

        var now = DateTimeOffset.UtcNow;
        if (info.LockedUntil.HasValue)
        {
            if (info.LockedUntil.Value > now)
            {
                retryAfterSeconds = (int)Math.Ceiling((info.LockedUntil.Value - now).TotalSeconds);
                return true;
            }
            _failedAttempts.TryRemove(key, out _);
            return false;
        }

        if (now - info.WindowStart > FailureWindow)
        {
            _failedAttempts.TryRemove(key, out _);
        }

        return false;
    }

    private void RegisterFailure(string key)
    {
        var now = DateTimeOffset.UtcNow;
        _failedAttempts.AddOrUpdate(
            key,
            _ => new FailedAttemptInfo(1, now, null),
            (_, existing) =>
            {
                if (now - existing.WindowStart > FailureWindow)
                {
                    return new FailedAttemptInfo(1, now, null);
                }
                var nextCount = existing.Count + 1;
                DateTimeOffset? lockedUntil = nextCount >= MaxFailedAttempts ? now.Add(LockoutDuration) : null;
                return new FailedAttemptInfo(nextCount, existing.WindowStart, lockedUntil);
            });
    }

    private void ClearFailures(string key) => _failedAttempts.TryRemove(key, out _);

    private static string ComputeSha256(string input)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(input));
        return Convert.ToHexString(bytes).ToLowerInvariant();
    }

    private static UserProfileDto MapProfile(User u) =>
        new(u.Id, u.Name, u.Email, u.Role.ToString(), u.IsActive, u.LastLoginAt);
}
