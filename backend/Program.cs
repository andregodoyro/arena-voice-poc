using ArenaVoicePocBackend.Configuration;
using ArenaVoicePocBackend.Domain;
using ArenaVoicePocBackend.Domain.DTOs;
using ArenaVoicePocBackend.Domain.Entities;
using ArenaVoicePocBackend.Domain.Enums;
using ArenaVoicePocBackend.DTOs;
using ArenaVoicePocBackend.Hubs;
using ArenaVoicePocBackend.Persistence;
using ArenaVoicePocBackend.Persistence.Options;
using ArenaVoicePocBackend.Persistence.Startup;
using ArenaVoicePocBackend.Services;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using System.Net;
using System.Net.Sockets;
using System.Text.RegularExpressions;
using System.Threading.Channels;

DotEnvLoader.LoadIfPresent();
var builder = WebApplication.CreateBuilder(args);

// Configuração de host e porta (permite sobrescrita por variáveis de ambiente)
var hostEnv = Environment.GetEnvironmentVariable("BACKEND_HOST") ?? "0.0.0.0";
var portEnv = Environment.GetEnvironmentVariable("PORT") ?? Environment.GetEnvironmentVariable("BACKEND_PORT");
var port = int.TryParse(portEnv, out var p) ? p : 5000;

builder.WebHost.ConfigureKestrel(options =>
{
    var bindAddress = hostEnv == "127.0.0.1" || hostEnv == "localhost" ? IPAddress.Loopback : IPAddress.Any;
    options.Listen(bindAddress, port);
    // Aumentar limite de request body para suportar upload de vídeos de até 100 MB (Phase 5C.4)
    options.Limits.MaxRequestBodySize = 105 * 1024 * 1024; // 105 MB com margem de overhead
});

// Configuração CORS: suporte a origens configuráveis via env var, Vercel e dev local
var rawAllowedOrigins = Environment.GetEnvironmentVariable("CORS_ALLOWED_ORIGINS") 
                     ?? Environment.GetEnvironmentVariable("FRONTEND_URL");

var explicitOrigins = (rawAllowedOrigins ?? "https://arena-voice-poc.vercel.app")
    .Split(new[] { ',', ';' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
    .ToHashSet(StringComparer.OrdinalIgnoreCase);

var allowVercelPreview = string.Equals(Environment.GetEnvironmentVariable("CORS_ALLOW_VERCEL_PREVIEW"), "true", StringComparison.OrdinalIgnoreCase);
var explicitAspNetEnvForCors = Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT");
var isStrictProductionForCors = string.Equals(explicitAspNetEnvForCors, "Production", StringComparison.OrdinalIgnoreCase)
                             || !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("RENDER"));
var showMode = (Environment.GetEnvironmentVariable("ARENA_SHOW_MODE")
             ?? builder.Configuration["LocalShow:ShowMode"]
             ?? "cloud").Trim().ToLowerInvariant();

static bool IsLoopbackOrigin(string origin)
{
    if (!Uri.TryCreate(origin, UriKind.Absolute, out var uri)) return false;
    if (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps) return false;
    return uri.Host.Equals("localhost", StringComparison.OrdinalIgnoreCase)
        || uri.Host.Equals("127.0.0.1", StringComparison.OrdinalIgnoreCase);
}

static bool IsLanOrigin(string origin)
{
    if (!Uri.TryCreate(origin, UriKind.Absolute, out var uri)) return false;
    if (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps) return false;
    var host = uri.Host;
    if (host.Equals("arena-voice.local", StringComparison.OrdinalIgnoreCase)) return true;
    if (!IPAddress.TryParse(host, out var ip) || ip.AddressFamily != AddressFamily.InterNetwork) return false;
    var bytes = ip.GetAddressBytes();
    if (bytes[0] == 10) return true;
    if (bytes[0] == 192 && bytes[1] == 168) return true;
    if (bytes[0] == 172 && bytes[1] >= 16 && bytes[1] <= 31) return true;
    return false;
}

builder.Services.AddCors(options =>
{
    options.AddDefaultPolicy(policy =>
    {
        policy.SetIsOriginAllowed(origin =>
        {
            if (string.IsNullOrWhiteSpace(origin)) return false;

            var trimmedOrigin = origin.TrimEnd('/');

            // 1. Origens explicitamente permitidas (ex: https://arena-voice-poc.vercel.app)
            if (explicitOrigins.Any(allowed => trimmedOrigin.Equals(allowed.TrimEnd('/'), StringComparison.OrdinalIgnoreCase)))
                return true;

            // 2. Deploys preview da Vercel (*.vercel.app) apenas em non-Production ou se explicitamente habilitado
            if ((!isStrictProductionForCors || allowVercelPreview) &&
                trimmedOrigin.EndsWith(".vercel.app", StringComparison.OrdinalIgnoreCase))
                return true;

            // 3. Desenvolvimento local apenas em ambiente non-Production
            if (!isStrictProductionForCors &&
                (trimmedOrigin.StartsWith("http://localhost", StringComparison.OrdinalIgnoreCase) ||
                 trimmedOrigin.StartsWith("http://127.0.0.1", StringComparison.OrdinalIgnoreCase)))
                return true;

            // 4. Local Show Mode (ARENA_SHOW_MODE=local): origens de rede LAN, arena-voice.local e loopback
            if (showMode == "local" && (IsLanOrigin(trimmedOrigin) || IsLoopbackOrigin(trimmedOrigin)))
                return true;

            return false;
        })
        .AllowAnyHeader()
        .AllowAnyMethod()
        .AllowCredentials();
    });
});

builder.Services.AddSignalR(options =>
{
    options.EnableDetailedErrors = true;
    options.KeepAliveInterval = TimeSpan.FromSeconds(15);
    options.ClientTimeoutInterval = TimeSpan.FromSeconds(30);
    options.HandshakeTimeout = TimeSpan.FromSeconds(15);
});

// =========================================================================
// CONFIGURAÇÃO DE PERSISTÊNCIA & REGISTRO CONDICIONAL DE SERVIÇOS (MILESTONE 4A)
// =========================================================================
static string NormalizePostgresConnectionString(string raw)
{
    if (string.IsNullOrWhiteSpace(raw)) return raw;
    raw = raw.Trim();
    if (raw.StartsWith("postgres://", StringComparison.OrdinalIgnoreCase) ||
        raw.StartsWith("postgresql://", StringComparison.OrdinalIgnoreCase))
    {
        var uri = new Uri(raw);
        var userInfo = uri.UserInfo.Split(':');
        var username = userInfo.Length > 0 ? Uri.UnescapeDataString(userInfo[0]) : "";
        var password = userInfo.Length > 1 ? Uri.UnescapeDataString(userInfo[1]) : "";
        var port = uri.Port > 0 ? uri.Port : 5432;
        var database = uri.AbsolutePath.TrimStart('/');
        return $"Host={uri.Host};Port={port};Database={database};Username={username};Password={password};SSL Mode=Require;Trust Server Certificate=true;";
    }

    if (!raw.Contains("SSL Mode", StringComparison.OrdinalIgnoreCase) && 
        !raw.Contains("localhost", StringComparison.OrdinalIgnoreCase) && 
        !raw.Contains("127.0.0.1"))
    {
        raw = raw.TrimEnd(';') + ";SSL Mode=Require;Trust Server Certificate=true;";
    }

    return raw;
}

var persistenceSection = builder.Configuration.GetSection(ArenaPersistenceOptions.SectionName);
builder.Services.Configure<ArenaPersistenceOptions>(persistenceSection);

var persistenceOptions = persistenceSection.Get<ArenaPersistenceOptions>() ?? new ArenaPersistenceOptions();
static string? BuildPostgresConnFromIndividualEnv()
{
    var pgHost = Environment.GetEnvironmentVariable("POSTGRES_HOST");
    var pgDb = Environment.GetEnvironmentVariable("POSTGRES_DATABASE");
    var pgUser = Environment.GetEnvironmentVariable("POSTGRES_USER");
    var pgPass = Environment.GetEnvironmentVariable("POSTGRES_PASSWORD");
    var pgPort = Environment.GetEnvironmentVariable("POSTGRES_PORT");
    if (string.IsNullOrWhiteSpace(pgHost) && string.IsNullOrWhiteSpace(pgDb) &&
        string.IsNullOrWhiteSpace(pgUser) && string.IsNullOrWhiteSpace(pgPass))
    {
        return null;
    }
    return $"Host={(string.IsNullOrWhiteSpace(pgHost) ? "localhost" : pgHost.Trim())};" +
           $"Port={(int.TryParse(pgPort, out var pNum) ? pNum : 5432)};" +
           $"Database={(string.IsNullOrWhiteSpace(pgDb) ? "arena_voice" : pgDb.Trim())};" +
           $"Username={(string.IsNullOrWhiteSpace(pgUser) ? "postgres" : pgUser.Trim())};" +
           $"Password={(string.IsNullOrWhiteSpace(pgPass) ? "postgres" : pgPass)};";
}

var rawConnString = Environment.GetEnvironmentVariable("DATABASE_URL")
                 ?? Environment.GetEnvironmentVariable("CONNECTION_STRING")
                 ?? Environment.GetEnvironmentVariable("ArenaPersistence__ConnectionString")
                 ?? BuildPostgresConnFromIndividualEnv()
                 ?? persistenceOptions.ConnectionString;
var effectiveConnectionString = NormalizePostgresConnectionString(rawConnString);

builder.Services.PostConfigure<ArenaPersistenceOptions>(opts =>
{
    opts.ConnectionString = effectiveConnectionString;
    if (!string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("ARENA_STORAGE_ENGINE") ?? Environment.GetEnvironmentVariable("ARENA_STORAGE")))
    {
        opts.StorageEngine = Environment.GetEnvironmentVariable("ARENA_STORAGE_ENGINE") ?? Environment.GetEnvironmentVariable("ARENA_STORAGE")!;
    }
});

// =========================================================================
// AUTENTICAÇÃO JWT, RBAC & HARDWARE DEVICE AUTH (MILESTONE 5H)
// =========================================================================
LocalSecurityVaultService? securityVault = null;
var isRenderEnv = !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("RENDER"));
if (OperatingSystem.IsWindows() && !isRenderEnv)
{
    securityVault = new LocalSecurityVaultService();
    securityVault.InitializeOrLoad();
}

builder.Services.AddArenaAuthenticationAndAuthorization(builder.Configuration, securityVault);

// =========================================================================
// ADMIN USER SERVICE — PAINEL ADMINISTRATIVO DE USUÁRIOS (MILESTONE 5I)
// =========================================================================
builder.Services.AddScoped<IAdminUserService, AdminUserService>();
builder.Services.AddScoped<IAdminSecurityService, AdminSecurityService>();
builder.Services.AddScoped<ISoundLibraryService, SoundLibraryService>();
builder.Services.AddScoped<IDeviceRegistryService, DeviceRegistryService>();
builder.Services.AddHostedService<DeviceOfflineMonitorService>();
builder.Services.AddSingleton<MdnsAdvertiserService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<MdnsAdvertiserService>());
var storageEngineEnv = Environment.GetEnvironmentVariable("ARENA_STORAGE_ENGINE") ?? Environment.GetEnvironmentVariable("ARENA_STORAGE");
var effectiveStorageEngine = !string.IsNullOrWhiteSpace(storageEngineEnv)
    ? storageEngineEnv
    : persistenceOptions.StorageEngine;

// =========================================================================
// AUDIT TRAIL & LIGHTWEIGHT EVENT SOURCING INFRASTRUCTURE (MILESTONE 4C.1 & 4C.2)
// =========================================================================
builder.Services.AddSingleton(Channel.CreateBounded<AuditEventRecord>(new BoundedChannelOptions(10_000)
{
    FullMode = BoundedChannelFullMode.Wait,
    SingleReader = true
}));
builder.Services.AddSingleton<IAuditEventPublisher, AuditEventPublisher>();
builder.Services.AddHostedService<AuditEventWriter>();

// =========================================================================
// AUDIT QUERY LAYER — CQRS LEITURA (MILESTONE 4C.4)
// =========================================================================
builder.Services.AddScoped<IAuditQueryService, AuditQueryService>();

// =========================================================================
// BACKUP ORCHESTRATION & DISASTER RECOVERY (MILESTONE 4D.1)
// =========================================================================
var backupSection = builder.Configuration.GetSection(BackupOptions.SectionName);
builder.Services.Configure<BackupOptions>(backupSection);

builder.Services.AddSingleton(Channel.CreateBounded<BackupRequest>(new BoundedChannelOptions(100)
{
    FullMode = BoundedChannelFullMode.Wait,
    SingleReader = true
}));
builder.Services.AddSingleton<IBackupOrchestrator, BackupOrchestrator>();
builder.Services.AddHostedService<BackupWorker>();

if (string.Equals(effectiveStorageEngine, "memory", StringComparison.OrdinalIgnoreCase))
{
    // Modo de Compatibilidade: Memória Volátil pura (sem dependência de banco de dados)
    builder.Services.AddSingleton<IArenaProjectStore, ArenaProjectStore>();
}
else
{
    // Modo Oficial: PostgreSQL Portable via EF Core 10 + Npgsql
    var useOperationalRlsRole = false;
    var runtimeConnectionString = effectiveConnectionString;
    if (OperatingSystem.IsWindows() &&
        securityVault is not null &&
        !string.Equals(Environment.GetEnvironmentVariable("ARENA_DB_ADMIN_ONLY"), "true", StringComparison.OrdinalIgnoreCase))
    {
        useOperationalRlsRole = true;
        runtimeConnectionString = PostgresRlsProvisioner.BuildOperationalConnectionString(
            effectiveConnectionString,
            securityVault.GetOrCreateAppDbPassword());
    }

    builder.Services.AddPooledDbContextFactory<ArenaDbContext>(opt =>

    {
        opt.UseNpgsql(runtimeConnectionString, npgsqlOpt =>
        {
            npgsqlOpt.CommandTimeout(persistenceOptions.CommandTimeoutSeconds);
        });

        opt.ConfigureWarnings(w => w.Ignore(Microsoft.EntityFrameworkCore.Diagnostics.RelationalEventId.PendingModelChangesWarning));
        if (useOperationalRlsRole)
        {
            opt.AddInterceptors(
                new ArenaVoicePocBackend.Persistence.Security.PostgresRlsTransactionInterceptor(),
                new ArenaVoicePocBackend.Persistence.Security.PostgresRlsCommandInterceptor());
        }

        if (persistenceOptions.EnableSensitiveDataLogging)
        {
            opt.EnableSensitiveDataLogging();
        }
    });

    builder.Services.AddScoped(sp => sp.GetRequiredService<IDbContextFactory<ArenaDbContext>>().CreateDbContext());
    builder.Services.AddSingleton<IArenaProjectStore, PostgresArenaProjectStore>();
}

builder.Services.AddHostedService<ExperienceSchedulerWorker>();
var app = builder.Build();

// Guarda de Segurança de Startup em Produção explícita (Render / Docker / ASPNETCORE_ENVIRONMENT=Production)
var explicitAspNetEnv = Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT");
var isStrictProduction = string.Equals(explicitAspNetEnv, "Production", StringComparison.OrdinalIgnoreCase)
                      || !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("RENDER"));

if (isStrictProduction)
{
    var authOpts = app.Services.GetRequiredService<Microsoft.Extensions.Options.IOptions<AuthOptions>>().Value;
    if (AuthService.IsUsingFallbackJwtSecret(authOpts, securityVault))
    {
        throw new InvalidOperationException(
            "ERRO DE SEGURANÇA: JWT_SECRET não configurada ou utilizando fallback inseguro em ambiente de Produção. Defina JWT_SECRET com >= 32 caracteres.");
    }

    var adminPassEnv = Environment.GetEnvironmentVariable("ARENA_ADMIN_PASSWORD");
    if (string.IsNullOrWhiteSpace(adminPassEnv) && authOpts.SeedAdminPassword == "ArenaAdmin@2026")
    {
        throw new InvalidOperationException(
            "ERRO DE SEGURANÇA: ARENA_ADMIN_PASSWORD utilizando senha padrão de POC em ambiente de Produção. Defina ARENA_ADMIN_PASSWORD via variável de ambiente.");
    }

    app.UseExceptionHandler(errApp =>
    {
        errApp.Run(async context =>
        {
            context.Response.StatusCode = StatusCodes.Status500InternalServerError;
            context.Response.ContentType = "application/json";
            await context.Response.WriteAsJsonAsync(new { error = "Erro interno no servidor." });
        });
    });
}

// Security Headers básicos compatíveis com Three.js, Uploads e SignalR
app.Use(async (context, next) =>
{
    context.Response.Headers.TryAdd("X-Content-Type-Options", "nosniff");
    context.Response.Headers.TryAdd("X-Frame-Options", "SAMEORIGIN");
    context.Response.Headers.TryAdd("Referrer-Policy", "strict-origin-when-cross-origin");
    context.Response.Headers.TryAdd("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    await next();
});

// Validação de inicialização e aplicação automática de migrações no boot
var logger = app.Services.GetRequiredService<ILoggerFactory>().CreateLogger("DatabaseStartup");
DatabaseStartupValidator.ValidateAndMigrate(app.Services, logger);
if (OperatingSystem.IsWindows() &&
    securityVault is not null &&
    !string.Equals(effectiveStorageEngine, "memory", StringComparison.OrdinalIgnoreCase) &&
    !string.Equals(Environment.GetEnvironmentVariable("ARENA_DB_ADMIN_ONLY"), "true", StringComparison.OrdinalIgnoreCase))
{
    PostgresRlsProvisioner.EnsureRolesAndRls(effectiveConnectionString, securityVault.GetOrCreateAppDbPassword(), logger);
}

// Modo CLI administrativo local (Bootstrap / Recuperação sem endpoints públicos e sem SQL manual)
if (args.Any(a => a.Equals("--admin-bootstrap", StringComparison.OrdinalIgnoreCase) ||
                  a.Equals("--create-user", StringComparison.OrdinalIgnoreCase)))
{
    static string? ReadCliArg(string[] cliArgs, string flag)
    {
        for (int i = 0; i < cliArgs.Length - 1; i++)
        {
            if (cliArgs[i].Equals(flag, StringComparison.OrdinalIgnoreCase))
                return cliArgs[i + 1];
        }
        return null;
    }

    var cliEmail = ReadCliArg(args, "--email") ?? Environment.GetEnvironmentVariable("ARENA_ADMIN_EMAIL") ?? "admin@arenavoice.local";
    var cliPass = ReadCliArg(args, "--password") ?? Environment.GetEnvironmentVariable("ARENA_BOOTSTRAP_PASSWORD") ?? string.Empty;
    var cliName = ReadCliArg(args, "--name");
    var cliRoleRaw = ReadCliArg(args, "--role") ?? "Admin";

    if (!Enum.TryParse<UserRole>(cliRoleRaw, ignoreCase: true, out var cliRole))
    {
        Console.Error.WriteLine($"[ERRO] Role inválida: '{cliRoleRaw}'. Use Admin, Operator ou Viewer.");
        Environment.ExitCode = 1;
        return;
    }

    var authSvc = app.Services.GetRequiredService<IAuthService>();
    var (ok, msg) = args.Any(a => a.Equals("--admin-bootstrap", StringComparison.OrdinalIgnoreCase))
        ? await authSvc.BootstrapAdminAsync(cliEmail, cliPass, cliName)
        : await authSvc.CreateOrResetLocalUserCliAsync(cliEmail, cliPass, cliRole, cliName);

    Console.WriteLine(ok ? $"[OK] {msg}" : $"[ERRO] {msg}");
    Environment.ExitCode = ok ? 0 : 1;
    return;
}

await app.Services.GetRequiredService<IAuthService>().EnsureSeedUsersAsync();
using (var seedScope = app.Services.CreateScope())
{
if (!string.Equals(effectiveStorageEngine, "memory", StringComparison.OrdinalIgnoreCase))
{
using (ArenaVoicePocBackend.Persistence.Security.ArenaDbSecurityContext.BeginSystemAuth())
{
    await seedScope.ServiceProvider.GetRequiredService<ISoundLibraryService>().EnsureSeededAsync();
}
}
}

app.UseWebSockets();

app.UseCors();
app.UseAuthentication();
app.UseAuthorization();

app.Use(async (context, next) =>
{
    var role = "Anonymous";
    var userId = string.Empty;
    if (context.User?.Identity?.IsAuthenticated == true)
    {
        role = context.User.FindFirst(System.Security.Claims.ClaimTypes.Role)?.Value ?? "Anonymous";
        userId = context.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? string.Empty;
    }
    else if (context.Request.Headers.TryGetValue("X-Device-Key", out var dk))
    {
        var authSvc = context.RequestServices.GetRequiredService<IAuthService>();
        if (authSvc.ValidateDeviceKey(dk.ToString()))
        {
            role = "Device";
            userId = "esp32";
        }
    }

    using var _rlsScope = ArenaVoicePocBackend.Persistence.Security.ArenaDbSecurityContext.BeginScope(role, userId);
    await next();
});

// Endpoints de Autenticação JWT (/api/auth/login, /refresh, /logout, /me)
app.MapArenaAuthEndpoints();
app.MapSoundLibraryEndpoints();

// =========================================================================
// ENDPOINTS ADMINISTRATIVOS DE USUÁRIOS (MILESTONE 5I) — Restritos a Admin
// =========================================================================

// GET /api/admin/users — Lista todos os usuários
app.MapGet("/api/admin/users", async (IAdminUserService adminSvc, HttpContext http) =>
{
    var users = await adminSvc.GetAllUsersAsync(http.RequestAborted);
    return Results.Ok(users);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyAdminOnly);

// GET /api/admin/users/{id} — Detalhes de um usuário
app.MapGet("/api/admin/users/{id}", async (string id, IAdminUserService adminSvc, HttpContext http) =>
{
    var user = await adminSvc.GetUserByIdAsync(id, http.RequestAborted);
    return user is not null
        ? Results.Ok(user)
        : Results.NotFound(new { error = "Usuário não encontrado.", id });
}).RequireAuthorization(EndpointSecurityExtensions.PolicyAdminOnly);

// POST /api/admin/users — Criar novo usuário
app.MapPost("/api/admin/users", async (CreateUserDto dto, IAdminUserService adminSvc, HttpContext http) =>
{
    var actorId = http.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? "unknown";
    var actorName = http.User.FindFirst(System.Security.Claims.ClaimTypes.Name)?.Value ?? "Admin";
    var result = await adminSvc.CreateUserAsync(dto, actorId, actorName, http.RequestAborted);

    if (!result.Success)
    {
        if (result.Conflict) return Results.Conflict(new { error = result.ErrorMessage });
        return Results.BadRequest(new { error = result.ErrorMessage });
    }

    return Results.Created($"/api/admin/users/{result.User!.Id}", result.User);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyAdminOnly);

// PUT /api/admin/users/{id} — Editar usuário
app.MapPut("/api/admin/users/{id}", async (string id, UpdateUserDto dto, IAdminUserService adminSvc, HttpContext http) =>
{
    var actorId = http.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? "unknown";
    var actorName = http.User.FindFirst(System.Security.Claims.ClaimTypes.Name)?.Value ?? "Admin";
    var result = await adminSvc.UpdateUserAsync(id, dto, actorId, actorName, http.RequestAborted);

    if (!result.Success)
    {
        if (result.NotFound) return Results.NotFound(new { error = result.ErrorMessage, id });
        if (result.Forbidden) return Results.Json(new { error = result.ErrorMessage }, statusCode: StatusCodes.Status403Forbidden);
        if (result.Conflict) return Results.Conflict(new { error = result.ErrorMessage });
        return Results.BadRequest(new { error = result.ErrorMessage });
    }

    return Results.Ok(result.User);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyAdminOnly);

// POST /api/admin/users/{id}/activate — Ativar conta
app.MapPost("/api/admin/users/{id}/activate", async (string id, IAdminUserService adminSvc, HttpContext http) =>
{
    var actorId = http.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? "unknown";
    var actorName = http.User.FindFirst(System.Security.Claims.ClaimTypes.Name)?.Value ?? "Admin";
    var result = await adminSvc.ActivateUserAsync(id, actorId, actorName, http.RequestAborted);

    if (!result.Success)
        return result.NotFound
            ? Results.NotFound(new { error = result.ErrorMessage, id })
            : Results.BadRequest(new { error = result.ErrorMessage });

    return Results.Ok(new { success = true, user = result.User });
}).RequireAuthorization(EndpointSecurityExtensions.PolicyAdminOnly);

// POST /api/admin/users/{id}/deactivate — Desativar conta
app.MapPost("/api/admin/users/{id}/deactivate", async (string id, IAdminUserService adminSvc, HttpContext http) =>
{
    var actorId = http.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? "unknown";
    var actorName = http.User.FindFirst(System.Security.Claims.ClaimTypes.Name)?.Value ?? "Admin";
    var result = await adminSvc.DeactivateUserAsync(id, actorId, actorName, http.RequestAborted);

    if (!result.Success)
    {
        if (result.NotFound) return Results.NotFound(new { error = result.ErrorMessage, id });
        if (result.Forbidden) return Results.Json(new { error = result.ErrorMessage }, statusCode: StatusCodes.Status403Forbidden);
        return Results.BadRequest(new { error = result.ErrorMessage });
    }

    return Results.Ok(new { success = true, user = result.User });
}).RequireAuthorization(EndpointSecurityExtensions.PolicyAdminOnly);

// POST /api/admin/users/{id}/reset-password — Redefinir senha
app.MapPost("/api/admin/users/{id}/reset-password", async (string id, ResetPasswordDto dto, IAdminUserService adminSvc, HttpContext http) =>
{
    var actorId = http.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? "unknown";
    var actorName = http.User.FindFirst(System.Security.Claims.ClaimTypes.Name)?.Value ?? "Admin";
    var result = await adminSvc.ResetPasswordAsync(id, dto.NewPassword, actorId, actorName, http.RequestAborted);

    if (!result.Success)
        return result.NotFound
            ? Results.NotFound(new { error = result.ErrorMessage, id })
            : Results.BadRequest(new { error = result.ErrorMessage });

    return Results.Ok(new { success = true, message = "Senha redefinida. Sessões anteriores foram invalidadas." });
}).RequireAuthorization(EndpointSecurityExtensions.PolicyAdminOnly);

// =========================================================================
// CENTRAL DE SEGURANÇA, CREDENCIAIS & DISPOSITIVOS ADMIN (P2)
// =========================================================================

// GET /api/admin/security/overview — Visão geral real de segurança (sem expor secrets)
app.MapGet("/api/admin/security/overview", async (IAdminSecurityService secSvc, HttpContext http) =>
{

    var overview = await secSvc.GetOverviewAsync(http.RequestAborted);
    var vaultSvc = http.RequestServices.GetService<ILocalSecurityVaultService>();
    object? vaultMeta = null;
    if (vaultSvc is not null)
    {
        var st = vaultSvc.GetStatus();
        var id = st.InstallationId;
        var maskedId = id.Length >= 13 ? $"{id[..8]}••••{id[^4..]}" : "••••••••";
        vaultMeta = new
        {
            st.IsInitialized,
            installationIdMasked = maskedId,
            st.FormatVersion,
            st.ProvisionedAtUtc,
            st.IsDpapiProtected,
            st.HasRestrictiveAcl,
            st.ProtectionScope
        };
    }

    return Results.Ok(new
    {
        overview.BackendOperational,
        overview.Environment,
        overview.ShowMode,
        overview.StorageEngine,
        overview.PostgresConnected,
        overview.DatabaseSource,
        overview.SecurityValid,
        overview.Jwt,
        overview.DeviceApiKey,
        overview.RequireDeviceKey,
        overview.EnvDeviceKeyRevoked,
        overview.HasGracePreviousKey,
        overview.ActiveKeyHint,
        overview.Users,
        overview.Devices,
        overview.KeyHistory,
        overview.Alerts,
        overview.CheckedAt,
        vault = vaultMeta
    });

}).RequireAuthorization(EndpointSecurityExtensions.PolicyAdminOnly);

// POST /api/admin/security/device-key/rotate — Gera e rotaciona Device API Key (retorno único do segredo)
app.MapPost("/api/admin/security/device-key/rotate", async (
    RotateDeviceKeyRequestDto dto,
    IAdminSecurityService secSvc,
    HttpContext http) =>
{
    var actorId = http.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? "unknown";
    var actorName = http.User.FindFirst(System.Security.Claims.ClaimTypes.Name)?.Value ?? "Admin";
    var res = await secSvc.RotateDeviceApiKeyAsync(dto, actorId, actorName, http.RequestAborted);
    return Results.Ok(res);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyAdminOnly);

// POST /api/admin/security/device-key/revoke-previous — Encerra período de transição e revoga chave anterior
app.MapPost("/api/admin/security/device-key/revoke-previous", async (
    IAdminSecurityService secSvc,
    HttpContext http) =>
{
    var actorId = http.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? "unknown";
    var actorName = http.User.FindFirst(System.Security.Claims.ClaimTypes.Name)?.Value ?? "Admin";
    var res = await secSvc.RevokePreviousDeviceKeysAsync(actorId, actorName, http.RequestAborted);
    return Results.Ok(res);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyAdminOnly);

// GET /api/admin/devices — Lista dispositivos ESP32 para administração
app.MapGet("/api/admin/devices", async (IDeviceRegistryService deviceSvc, HttpContext http) =>
{
    var devices = await deviceSvc.GetAllDevicesAsync(http.RequestAborted);
    return Results.Ok(devices);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyAdminOnly);

// POST /api/admin/devices — Provisiona ou pré-registra um ESP32 (não dispara votação)
app.MapPost("/api/admin/devices", async (
    AdminRegisterDeviceDto dto,
    IDeviceRegistryService deviceSvc,
    IHubContext<ArenaPocHub> hubContext,
    HttpContext http) =>
{
    try
    {
        var actorId = http.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? "unknown";
        var actorName = http.User.FindFirst(System.Security.Claims.ClaimTypes.Name)?.Value ?? "Admin";
        var device = await deviceSvc.RegisterOrProvisionDeviceAsync(dto, actorId, actorName, http.RequestAborted);
        await hubContext.Clients.All.SendAsync("DeviceStatusUpdated", await deviceSvc.GetAllDevicesAsync(http.RequestAborted));
        return Results.Ok(device);
    }
    catch (ArgumentException ex)
    {
        return Results.BadRequest(new { error = ex.Message });
    }
}).RequireAuthorization(EndpointSecurityExtensions.PolicyAdminOnly);

// PUT /api/admin/devices/{id} — Atualiza vínculo de cadeira, tag ou notas
app.MapPut("/api/admin/devices/{id}", async (
    string id,
    AdminUpdateDeviceDto dto,
    IDeviceRegistryService deviceSvc,
    IHubContext<ArenaPocHub> hubContext,
    HttpContext http) =>
{
    try
    {
        var actorId = http.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? "unknown";
        var actorName = http.User.FindFirst(System.Security.Claims.ClaimTypes.Name)?.Value ?? "Admin";
        var device = await deviceSvc.UpdateDeviceAsync(id, dto, actorId, actorName, http.RequestAborted);
        if (device is null) return Results.NotFound(new { error = "Dispositivo não encontrado.", id });
        await hubContext.Clients.All.SendAsync("DeviceStatusUpdated", await deviceSvc.GetAllDevicesAsync(http.RequestAborted));
        return Results.Ok(device);
    }
    catch (ArgumentException ex)
    {
        return Results.BadRequest(new { error = ex.Message });
    }
}).RequireAuthorization(EndpointSecurityExtensions.PolicyAdminOnly);

// POST /api/admin/devices/{id}/revoke — Revoga autorização individual do dispositivo
app.MapPost("/api/admin/devices/{id}/revoke", async (
    string id,
    IDeviceRegistryService deviceSvc,
    IHubContext<ArenaPocHub> hubContext,
    HttpContext http) =>
{
    var actorId = http.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? "unknown";
    var actorName = http.User.FindFirst(System.Security.Claims.ClaimTypes.Name)?.Value ?? "Admin";
    var device = await deviceSvc.RevokeDeviceAsync(id, actorId, actorName, http.RequestAborted);
    if (device is null) return Results.NotFound(new { error = "Dispositivo não encontrado.", id });
    await hubContext.Clients.All.SendAsync("DeviceStatusUpdated", await deviceSvc.GetAllDevicesAsync(http.RequestAborted));
    return Results.Ok(device);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyAdminOnly);

// POST /api/admin/devices/{id}/restore — Reautoriza dispositivo revogado para reprovisionamento
app.MapPost("/api/admin/devices/{id}/restore", async (
    string id,
    IDeviceRegistryService deviceSvc,
    IHubContext<ArenaPocHub> hubContext,
    HttpContext http) =>
{
    var actorId = http.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? "unknown";
    var actorName = http.User.FindFirst(System.Security.Claims.ClaimTypes.Name)?.Value ?? "Admin";
    var device = await deviceSvc.RestoreDeviceAsync(id, actorId, actorName, http.RequestAborted);
    if (device is null) return Results.NotFound(new { error = "Dispositivo não encontrado.", id });
    await hubContext.Clients.All.SendAsync("DeviceStatusUpdated", await deviceSvc.GetAllDevicesAsync(http.RequestAborted));
    return Results.Ok(device);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyAdminOnly);

// Health check para Render e monitoramento de proxies
app.MapGet("/health", () => Results.Ok(new
{
    status = "healthy",
    timestamp = DateTimeOffset.UtcNow,
    environment = app.Environment.EnvironmentName
}));

// =========================================================================
// DEVICE MANAGEMENT & LOCAL SHOW MODE (ADR-029)
// =========================================================================

// GET /api/devices/status — Status público do modo de operação e mDNS
app.MapGet("/api/devices/status", (MdnsAdvertiserService mdns) =>
{
    var lanIps = MdnsAdvertiserService.GetPreferredLanIPv4Addresses()
        .Select(ip => ip.ToString())
        .ToArray();

    return Results.Ok(new
    {
        showMode = showMode,
        port = port,
        lanIps = lanIps,
        mdnsActive = mdns.IsActive,
        mdnsHostname = "arena-voice.local",
        mdnsService = "_arena-voice._tcp.local",
        mdnsError = mdns.LastError,
        timestamp = DateTimeOffset.UtcNow,
        message = showMode == "local" ? "Local Show Mode ativo" : "Cloud Mode ativo"
    });
});

// POST /api/devices/initialize — Handshake idempotente do ESP32
app.MapPost("/api/devices/initialize", async (
    DeviceInitializeDto dto,
    HttpContext http,
    IDeviceRegistryService deviceSvc,
    IHubContext<ArenaPocHub> hubContext,
    IAuthService authService) =>
{
    if (!EndpointSecurityExtensions.IsHardwareOrOperatorAuthorized(http, authService))
        return Results.Unauthorized();

    try
    {
        var ipAddress = http.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        var device = await deviceSvc.InitializeDeviceAsync(dto, ipAddress, http.RequestAborted);

        var eventPayload = new
        {
            chairId = device.ChairId,
            deviceTag = device.DeviceTag,
            macAddress = device.MacAddress,
            status = device.Status,
            ipAddress = device.IpAddress,
            rssiDbm = device.RssiDbm,
            firmwareVersion = device.FirmwareVersion,
            lastSeenAt = device.LastSeenAt,
            timestamp = DateTimeOffset.UtcNow
        };
        await hubContext.Clients.All.SendAsync("DeviceRegistered", eventPayload);
        await hubContext.Clients.All.SendAsync("DeviceReady", eventPayload);

        return Results.Ok(new
        {
            status = "READY",
            chairId = device.ChairId,
            deviceId = device.Id,
            message = $"Cadeira #{device.ChairId} registrada e pronta.",
            serverTime = DateTimeOffset.UtcNow
        });
    }
    catch (UnauthorizedAccessException)
    {
        return Results.Unauthorized();
    }
    catch (ArgumentException ex)
    {
        return Results.BadRequest(new { error = ex.Message });
    }
});

// POST /api/devices/heartbeat — Heartbeat periódico do ESP32
app.MapPost("/api/devices/heartbeat", async (
    DeviceHeartbeatDto dto,
    HttpContext http,
    IDeviceRegistryService deviceSvc,
    IHubContext<ArenaPocHub> hubContext,
    IAuthService authService) =>
{
    if (!EndpointSecurityExtensions.IsHardwareOrOperatorAuthorized(http, authService))
        return Results.Unauthorized();

    try
    {
        var device = await deviceSvc.HeartbeatAsync(dto, http.RequestAborted);
        if (device is null)
            return Results.NotFound(new { error = "Dispositivo não registrado. Execute /api/devices/initialize primeiro." });

        await hubContext.Clients.All.SendAsync("DeviceHeartbeat", new
        {
            chairId = device.ChairId,
            deviceTag = device.DeviceTag,
            macAddress = device.MacAddress,
            status = device.Status,
            rssiDbm = device.RssiDbm,
            uptimeMs = device.UptimeMs,
            lastSeenAt = device.LastSeenAt,
            timestamp = DateTimeOffset.UtcNow
        });

        return Results.Ok(new { status = "OK", chairId = device.ChairId, serverTime = DateTimeOffset.UtcNow });
    }
    catch (UnauthorizedAccessException)
    {
        return Results.Unauthorized();
    }
});

// GET /api/devices — Lista todos os dispositivos registrados (Operator/Admin only)
app.MapGet("/api/devices", async (IDeviceRegistryService deviceSvc, HttpContext http) =>
{
    var devices = await deviceSvc.GetAllDevicesAsync(http.RequestAborted);
    return Results.Ok(devices);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// Servir arquivos estáticos para uploads
var configuredUploads = Environment.GetEnvironmentVariable("UPLOADS_DIR") ?? Environment.GetEnvironmentVariable("UPLOADS_PATH");
var uploadsDir = !string.IsNullOrWhiteSpace(configuredUploads)
    ? configuredUploads
    : Path.Combine(app.Environment.ContentRootPath, "uploads");
if (!Directory.Exists(uploadsDir)) Directory.CreateDirectory(uploadsDir);
app.UseStaticFiles(new StaticFileOptions
{
    FileProvider = new Microsoft.Extensions.FileProviders.PhysicalFileProvider(uploadsDir),
    RequestPath = "/uploads",
    OnPrepareResponse = ctx =>
    {
        ctx.Context.Response.Headers.Append("Access-Control-Allow-Origin", "*");
        ctx.Context.Response.Headers.Append("Cache-Control", "public, max-age=86400");
        ctx.Context.Response.Headers.Append("X-Content-Type-Options", "nosniff");
    }
});

// =========================================================================
// 1. ENDPOINTS PRINCIPAIS DE CADEIRA: LOCKOUT AUTORITATIVO & HARDWARE BRIDGE
// Compatível com { "chairId": 1 } e também { "seatNumber": 1 }
// =========================================================================
app.MapPost("/api/chair-press", async (ChairPressRequest request, HttpContext http, IArenaProjectStore store, IHubContext<ArenaPocHub> hubContext, IAuthService authService) =>
{
    if (!EndpointSecurityExtensions.IsHardwareOrOperatorAuthorized(http, authService))
    {
        return Results.Unauthorized();
    }
    if (!string.Equals(effectiveStorageEngine, "memory", StringComparison.OrdinalIgnoreCase) &&
        !string.IsNullOrWhiteSpace(request.Mac))
    {
        var devSvc = http.RequestServices.GetService<IDeviceRegistryService>();
        if (devSvc != null && await devSvc.IsMacRevokedAsync(request.Mac, http.RequestAborted))
        {
            return Results.Unauthorized();
        }
    }
    int id = request.GetEffectiveChairId();
    var clientIp = http.Connection.RemoteIpAddress?.ToString() ?? "desconhecido";
    var timestamp = DateTimeOffset.UtcNow;
    var horaFormatada = timestamp.ToLocalTime().ToString("HH:mm:ss.fff");

    var effectiveSource = !string.IsNullOrWhiteSpace(request.Source) ? request.Source : "HTTP_API";
    var result = store.TryTurnChair(id, effectiveSource);

    if (result.IsInvalidChair)
    {
        return Results.BadRequest(new
        {
            error = result.ErrorMessage ?? "chairId inválido. Deve ser um número entre 1 e 5.",
            received = id
        });
    }

    if (result.IsLocked)
    {
        var pitchState = store.GetPitchState();
        return Results.Conflict(new
        {
            accepted = false,
            error = result.ErrorMessage,
            currentStage = pitchState.StageName,
            isVotingAllowed = pitchState.IsVotingAllowed,
            canChairPress = false,
            chairPressDenialReason = result.ErrorMessage,
            chairId = id
        });
    }

    Console.WriteLine($"\n=======================================================");
    Console.WriteLine($"[HARDWARE / HTTP] CADEIRA #{id} ACIONADA!");
    Console.WriteLine($" Origem IP:  {clientIp}");
    Console.WriteLine($" Horário:    {horaFormatada}");
    Console.WriteLine($" Já virada:  {result.AlreadyTurned}");
    Console.WriteLine($"=======================================================");

    if (!result.AlreadyTurned)
    {
        // Dispara evento em tempo real via SignalR para o Voice Studio 3D
        await hubContext.Clients.All.SendAsync("ChairTurned", new
        {
            chairId = id,
            timestamp = timestamp,
            source = "HTTP_API"
        });

        // Evento retrocompatível
        await hubContext.Clients.All.SendAsync("ChairSupported", new
        {
            seatNumber = id,
            chairId = id
        });
    }

    return Results.Ok(new
    {
        accepted = true,
        chairId = id,
        alreadyTurned = result.AlreadyTurned,
        activeCount = result.ActiveCount,
        canChairPress = true,
        message = $"Cadeira #{id} virada com sucesso no Voice Studio 3D",
        serverTime = horaFormatada
    });
});

// Alias retrocompatível: POST /api/support
app.MapPost("/api/support", async (ChairPressRequest request, HttpContext http, IArenaProjectStore store, IHubContext<ArenaPocHub> hubContext, IAuthService authService) =>
{
    if (!EndpointSecurityExtensions.IsHardwareOrOperatorAuthorized(http, authService))
    {
        return Results.Unauthorized();
    }
    int id = request.GetEffectiveChairId();
    var clientIp = http.Connection.RemoteIpAddress?.ToString() ?? "desconhecido";
    var timestamp = DateTimeOffset.UtcNow;
    var horaFormatada = timestamp.ToLocalTime().ToString("HH:mm:ss.fff");

    var result = store.TryTurnChair(id, "HTTP_SUPPORT");

    if (result.IsInvalidChair)
    {
        return Results.BadRequest(new { error = "seatNumber deve estar entre 1 e 5." });
    }

    if (result.IsLocked)
    {
        var pitchState = store.GetPitchState();
        return Results.Conflict(new
        {
            accepted = false,
            error = result.ErrorMessage,
            currentStage = pitchState.StageName,
            isVotingAllowed = pitchState.IsVotingAllowed,
            canChairPress = false,
            chairPressDenialReason = result.ErrorMessage,
            seatNumber = id,
            chairId = id
        });
    }

    Console.WriteLine($"[HTTP /api/support] Cadeira #{id} apoiada!");

    if (!result.AlreadyTurned)
    {
        await hubContext.Clients.All.SendAsync("ChairTurned", new { chairId = id, timestamp, source = "HTTP_SUPPORT" });
        await hubContext.Clients.All.SendAsync("ChairSupported", new { seatNumber = id, chairId = id });
    }

    return Results.Ok(new
    {
        accepted = true,
        seatNumber = id,
        chairId = id,
        alreadyTurned = result.AlreadyTurned,
        activeCount = result.ActiveCount,
        canChairPress = true
    });
});

// =========================================================================
// 2. ENDPOINTS AUXILIARES DE DIAGNÓSTICO E RESET
// =========================================================================

// GET /api/state — Retorna o estado atual das 5 cadeiras e o contexto de evento/projeto/timers/banca
app.MapGet("/api/state", (IArenaProjectStore store) =>
{
    var activeContext = store.GetActiveContext();
    var jury = activeContext.CurrentEventId != null
        ? store.GetEventJury(activeContext.CurrentEventId)
        : Array.Empty<EventJuryAssignment>();

    return Results.Ok(new
    {
        chairs = store.GetChairStates(),
        activeCount = store.GetActiveChairCount(),
        currentEvent = store.GetCurrentEvent(),
        currentProject = store.GetCurrentProject(),
        pitchState = store.GetPitchState(),
        jury = jury,
        experience = store.GetExperienceState()
    });
});

// POST /api/reset — Reseta todas as cadeiras e notifica o Voice Studio
app.MapPost("/api/reset", async (IArenaProjectStore store, IHubContext<ArenaPocHub> hubContext) =>
{
    Round? archivedRound;
    try
    {
        archivedRound = store.ResetChairs();
    }
    catch (InvalidOperationException ex)
    {
        return Results.Conflict(new { error = ex.Message });
    }
    Console.WriteLine("[POC] Todas as cadeiras foram resetadas pelo operador.");
    if (archivedRound != null)
    {
        await hubContext.Clients.All.SendAsync("RoundArchived", new
        {
            round = RoundDto.FromEntity(archivedRound),
            timestamp = DateTimeOffset.UtcNow
        });
    }
    await BroadcastExperienceTriggerAsync(store, hubContext, "ChairsReset");
    await hubContext.Clients.All.SendAsync("ChairsReset");

    return Results.Ok(new
    {
        message = "Todas as cadeiras foram resetadas.",
        chairs = store.GetChairStates(),
        archivedRound = archivedRound != null ? RoundDto.FromEntity(archivedRound) : null
    });
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// GET /api/status — Health check rápido
// GET /api/experience — Estado autoritativo e política do Stage (P6.2)
app.MapGet("/api/experience", (IArenaProjectStore store) =>
{
    return Results.Ok(store.GetExperienceState());
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// POST /api/experience — Atualiza experiência ativa, modo, presets ou regras (P6.2/P6.3)
app.MapPost("/api/experience", async (UpdateExperienceRequestDto dto, HttpContext http, IArenaProjectStore store, IHubContext<ArenaPocHub> hubContext) =>
{
    var actor = http.User?.FindFirst(System.Security.Claims.ClaimTypes.Email)?.Value
        ?? http.User?.Identity?.Name
        ?? "Operator";
    var result = store.UpdateExperience(dto, actor);
    if (!result.Success)
    {
        return Results.BadRequest(new { error = result.ErrorMessage });
    }

    if (result.Changed)
    {
        await hubContext.Clients.All.SendAsync("ExperienceChanged", new
        {
            experience = result.State,
            reason = result.TriggerReason ?? "OperatorUpdate",
            timestamp = DateTimeOffset.UtcNow
        });
    }

    return Results.Ok(result.State);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

static async Task BroadcastExperienceTriggerAsync(IArenaProjectStore store, IHubContext<ArenaPocHub> hubContext, string trigger, string? detail = null)
{
    var trigRes = store.ApplyExperienceLifecycleTrigger(trigger, detail);
    if (trigRes != null && trigRes.Changed)
    {
        await hubContext.Clients.All.SendAsync("ExperienceChanged", new
        {
            experience = trigRes.State,
            reason = trigRes.TriggerReason ?? trigger,
            timestamp = DateTimeOffset.UtcNow
        });
    }
}

app.MapGet("/api/status", () => Results.Ok(new
{
    status = "ONLINE",
    service = "Arena Voice POC Minimal Bridge",
    port = port,
    timestamp = DateTimeOffset.UtcNow
}));

// =========================================================================
// 3. EVENT & PROJECT MANAGEMENT ENDPOINTS (Milestone 2B, 3A & 3C)
// =========================================================================

// GET /api/events/current — Obtém os detalhes, branding e timers do evento ativo
app.MapGet("/api/events/current", (IArenaProjectStore store) =>
{
    var currentEvent = store.GetCurrentEvent();
    return currentEvent != null
        ? Results.Ok(currentEvent)
        : Results.NotFound(new { error = "Nenhum evento ativo encontrado." });
});

// PUT /api/events/current — Atualiza metadados e configurações do evento ativo
app.MapPut("/api/events/current", async (UpdateEventDto dto, IArenaProjectStore store, IHubContext<ArenaPocHub> hubContext) =>
{
    var currentEvent = store.GetCurrentEvent();
    if (currentEvent == null)
    {
        return Results.NotFound(new { error = "Nenhum evento ativo encontrado." });
    }

    if (dto.ExpectedUpdatedAt.HasValue && dto.ExpectedUpdatedAt.Value != currentEvent.UpdatedAt)
    {
        return Results.Conflict(new
        {
            error = "O evento foi atualizado por outra operação. Recarregue-o antes de salvar.",
            currentUpdatedAt = currentEvent.UpdatedAt
        });
    }

    var originalTimers = currentEvent.Timers;
    var originalPresentationRules = currentEvent.PresentationRules;
    var presentationRules = dto.PresentationRules?.ApplyTo(currentEvent.PresentationRules);
    if (presentationRules is not null && !presentationRules.HasValidStageAvailability())
    {
        return Results.BadRequest(new { error = "VotingClosed só pode estar disponível quando VotingOpen também está disponível." });
    }

    if (!string.IsNullOrWhiteSpace(dto.Title))
    {
        if (dto.Title.Trim().Length < 3 || dto.Title.Trim().Length > 150)
            return Results.BadRequest(new { error = "O título deve ter entre 3 e 150 caracteres." });
        currentEvent.Title = dto.Title.Trim();
    }

    if (dto.Description != null)
    {
        currentEvent.Description = dto.Description.Trim();
    }

    if (dto.ScheduledDate.HasValue)
    {
        currentEvent.ScheduledDate = dto.ScheduledDate.Value;
    }

    bool brandingChanged = false;
    if (dto.Branding != null)
    {
        var hexRegex = new Regex(@"^#([A-Fa-f0-9]{6})$");
        var primary = dto.Branding.PrimaryColor ?? currentEvent.Branding.PrimaryColor;
        var secondary = dto.Branding.SecondaryColor ?? currentEvent.Branding.SecondaryColor;

        if (!hexRegex.IsMatch(primary))
            return Results.BadRequest(new { error = "primaryColor deve ser uma cor hexadecimal válida (ex: #d90429)." });
        if (!hexRegex.IsMatch(secondary))
            return Results.BadRequest(new { error = "secondaryColor deve ser uma cor hexadecimal válida (ex: #ffd166)." });

        currentEvent.Branding = new BrandingConfig
        {
            PrimaryColor = primary,
            SecondaryColor = secondary,
            LogoUrl = dto.Branding.LogoUrl ?? currentEvent.Branding.LogoUrl,
            Tagline = dto.Branding.Tagline ?? currentEvent.Branding.Tagline,
            CoverImageUrl = dto.Branding.CoverImageUrl ?? currentEvent.Branding.CoverImageUrl,
            VideoUrl = dto.Branding.VideoUrl ?? currentEvent.Branding.VideoUrl,
            MediaMode = dto.Branding.MediaMode ?? currentEvent.Branding.MediaMode
        };
        brandingChanged = true;
    }

    if (dto.Timers != null)
    {
        currentEvent.Timers = new TimerConfig
        {
            PitchDurationSeconds = dto.Timers.PitchDurationSeconds.HasValue && dto.Timers.PitchDurationSeconds > 0
                ? dto.Timers.PitchDurationSeconds.Value
                : currentEvent.Timers.PitchDurationSeconds,
            QaDurationSeconds = dto.Timers.QaDurationSeconds.HasValue && dto.Timers.QaDurationSeconds > 0
                ? dto.Timers.QaDurationSeconds.Value
                : currentEvent.Timers.QaDurationSeconds,
            VotingDurationSeconds = dto.Timers.VotingDurationSeconds.HasValue && dto.Timers.VotingDurationSeconds > 0
                ? dto.Timers.VotingDurationSeconds.Value
                : currentEvent.Timers.VotingDurationSeconds,
            LockoutEnabled = dto.Timers.LockoutEnabled ?? currentEvent.Timers.LockoutEnabled
        };
    }

    if (presentationRules != null)
    {
        currentEvent.PresentationRules = presentationRules;
    }

    var configurationChanged =
        currentEvent.Timers != originalTimers ||
        currentEvent.PresentationRules != originalPresentationRules;
    var updateResult = store.UpdateEvent(currentEvent);
    if (updateResult.Conflict)
    {
        return Results.Conflict(new { error = updateResult.ErrorMessage });
    }
    if (!updateResult.Success)
    {
        return Results.NotFound(new { error = updateResult.ErrorMessage });
    }
    currentEvent = store.GetEventById(currentEvent.Id) ?? currentEvent;

    if (brandingChanged)
    {
        await hubContext.Clients.All.SendAsync("EventBrandingUpdated", new
        {
            eventId = currentEvent.Id,
            branding = currentEvent.Branding,
            timestamp = DateTimeOffset.UtcNow
        });
    }

    if (configurationChanged)
    {
        await hubContext.Clients.All.SendAsync("EventConfigurationUpdated", new
        {
            @event = currentEvent,
            timestamp = DateTimeOffset.UtcNow
        });
    }

    return Results.Ok(currentEvent);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// GET /api/events — Lista todos os eventos com filtro opcional por status
app.MapGet("/api/events", (IArenaProjectStore store, string? status) =>
{
    EventStatus? filter = null;
    if (!string.IsNullOrWhiteSpace(status))
    {
        if (Enum.TryParse<EventStatus>(status, ignoreCase: true, out var parsed))
        {
            filter = parsed;
        }
        else
        {
            return Results.BadRequest(new
            {
                error = $"Status inválido: '{status}'. Valores permitidos: Draft, Ready, Active, Finished, Archived.",
                allowed = Enum.GetNames<EventStatus>()
            });
        }
    }

    var events = store.GetAllEvents(filter);
    return Results.Ok(events);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// GET /api/events/{id} — Detalhes de um evento específico
app.MapGet("/api/events/{id}", (string id, IArenaProjectStore store) =>
{
    var evt = store.GetEventById(id);
    return evt != null
        ? Results.Ok(evt)
        : Results.NotFound(new { error = "Evento não encontrado.", id });
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// POST /api/events — Cria novo evento
// GET /api/events/{id}/results — Classificação oficial consolidada (Milestone 6A)
app.MapGet("/api/events/{id}/results", (string id, IArenaProjectStore store) =>
{
    var results = store.GetEventResults(id);
    return results is not null
        ? Results.Ok(results)
        : Results.NotFound(new { error = "Evento não encontrado.", id });
});

app.MapPost("/api/events", (CreateEventDto dto, IArenaProjectStore store) =>
{
    if (string.IsNullOrWhiteSpace(dto.Title) || dto.Title.Trim().Length < 3 || dto.Title.Trim().Length > 150)
    {
        return Results.BadRequest(new { error = "O título é obrigatório e deve ter entre 3 e 150 caracteres." });
    }

    var hexRegex = new Regex(@"^#([A-Fa-f0-9]{6})$");
    var primary = dto.Branding?.PrimaryColor ?? "#d90429";
    var secondary = dto.Branding?.SecondaryColor ?? "#ffd166";

    if (!hexRegex.IsMatch(primary))
        return Results.BadRequest(new { error = "primaryColor deve ser uma cor hexadecimal válida (ex: #d90429)." });
    if (!hexRegex.IsMatch(secondary))
        return Results.BadRequest(new { error = "secondaryColor deve ser uma cor hexadecimal válida (ex: #ffd166)." });

    var presentationRules = dto.PresentationRules?.ApplyTo(new PresentationRules()) ?? new PresentationRules();
    if (!presentationRules.HasValidStageAvailability())
    {
        return Results.BadRequest(new { error = "VotingClosed só pode estar disponível quando VotingOpen também está disponível." });
    }

    var newEvent = new Event
    {
        Title = dto.Title.Trim(),
        Description = dto.Description?.Trim() ?? string.Empty,
        ScheduledDate = dto.ScheduledDate ?? DateTimeOffset.UtcNow.AddDays(7),
        Status = dto.Status ?? EventStatus.Draft,
        Branding = new BrandingConfig
        {
            PrimaryColor = primary,
            SecondaryColor = secondary,
            LogoUrl = dto.Branding?.LogoUrl?.Trim() ?? "/branding/event-logo.png",
            Tagline = dto.Branding?.Tagline?.Trim() ?? "O palco onde as melhores ideias conquistam as cadeiras.",
            CoverImageUrl = dto.Branding?.CoverImageUrl?.Trim() ?? string.Empty,
            VideoUrl = dto.Branding?.VideoUrl?.Trim() ?? string.Empty,
            MediaMode = dto.Branding?.MediaMode?.Trim() ?? "auto"
        },
        Timers = new TimerConfig
        {
            PitchDurationSeconds = dto.Timers?.PitchDurationSeconds ?? 180,
            QaDurationSeconds = dto.Timers?.QaDurationSeconds ?? 120,
            VotingDurationSeconds = dto.Timers?.VotingDurationSeconds ?? 30,
            LockoutEnabled = dto.Timers?.LockoutEnabled ?? true
        },
        PresentationRules = presentationRules
    };

    var created = store.AddEvent(newEvent);
    return Results.Created($"/api/events/{created.Id}", created);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// PUT /api/events/{id} — Atualiza evento específico e suas configurações
app.MapPut("/api/events/{id}", async (string id, UpdateEventDto dto, IArenaProjectStore store, IHubContext<ArenaPocHub> hubContext) =>
{
    var evt = store.GetEventById(id);
    if (evt == null)
    {
        return Results.NotFound(new { error = "Evento não encontrado.", id });
    }

    if (dto.ExpectedUpdatedAt.HasValue && dto.ExpectedUpdatedAt.Value != evt.UpdatedAt)
    {
        return Results.Conflict(new
        {
            error = "O evento foi atualizado por outra operação. Recarregue-o antes de salvar.",
            currentUpdatedAt = evt.UpdatedAt
        });
    }

    var originalTimers = evt.Timers;
    var originalPresentationRules = evt.PresentationRules;
    var presentationRules = dto.PresentationRules?.ApplyTo(evt.PresentationRules);
    if (presentationRules is not null && !presentationRules.HasValidStageAvailability())
    {
        return Results.BadRequest(new { error = "VotingClosed só pode estar disponível quando VotingOpen também está disponível." });
    }

    if (!string.IsNullOrWhiteSpace(dto.Title))
    {
        if (dto.Title.Trim().Length < 3 || dto.Title.Trim().Length > 150)
            return Results.BadRequest(new { error = "O título deve ter entre 3 e 150 caracteres." });
        evt.Title = dto.Title.Trim();
    }

    if (dto.Description != null)
    {
        evt.Description = dto.Description.Trim();
    }

    if (dto.ScheduledDate.HasValue)
    {
        evt.ScheduledDate = dto.ScheduledDate.Value;
    }

    if (dto.Status.HasValue)
    {
        if (dto.Status.Value == EventStatus.Active && evt.Status != EventStatus.Active)
        {
            return Results.BadRequest(new
            {
                error = "Não é permitido promover um evento para 'Active' via PUT. Use POST /api/events/{id}/activate para ativação atômica."
            });
        }
        if (evt.Status != EventStatus.Active)
        {
            evt.Status = dto.Status.Value;
        }
    }

    bool brandingChanged = false;
    if (dto.Branding != null)
    {
        var hexRegex = new Regex(@"^#([A-Fa-f0-9]{6})$");
        var primary = dto.Branding.PrimaryColor ?? evt.Branding.PrimaryColor;
        var secondary = dto.Branding.SecondaryColor ?? evt.Branding.SecondaryColor;

        if (!hexRegex.IsMatch(primary))
            return Results.BadRequest(new { error = "primaryColor deve ser uma cor hexadecimal válida (ex: #d90429)." });
        if (!hexRegex.IsMatch(secondary))
            return Results.BadRequest(new { error = "secondaryColor deve ser uma cor hexadecimal válida (ex: #ffd166)." });

        evt.Branding = new BrandingConfig
        {
            PrimaryColor = primary,
            SecondaryColor = secondary,
            LogoUrl = dto.Branding.LogoUrl ?? evt.Branding.LogoUrl,
            Tagline = dto.Branding.Tagline ?? evt.Branding.Tagline,
            CoverImageUrl = dto.Branding.CoverImageUrl ?? evt.Branding.CoverImageUrl,
            VideoUrl = dto.Branding.VideoUrl ?? evt.Branding.VideoUrl,
            MediaMode = dto.Branding.MediaMode ?? evt.Branding.MediaMode
        };
        brandingChanged = true;
    }

    if (dto.Timers != null)
    {
        evt.Timers = new TimerConfig
        {
            PitchDurationSeconds = dto.Timers.PitchDurationSeconds.HasValue && dto.Timers.PitchDurationSeconds > 0
                ? dto.Timers.PitchDurationSeconds.Value
                : evt.Timers.PitchDurationSeconds,
            QaDurationSeconds = dto.Timers.QaDurationSeconds.HasValue && dto.Timers.QaDurationSeconds > 0
                ? dto.Timers.QaDurationSeconds.Value
                : evt.Timers.QaDurationSeconds,
            VotingDurationSeconds = dto.Timers.VotingDurationSeconds.HasValue && dto.Timers.VotingDurationSeconds > 0
                ? dto.Timers.VotingDurationSeconds.Value
                : evt.Timers.VotingDurationSeconds,
            LockoutEnabled = dto.Timers.LockoutEnabled ?? evt.Timers.LockoutEnabled
        };
    }

    if (presentationRules != null)
    {
        evt.PresentationRules = presentationRules;
    }

    var configurationChanged =
        evt.Timers != originalTimers ||
        evt.PresentationRules != originalPresentationRules;
    var updateResult = store.UpdateEvent(evt);
    if (updateResult.Conflict)
    {
        return Results.Conflict(new { error = updateResult.ErrorMessage, id });
    }
    if (!updateResult.Success)
    {
        return Results.NotFound(new { error = updateResult.ErrorMessage, id });
    }
    evt = store.GetEventById(id) ?? evt;

    var activeContext = store.GetActiveContext();
    if (activeContext.CurrentEventId == id && brandingChanged)
    {
        await hubContext.Clients.All.SendAsync("EventBrandingUpdated", new
        {
            eventId = evt.Id,
            branding = evt.Branding,
            timestamp = DateTimeOffset.UtcNow
        });
    }

    if (activeContext.CurrentEventId == id && configurationChanged)
    {
        await hubContext.Clients.All.SendAsync("EventConfigurationUpdated", new
        {
            @event = evt,
            timestamp = DateTimeOffset.UtcNow
        });
    }

    return Results.Ok(evt);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// POST /api/events/{id}/activate — Ativação atômica de evento
app.MapPost("/api/events/{id}/activate", async (string id, IArenaProjectStore store, IHubContext<ArenaPocHub> hubContext) =>
{
    var result = store.ActivateEvent(id);
    if (result.Success) { await BroadcastExperienceTriggerAsync(store, hubContext, "EventActivated", result.ActivatedEvent?.Id); }
    if (!result.Success)
    {
        if (store.GetEventById(id) == null)
        {
            return Results.NotFound(new { error = result.ErrorMessage, id });
        }
        return Results.Conflict(new { error = result.ErrorMessage, id });
    }

    await hubContext.Clients.All.SendAsync("ActiveEventChanged", new
    {
        @event = result.ActivatedEvent,
        previousEventId = result.PreviousEvent?.Id,
        timestamp = DateTimeOffset.UtcNow
    });
    await hubContext.Clients.All.SendAsync("ChairsReset");
    if (result.ArchivedRound != null)
    {
        await hubContext.Clients.All.SendAsync("RoundArchived", new
        {
            round = RoundDto.FromEntity(result.ArchivedRound),
            timestamp = DateTimeOffset.UtcNow
        });
    }

    return Results.Ok(new
    {
        success = true,
        activatedEvent = result.ActivatedEvent,
        previousEvent = result.PreviousEvent,
        archivedRound = result.ArchivedRound != null ? RoundDto.FromEntity(result.ArchivedRound) : null
    });
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// POST /api/events/{id}/finish — Encerra formalmente o evento
app.MapPost("/api/events/{id}/finish", async (string id, IArenaProjectStore store, IHubContext<ArenaPocHub> hubContext) =>
{
    var wasActiveEvent = store.GetActiveContext().CurrentEventId == id;
    var result = store.FinishEvent(id);
    if (!result.Success)
    {
        if (result.NotFound)
        {
            return Results.NotFound(new { error = result.ErrorMessage ?? "Evento não encontrado.", id });
        }
        return Results.Conflict(new { error = result.ErrorMessage ?? "O evento não pôde ser finalizado.", id });
    }

    await BroadcastExperienceTriggerAsync(store, hubContext, "EventFinished", result.FinishedEvent?.Id);
    if (wasActiveEvent)
    {
        await hubContext.Clients.All.SendAsync("CurrentProjectChanged", new
        {
            project = (Project?)null,
            previousProject = (Project?)null,
            timestamp = DateTimeOffset.UtcNow
        });
        await hubContext.Clients.All.SendAsync("ChairsReset");
    }
    if (result.ArchivedRound != null)
    {
        await hubContext.Clients.All.SendAsync("RoundArchived", new
        {
            round = RoundDto.FromEntity(result.ArchivedRound),
            timestamp = DateTimeOffset.UtcNow
        });
    }

    return Results.Ok(new
    {
        success = true,
        finishedEvent = result.FinishedEvent,
        archivedRound = result.ArchivedRound != null ? RoundDto.FromEntity(result.ArchivedRound) : null
    });
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// POST /api/events/{id}/archive — Arquiva evento inativo
app.MapPost("/api/events/{id}/archive", (string id, IArenaProjectStore store) =>
{
    var result = store.ArchiveEvent(id);
    if (!result.Success)
    {
        if (result.IsActiveEvent)
        {
            return Results.Conflict(new { error = result.ErrorMessage, id });
        }
        return Results.NotFound(new { error = result.ErrorMessage, id });
    }

    return Results.Ok(new { success = true, archivedEvent = result.ArchivedEvent });
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// POST /api/events/{id}/duplicate — Duplica evento existente como Draft
app.MapPost("/api/events/{id}/duplicate", (string id, IArenaProjectStore store) =>
{
    var duplicated = store.DuplicateEvent(id);
    if (duplicated == null)
    {
        return Results.NotFound(new { error = "Evento de origem não encontrado.", id });
    }

    return Results.Created($"/api/events/{duplicated.Id}", duplicated);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// =========================================================================
// GESTÃO DE JURADOS & BANCA DO EVENTO (Milestone 3E)
// =========================================================================

// GET /api/judges — Catálogo global de jurados
app.MapGet("/api/judges", (IArenaProjectStore store, bool? includeInactive) =>
{
    var judges = store.GetAllJudges(includeInactive ?? false);
    return Results.Ok(judges);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// GET /api/judges/{id} — Detalhes de um jurado específico
app.MapGet("/api/judges/{id}", (string id, IArenaProjectStore store) =>
{
    var judge = store.GetJudgeById(id);
    return judge != null
        ? Results.Ok(judge)
        : Results.NotFound(new { error = "Jurado não encontrado.", id });
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// POST /api/judges — Cadastra novo jurado no catálogo
app.MapPost("/api/judges", (CreateJudgeDto dto, IArenaProjectStore store) =>
{
    if (string.IsNullOrWhiteSpace(dto.Name) || dto.Name.Trim().Length < 3 || dto.Name.Trim().Length > 100)
    {
        return Results.BadRequest(new { error = "O nome do jurado é obrigatório e deve ter entre 3 e 100 caracteres." });
    }
    if (string.IsNullOrWhiteSpace(dto.Company) || dto.Company.Trim().Length < 2)
    {
        return Results.BadRequest(new { error = "A empresa/organização é obrigatória." });
    }
    if (string.IsNullOrWhiteSpace(dto.Role) || dto.Role.Trim().Length < 2)
    {
        return Results.BadRequest(new { error = "O cargo do jurado é obrigatório." });
    }
    if (!string.IsNullOrEmpty(dto.AvatarUrl) && dto.AvatarUrl.Trim().Length > 500)
    {
        return Results.BadRequest(new { error = "A URL do avatar/foto deve ter no máximo 500 caracteres." });
    }

    var newJudge = new Judge
    {
        Name = dto.Name.Trim(),
        Company = dto.Company.Trim(),
        Role = dto.Role.Trim(),
        AvatarUrl = dto.AvatarUrl?.Trim() ?? string.Empty,
        Bio = dto.Bio?.Trim(),
        Expertise = dto.Expertise,
        SocialUrl = dto.SocialUrl?.Trim(),
        IsActive = dto.IsActive ?? true,
        Email = dto.Email?.Trim()
    };

    var created = store.AddJudge(newJudge);
    return Results.Created($"/api/judges/{created.Id}", created);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// PUT /api/judges/{id} — Atualiza dados cadastrais de um jurado
app.MapPut("/api/judges/{id}", (string id, UpdateJudgeDto dto, IArenaProjectStore store) =>
{
    var existing = store.GetJudgeById(id);
    if (existing == null)
    {
        return Results.NotFound(new { error = "Jurado não encontrado.", id });
    }

    if (!string.IsNullOrWhiteSpace(dto.Name))
    {
        if (dto.Name.Trim().Length < 3 || dto.Name.Trim().Length > 100)
            return Results.BadRequest(new { error = "O nome do jurado deve ter entre 3 e 100 caracteres." });
        existing.Name = dto.Name.Trim();
    }

    if (!string.IsNullOrWhiteSpace(dto.Company))
    {
        existing.Company = dto.Company.Trim();
    }

    if (!string.IsNullOrWhiteSpace(dto.Role))
    {
        existing.Role = dto.Role.Trim();
    }

    if (dto.AvatarUrl != null)
    {
        existing.AvatarUrl = dto.AvatarUrl.Trim();
    }

    if (dto.Bio != null)
    {
        existing.Bio = dto.Bio.Trim();
    }

    if (dto.Expertise != null)
    {
        existing.Expertise = dto.Expertise;
    }

    if (dto.SocialUrl != null)
    {
        existing.SocialUrl = dto.SocialUrl.Trim();
    }

    if (dto.IsActive.HasValue)
    {
        existing.IsActive = dto.IsActive.Value;
    }

    if (dto.Email != null)
    {
        existing.Email = dto.Email.Trim();
    }

    store.UpdateJudge(existing);
    return Results.Ok(existing);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// DELETE /api/judges/{id} — Remove jurado com proteção contra exclusão de membros da banca ativa
app.MapDelete("/api/judges/{id}", (string id, IArenaProjectStore store) =>
{
    var result = store.DeleteJudge(id);
    if (result.NotFound)
    {
        return Results.NotFound(new { error = result.ErrorMessage, id });
    }
    if (result.IsAssignedToActiveEvent)
    {
        return Results.Conflict(new { error = result.ErrorMessage, id });
    }

    return Results.Ok(new { success = true, id, message = "Jurado removido com sucesso." });
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// GET /api/events/{id}/jury — Obtém a composição da banca do evento
app.MapGet("/api/events/{id}/jury", (string id, IArenaProjectStore store) =>
{
    var evt = store.GetEventById(id);
    if (evt == null)
    {
        return Results.NotFound(new { error = "Evento não encontrado.", id });
    }

    var jury = store.GetEventJury(id);
    return Results.Ok(new EventJuryDto(id, jury.Select(j => new EventJuryMemberDto(j.ChairId, j.Judge!, j.AssignedAt)).ToList()));
});

// PUT /api/events/{id}/jury — Aloca ou atualiza a banca do evento
app.MapPut("/api/events/{id}/jury", async (string id, AssignEventJuryDto dto, IArenaProjectStore store, IHubContext<ArenaPocHub> hubContext) =>
{
    var evt = store.GetEventById(id);
    if (evt == null)
    {
        return Results.NotFound(new { error = "Evento não encontrado.", id });
    }

    var result = store.AssignEventJury(id, dto.Assignments ?? Array.Empty<JuryAssignmentItemDto>());
    if (!result.Success)
    {
        return Results.BadRequest(new { error = result.ErrorMessage, id });
    }

    var activeContext = store.GetActiveContext();
    if (activeContext.CurrentEventId == id)
    {
        await hubContext.Clients.All.SendAsync("EventJuryUpdated", new
        {
            eventId = id,
            jury = result.Jury,
            timestamp = DateTimeOffset.UtcNow
        });
    }

    return Results.Ok(new EventJuryDto(id, result.Jury!.Select(j => new EventJuryMemberDto(j.ChairId, j.Judge!, j.AssignedAt)).ToList()));
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// GET /api/projects — Lista projetos do evento
app.MapGet("/api/projects", (IArenaProjectStore store, string? eventId, bool? includeCompleted) =>
{
    var targetEventId = eventId ?? store.GetActiveContext().CurrentEventId;
    if (string.IsNullOrEmpty(targetEventId))
    {
        return Results.Ok(Array.Empty<Project>());
    }

    var projects = store.GetProjectsByEvent(targetEventId, includeCompleted ?? false);
    return Results.Ok(projects);
});

// GET /api/projects/{id} — Obtém detalhes de um projeto específico
app.MapGet("/api/projects/{id}", (string id, IArenaProjectStore store) =>
{
    var project = store.GetProjectById(id);
    return project != null
        ? Results.Ok(project)
        : Results.NotFound(new { error = "Projeto não encontrado.", id });
});

// POST /api/projects — Cria novo projeto
app.MapPost("/api/projects", (CreateProjectDto dto, IArenaProjectStore store) =>
{
    var currentEvent = store.GetCurrentEvent();
    if (currentEvent == null)
    {
        return Results.NotFound(new { error = "Nenhum evento ativo para associar o projeto." });
    }

    if (string.IsNullOrWhiteSpace(dto.Title) || dto.Title.Trim().Length < 3 || dto.Title.Trim().Length > 120)
    {
        return Results.BadRequest(new { error = "O campo title é obrigatório e deve ter entre 3 e 120 caracteres." });
    }

    if (string.IsNullOrWhiteSpace(dto.PitchLeader) || dto.PitchLeader.Trim().Length < 2 || dto.PitchLeader.Trim().Length > 100)
    {
        return Results.BadRequest(new { error = "O campo pitchLeader é obrigatório e deve ter entre 2 e 100 caracteres." });
    }

    if (string.IsNullOrWhiteSpace(dto.Track) || dto.Track.Trim().Length < 2 || dto.Track.Trim().Length > 50)
    {
        return Results.BadRequest(new { error = "O campo track é obrigatório e deve ter entre 2 e 50 caracteres." });
    }

    var existingProjects = store.GetProjectsByEvent(currentEvent.Id, includeCompleted: true);
    var nextOrderIndex = dto.OrderIndex is > 0
        ? dto.OrderIndex.Value
        : (existingProjects.Count > 0 ? existingProjects.Max(p => p.OrderIndex) + 1 : 1);

    var project = new Project
    {
        EventId = currentEvent.Id,
        Title = dto.Title.Trim(),
        PitchLeader = dto.PitchLeader.Trim(),
        Track = dto.Track.Trim(),
        Description = dto.Description?.Trim() ?? string.Empty,
        OrderIndex = nextOrderIndex,
        Status = ProjectStatus.Pending,
        Media = new ProjectMedia
        {
            LogoUrl = dto.LogoUrl?.Trim() ?? string.Empty,
            CoverImageUrl = dto.CoverImageUrl?.Trim() ?? string.Empty,
            VideoUrl = dto.VideoUrl?.Trim() ?? string.Empty,
            Items = dto.MediaItems ?? new()
        }
    };

    var created = store.AddProject(project);
    return Results.Created($"/api/projects/{created.Id}", created);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// POST /api/upload — Upload seguro de mídia e áudio (Phase 5C.2B / 5C.4 / 5H.4)
app.MapPost("/api/upload", async (IFormFile? file, IWebHostEnvironment env) =>
{
    var validation = await FileUploadValidator.ValidateAsync(file);
    if (!validation.IsValid || file == null)
    {
        return Results.BadRequest(new { error = validation.ErrorMessage ?? "Arquivo inválido." });
    }

    var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
    var safeFileName = $"{Guid.NewGuid():N}{ext}";
    var configuredUploads = Environment.GetEnvironmentVariable("UPLOADS_DIR") ?? Environment.GetEnvironmentVariable("UPLOADS_PATH");
    var targetDir = !string.IsNullOrWhiteSpace(configuredUploads)
        ? configuredUploads
        : Path.Combine(env.ContentRootPath, "uploads");
    if (!Directory.Exists(targetDir)) Directory.CreateDirectory(targetDir);
    var targetPath = Path.Combine(targetDir, safeFileName);

    using (var stream = new FileStream(targetPath, FileMode.Create, FileAccess.Write, FileShare.Read))
    {
        await file.CopyToAsync(stream);
        await stream.FlushAsync();
    }

    return Results.Ok(new
    {
        url = $"/uploads/{safeFileName}",
        fileName = file.FileName,
        safeFileName,
        category = validation.Category,
        size = file.Length,
        contentType = file.ContentType
    });
}).DisableAntiforgery().RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// PUT /api/projects/{id} — Atualiza dados de um projeto existente
app.MapPut("/api/projects/{id}", async (string id, UpdateProjectDto dto, IArenaProjectStore store, IHubContext<ArenaPocHub> hubContext) =>
{

    var project = store.GetProjectById(id);
    if (project == null)
    {
        return Results.NotFound(new { error = "Projeto não encontrado.", id });
    }


    if (!string.IsNullOrWhiteSpace(dto.Title))
    {
        if (dto.Title.Trim().Length < 3 || dto.Title.Trim().Length > 120)
            return Results.BadRequest(new { error = "O campo title deve ter entre 3 e 120 caracteres." });
        project.Title = dto.Title.Trim();
    }

    if (!string.IsNullOrWhiteSpace(dto.PitchLeader))
    {
        if (dto.PitchLeader.Trim().Length < 2 || dto.PitchLeader.Trim().Length > 100)
            return Results.BadRequest(new { error = "O campo pitchLeader deve ter entre 2 e 100 caracteres." });
        project.PitchLeader = dto.PitchLeader.Trim();
    }

    if (!string.IsNullOrWhiteSpace(dto.Track))
    {
        if (dto.Track.Trim().Length < 2 || dto.Track.Trim().Length > 50)
            return Results.BadRequest(new { error = "O campo track deve ter entre 2 e 50 caracteres." });
        project.Track = dto.Track.Trim();
    }

    if (dto.Description != null)
    {
        project.Description = dto.Description.Trim();
    }

    if (dto.OrderIndex is > 0)
    {
        project.OrderIndex = dto.OrderIndex.Value;
    }

    if (dto.LogoUrl != null || dto.CoverImageUrl != null || dto.VideoUrl != null || dto.MediaItems != null)
    {
        // Regra: string vazia ("") preserva o valor existente no banco (não sobrescreve).
        // Apenas uma URL preenchida com conteúdo efetivo atualiza o campo.
        // Isso evita que "não editar o campo" (envio de "") apague uma URL previamente salva.
        var newLogoUrl       = string.IsNullOrWhiteSpace(dto.LogoUrl)       ? project.Media.LogoUrl       : dto.LogoUrl.Trim();
        var newCoverImageUrl = string.IsNullOrWhiteSpace(dto.CoverImageUrl) ? project.Media.CoverImageUrl : dto.CoverImageUrl.Trim();
        var newVideoUrl      = string.IsNullOrWhiteSpace(dto.VideoUrl)      ? project.Media.VideoUrl      : dto.VideoUrl.Trim();

        project.Media = new ProjectMedia
        {
            LogoUrl       = newLogoUrl,
            CoverImageUrl = newCoverImageUrl,
            VideoUrl      = newVideoUrl,
            Items         = dto.MediaItems ?? project.Media.Items ?? new()
        };
    }

    if (dto.Status.HasValue)
    {
        project.Status = dto.Status.Value;
    }


    store.UpdateProject(project);

    var reloadedAfterSave = store.GetProjectById(id);

    var activeContext = store.GetActiveContext();
    if (activeContext.CurrentProjectId == id)
    {
        await hubContext.Clients.All.SendAsync("CurrentProjectChanged", new
        {
            project = project,
            previousProjectId = (string?)null,
            timestamp = DateTimeOffset.UtcNow
        });
    }

    return Results.Ok(reloadedAfterSave ?? project);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// DELETE /api/projects/{id} — Remove um projeto
app.MapDelete("/api/projects/{id}", (string id, IArenaProjectStore store) =>
{
    var deleteResult = store.DeleteProject(id);
    if (deleteResult.IsActiveProject)
    {
        return Results.Conflict(new { error = "Cannot delete the currently active project." });
    }

    if (deleteResult.NotFound)
    {
        return Results.NotFound(new { error = "Projeto não encontrado.", id });
    }

    return Results.Ok(new { message = "Projeto removido com sucesso.", id });
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// POST /api/projects/{id}/select — Seleciona projeto ativo
app.MapPost("/api/projects/{id}/select", async (string id, IArenaProjectStore store, IHubContext<ArenaPocHub> hubContext) =>
{
    var result = store.SelectProject(id);
    if (!result.Success)
    {
        if (result.ErrorMessage?.Contains("não pertence ao evento ativo") == true)
        {
            return Results.BadRequest(new { error = result.ErrorMessage, id });
        }
        if (store.GetProjectById(id) == null)
        {
            return Results.NotFound(new { error = result.ErrorMessage ?? "Projeto não encontrado.", id });
        }
        return Results.Conflict(new { error = result.ErrorMessage ?? "O projeto não pôde ser selecionado.", id });
    }

    if (result.PreviousProject != null || result.CurrentProject != null)
    {
        await hubContext.Clients.All.SendAsync("CurrentProjectChanged", new
        {
            project = result.CurrentProject,
            previousProjectId = result.PreviousProject?.Id,
            timestamp = DateTimeOffset.UtcNow
        });
    }

    // Notifica arquivamento de rodada anterior (se arquivada durante troca de projeto)
    if (result.ArchivedRound != null)
    {
        await hubContext.Clients.All.SendAsync("RoundArchived", new
        {
            round = RoundDto.FromEntity(result.ArchivedRound),
            timestamp = DateTimeOffset.UtcNow
        });
    }

    // Notifica reset de cadeiras
    await hubContext.Clients.All.SendAsync("ChairsReset");

    await BroadcastExperienceTriggerAsync(store, hubContext, "ProjectSelected", result.CurrentProject?.Id);
    var activePitch = store.GetPitchState();
    await hubContext.Clients.All.SendAsync("PitchStageChanged", new
    {
        projectId = result.CurrentProject?.Id,
        previousStage = (string?)null,
        currentStage = activePitch.StageName,
        stage = activePitch.StageName,
        stageCode = activePitch.StageCode,
        stageStartedAt = activePitch.StageStartedAt,
        durationSeconds = activePitch.DurationSeconds,
        remainingSeconds = activePitch.RemainingSeconds,
        isPaused = activePitch.IsPaused,
        isExpired = activePitch.IsExpired,
        isVotingAllowed = activePitch.IsVotingAllowed,
        canChairPress = activePitch.CanChairPress,
        chairPressDenialReason = activePitch.ChairPressDenialReason,
        pitchSequence = activePitch.PitchSequence,
        timestamp = DateTimeOffset.UtcNow
    });

    return Results.Ok(new
    {
        success = true,
        currentProject = result.CurrentProject,
        previousProject = result.PreviousProject,
        activeContext = store.GetActiveContext()
    });
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// =========================================================================
// 4. PITCH LIFECYCLE & TIMERS ENGINE (MILESTONE 3B & 3C)
// =========================================================================

// GET /api/pitch/state — Retorna estado atual da máquina de estados do pitch e timers
app.MapGet("/api/pitch/state", (IArenaProjectStore store) =>
{
    return Results.Ok(store.GetPitchState());
});

// POST /api/pitch/transition — Endpoint canônico de transição de estágio
app.MapPost("/api/pitch/transition", async (PitchTransitionDto dto, IArenaProjectStore store, IHubContext<ArenaPocHub> hubContext) =>
{
    var raw = dto?.TargetStage ?? string.Empty;
    var normalized = raw.Trim().Replace("&", "").Replace(" ", "").ToLowerInvariant();

    PitchStage targetStage;
    if (normalized == "waiting" || normalized == "0")
        targetStage = PitchStage.Waiting;
    else if (normalized == "pitchrunning" || normalized == "running" || normalized == "pitch" || normalized == "1")
        targetStage = PitchStage.PitchRunning;
    else if (normalized == "qa" || normalized == "qanda" || normalized == "2")
        targetStage = PitchStage.QA;
    else if (normalized == "votingopen" || normalized == "voting_open" || normalized == "voteopen" || normalized == "3")
        targetStage = PitchStage.VotingOpen;
    else if (normalized == "votingclosed" || normalized == "voting_closed" || normalized == "voteclosed" || normalized == "4")
        targetStage = PitchStage.VotingClosed;
    else if (normalized == "finished" || normalized == "complete" || normalized == "completed" || normalized == "5")
        targetStage = PitchStage.Finished;
    else
    {
        return Results.UnprocessableEntity(new
        {
            error = $"Estágio de transição desconhecido ou inválido: '{raw}'.",
            allowedStages = Enum.GetNames<PitchStage>()
        });
    }

    var result = store.TransitionPitch(targetStage);
    if (!result.Success)
    {
        if (result.NoActiveProject || result.NoActiveEvent)
        {
            return Results.BadRequest(new { error = result.ErrorMessage });
        }
        if (result.IsInvalidTransition)
        {
            return Results.UnprocessableEntity(new
            {
                error = result.ErrorMessage,
                currentStage = result.CurrentStage.ToString(),
                targetStage = targetStage.ToString()
            });
        }
        return Results.BadRequest(new { error = result.ErrorMessage });
    }

    var state = store.GetPitchState();

    // Transmite evento canônico SignalR PitchStageChanged enriquecido com timers
    await hubContext.Clients.All.SendAsync("PitchStageChanged", new
    {
        projectId = state.ProjectId,
        previousStage = result.PreviousStage.ToString(),
        currentStage = result.CurrentStage.ToString(),
        stage = result.CurrentStage.ToString(),
        stageCode = (int)result.CurrentStage,
        stageStartedAt = result.StartedAt,
        durationSeconds = state.DurationSeconds,
        remainingSeconds = state.RemainingSeconds,
        isPaused = state.IsPaused,
        isExpired = state.IsExpired,
        isVotingAllowed = state.IsVotingAllowed,
        canChairPress = state.CanChairPress,
        chairPressDenialReason = state.ChairPressDenialReason,
        pitchSequence = state.PitchSequence,
        timestamp = DateTimeOffset.UtcNow
    });

    await BroadcastExperienceTriggerAsync(store, hubContext, result.CurrentStage.ToString(), state.ProjectId);
    // Notifica o arquivamento causado por Finished ou pelo retorno a Waiting.
    if (result.ArchivedRound != null)
    {
        await hubContext.Clients.All.SendAsync("RoundArchived", new
        {
            round = RoundDto.FromEntity(result.ArchivedRound),
            timestamp = DateTimeOffset.UtcNow
        });
    }

    return Results.Ok(new
    {
        success = true,
        previousStage = result.PreviousStage.ToString(),
        currentStage = result.CurrentStage.ToString(),
        stageCode = (int)result.CurrentStage,
        stageStartedAt = result.StartedAt,
        durationSeconds = state.DurationSeconds,
        remainingSeconds = state.RemainingSeconds,
        isPaused = state.IsPaused,
        isExpired = state.IsExpired,
        isVotingAllowed = state.IsVotingAllowed,
        canChairPress = state.CanChairPress,
        chairPressDenialReason = state.ChairPressDenialReason,
        pitchSequence = state.PitchSequence,
        allowedTransitions = state.AllowedTransitions,
        archivedRound = result.ArchivedRound != null ? RoundDto.FromEntity(result.ArchivedRound) : null
    });
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// POST /api/pitch/reset — Reseta cadeiras e retorna estágio para Waiting mantendo projeto
app.MapPost("/api/pitch/reset", async (IArenaProjectStore store, IHubContext<ArenaPocHub> hubContext) =>
{
    var resetResult = store.ResetPitch();
    if (!resetResult.Success)
    {
        return Results.Conflict(new { error = resetResult.ErrorMessage });
    }

    if (resetResult.ArchivedRound != null)
    {
        await hubContext.Clients.All.SendAsync("RoundArchived", new
        {
            round = RoundDto.FromEntity(resetResult.ArchivedRound),
            timestamp = DateTimeOffset.UtcNow
        });
    }
    await BroadcastExperienceTriggerAsync(store, hubContext, "PitchReset", resetResult.ProjectId);

    await hubContext.Clients.All.SendAsync("ChairsReset");
    await hubContext.Clients.All.SendAsync("PitchStageChanged", new
    {
        projectId = resetResult.ProjectId,
        previousStage = (string?)null,
        currentStage = resetResult.CurrentStage.ToString(),
        stage = resetResult.CurrentStage.ToString(),
        stageCode = (int)resetResult.CurrentStage,
        stageStartedAt = resetResult.StartedAt,
        durationSeconds = 0,
        remainingSeconds = 0.0,
        isPaused = false,
        isExpired = false,
        isVotingAllowed = false,
        source = "RESET",
        timestamp = DateTimeOffset.UtcNow
    });

    return Results.Ok(new
    {
        success = true,
        stage = resetResult.CurrentStage.ToString(),
        stageCode = (int)resetResult.CurrentStage,
        stageStartedAt = resetResult.StartedAt,
        durationSeconds = 0,
        remainingSeconds = 0.0,
        isPaused = false,
        isExpired = false,
        isVotingAllowed = false,
        projectId = resetResult.ProjectId,
        chairs = store.GetChairStates(),
        archivedRound = resetResult.ArchivedRound != null ? RoundDto.FromEntity(resetResult.ArchivedRound) : null
    });
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// POST /api/pitch/timer/pause — Pausa o cronômetro do estágio ativo
app.MapPost("/api/pitch/timer/pause", async (IArenaProjectStore store, IHubContext<ArenaPocHub> hubContext) =>
{
    var result = store.PausePitchTimer();
    if (!result.Success)
    {
        return Results.BadRequest(new { error = result.ErrorMessage });
    }

    var state = store.GetPitchState();
    await hubContext.Clients.All.SendAsync("PitchTimerUpdated", new
    {
        projectId = state.ProjectId,
        stage = state.StageName,
        stageCode = state.StageCode,
        isPaused = true,
        pausedAt = result.PausedAt,
        durationSeconds = state.DurationSeconds,
        remainingSeconds = state.RemainingSeconds,
        isExpired = state.IsExpired,
        isVotingAllowed = state.IsVotingAllowed,
        canChairPress = state.CanChairPress,
        chairPressDenialReason = state.ChairPressDenialReason,
        pitchSequence = state.PitchSequence,
        timestamp = DateTimeOffset.UtcNow
    });

    return Results.Ok(new
    {
        success = true,
        isPaused = true,
        pausedAt = result.PausedAt,
        durationSeconds = state.DurationSeconds,
        remainingSeconds = state.RemainingSeconds,
        isExpired = state.IsExpired,
        isVotingAllowed = state.IsVotingAllowed,
        pitchSequence = state.PitchSequence
    });
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// POST /api/pitch/timer/resume — Retoma a contagem do estágio ativo
app.MapPost("/api/pitch/timer/resume", async (IArenaProjectStore store, IHubContext<ArenaPocHub> hubContext) =>
{
    var result = store.ResumePitchTimer();
    if (!result.Success)
    {
        return Results.BadRequest(new { error = result.ErrorMessage });
    }

    var state = store.GetPitchState();
    await hubContext.Clients.All.SendAsync("PitchTimerUpdated", new
    {
        projectId = state.ProjectId,
        stage = state.StageName,
        stageCode = state.StageCode,
        isPaused = false,
        pausedAt = (DateTimeOffset?)null,
        durationSeconds = state.DurationSeconds,
        remainingSeconds = state.RemainingSeconds,
        isExpired = state.IsExpired,
        isVotingAllowed = state.IsVotingAllowed,
        canChairPress = state.CanChairPress,
        chairPressDenialReason = state.ChairPressDenialReason,
        pitchSequence = state.PitchSequence,
        timestamp = DateTimeOffset.UtcNow
    });

    return Results.Ok(new
    {
        success = true,
        isPaused = false,
        durationSeconds = state.DurationSeconds,
        remainingSeconds = state.RemainingSeconds,
        isExpired = state.IsExpired,
        isVotingAllowed = state.IsVotingAllowed,
        pitchSequence = state.PitchSequence
    });
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// POST /api/pitch/timer/adjust — Ajusta a duração alocada da rodada (+30s, +60s, +120s)
app.MapPost("/api/pitch/timer/adjust", async (AdjustPitchTimerDto dto, IArenaProjectStore store, IHubContext<ArenaPocHub> hubContext) =>
{
    if (dto.Seconds == 0)
    {
        return Results.BadRequest(new { error = "O valor de 'seconds' para ajuste deve ser diferente de zero." });
    }

    var result = store.AdjustPitchTimer(dto.Seconds);
    if (!result.Success)
    {
        return Results.BadRequest(new { error = result.ErrorMessage });
    }

    var state = store.GetPitchState();
    await hubContext.Clients.All.SendAsync("PitchTimerUpdated", new
    {
        projectId = state.ProjectId,
        stage = state.StageName,
        stageCode = state.StageCode,
        isPaused = state.IsPaused,
        addedSeconds = dto.Seconds,
        durationSeconds = state.DurationSeconds,
        remainingSeconds = state.RemainingSeconds,
        isExpired = state.IsExpired,
        isVotingAllowed = state.IsVotingAllowed,
        canChairPress = state.CanChairPress,
        chairPressDenialReason = state.ChairPressDenialReason,
        pitchSequence = state.PitchSequence,
        timestamp = DateTimeOffset.UtcNow
    });

    return Results.Ok(new
    {
        success = true,
        addedSeconds = dto.Seconds,
        durationSeconds = state.DurationSeconds,
        remainingSeconds = state.RemainingSeconds,
        isPaused = state.IsPaused,
        isExpired = state.IsExpired,
        isVotingAllowed = state.IsVotingAllowed,
        pitchSequence = state.PitchSequence
    });
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// =========================================================================
// 5. ROUND HISTORY & RESULT ENGINE (MILESTONE 3D)
// =========================================================================

// GET /api/rounds — Lista histórico de rodadas com filtro opcional por eventId
app.MapGet("/api/rounds", (IArenaProjectStore store, string? eventId) =>
{
    var rounds = store.GetRoundHistory(eventId);
    var dtos = rounds.Select(RoundDto.FromEntity).ToList();
    return Results.Ok(dtos);
});

// GET /api/rounds/last — Obtém a última rodada arquivada
app.MapGet("/api/rounds/last", (IArenaProjectStore store) =>
{
    var last = store.GetLastRound();
    if (last == null)
    {
        return Results.NotFound(new { error = "Nenhuma rodada arquivada até o momento." });
    }
    return Results.Ok(RoundDto.FromEntity(last));
});

// GET /api/rounds/{id} — Obtém detalhes de uma rodada específica por ID
app.MapGet("/api/rounds/{id}", (string id, IArenaProjectStore store) =>
{
    var round = store.GetRoundById(id);
    if (round == null)
    {
        return Results.NotFound(new { error = "Rodada não encontrada.", id });
    }
    return Results.Ok(RoundDto.FromEntity(round));
});

// POST /api/rounds/archive — Força o arquivamento manual da rodada ativa
app.MapPost("/api/rounds/archive", async (IArenaProjectStore store, IHubContext<ArenaPocHub> hubContext) =>
{
    var archived = store.ArchiveCurrentRound("ManualApi");
    if (archived == null)
    {
        return Results.Conflict(new { error = "Não há rodada elegível para arquivamento ou a rodada já foi arquivada." });
    }

    var dto = RoundDto.FromEntity(archived);
    await hubContext.Clients.All.SendAsync("RoundArchived", new
    {
        round = dto,
        timestamp = DateTimeOffset.UtcNow
    });
    await hubContext.Clients.All.SendAsync("ChairsReset");

    return Results.Ok(dto);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// =========================================================================
// 6. AUDIT TRAIL — QUERY LAYER & TIMELINE (MILESTONE 4C.4)
// =========================================================================

// GET /api/audit — Timeline geral com paginação e filtros (ADR-022)
app.MapGet("/api/audit", async (
    IAuditQueryService auditQuery,
    int? page, int? pageSize,
    string? eventType, string? aggregateType, string? actorType,
    DateTimeOffset? from, DateTimeOffset? to,
    bool? includeTechnical,
    CancellationToken ct) =>
{
    var filter = new AuditQueryFilter
    {
        Page = page ?? 1,
        PageSize = pageSize ?? AuditQueryFilter.DefaultPageSize,
        EventType = eventType,
        AggregateType = aggregateType,
        ActorType = actorType,
        From = from,
        To = to,
        IncludeTechnical = includeTechnical ?? false
    };

    var result = await auditQuery.QueryAsync(filter, ct);
    return Results.Ok(result);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// GET /api/audit/{id} — Consulta evento de auditoria por ID
app.MapGet("/api/audit/{id:long}", async (long id, IAuditQueryService auditQuery, CancellationToken ct) =>
{
    var dto = await auditQuery.GetByIdAsync(id, ct);
    return dto != null
        ? Results.Ok(dto)
        : Results.NotFound(new { error = "Evento de auditoria não encontrado.", id });
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// GET /api/audit/project/{projectId} — Histórico de auditoria por projeto
app.MapGet("/api/audit/project/{projectId}", async (
    string projectId,
    IAuditQueryService auditQuery,
    int? page, int? pageSize,
    string? eventType, string? aggregateType, string? actorType,
    DateTimeOffset? from, DateTimeOffset? to,
    bool? includeTechnical,
    CancellationToken ct) =>
{
    var filter = new AuditQueryFilter
    {
        Page = page ?? 1,
        PageSize = pageSize ?? AuditQueryFilter.DefaultPageSize,
        EventType = eventType,
        AggregateType = aggregateType,
        ActorType = actorType,
        From = from,
        To = to,
        IncludeTechnical = includeTechnical ?? false
    };

    var result = await auditQuery.GetByProjectIdAsync(projectId, filter, ct);
    return Results.Ok(result);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// GET /api/audit/event/{eventId} — Histórico de auditoria por evento (arena event)
app.MapGet("/api/audit/event/{eventId}", async (
    string eventId,
    IAuditQueryService auditQuery,
    int? page, int? pageSize,
    string? eventType, string? aggregateType, string? actorType,
    DateTimeOffset? from, DateTimeOffset? to,
    bool? includeTechnical,
    CancellationToken ct) =>
{
    var filter = new AuditQueryFilter
    {
        Page = page ?? 1,
        PageSize = pageSize ?? AuditQueryFilter.DefaultPageSize,
        EventType = eventType,
        AggregateType = aggregateType,
        ActorType = actorType,
        From = from,
        To = to,
        IncludeTechnical = includeTechnical ?? false
    };

    var result = await auditQuery.GetByArenaEventIdAsync(eventId, filter, ct);
    return Results.Ok(result);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// GET /api/audit/session — Timeline de sessão (checkpoints, session updates)
app.MapGet("/api/audit/session", async (
    IAuditQueryService auditQuery,
    int? page, int? pageSize,
    string? eventType,
    DateTimeOffset? from, DateTimeOffset? to,
    CancellationToken ct) =>
{
    var filter = new AuditQueryFilter
    {
        Page = page ?? 1,
        PageSize = pageSize ?? AuditQueryFilter.DefaultPageSize,
        EventType = eventType,
        From = from,
        To = to,
        IncludeTechnical = true  // Session endpoint sempre inclui eventos técnicos
    };

    var result = await auditQuery.GetSessionTimelineAsync(filter, ct);
    return Results.Ok(result);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyOperatorOrAdmin);

// =========================================================================
// 7. ENDPOINTS ADMINISTRATIVOS: BACKUP & DISASTER RECOVERY (MILESTONE 4D.1)
// =========================================================================

// POST /api/admin/backup — Solicitação assíncrona de backup manual
app.MapPost("/api/admin/backup", async (
    IBackupOrchestrator orchestrator,
    IAuditEventPublisher auditPublisher,
    HttpContext http,
    CancellationToken ct) =>
{
    var backupId = Guid.NewGuid().ToString("N")[..8];
    var clientIp = http.Connection.RemoteIpAddress?.ToString() ?? "local";
    var requestedAt = DateTimeOffset.UtcNow;

    var request = new BackupRequest(
        BackupId: backupId,
        TriggerType: "Manual",
        RequestedAt: requestedAt,
        ActorId: "operator-admin",
        ActorName: "Operator",
        SourceIp: clientIp
    );

    auditPublisher.Publish(new AuditEventRecord(
        EventType: "BackupTriggered",
        AggregateType: "System",
        AggregateId: backupId,
        ActorType: ActorType.Operator,
        ActorName: "Operator",
        SourceIp: clientIp,
        Payload: new { backupId, trigger = "Manual", requestedAt }
    ));

    await orchestrator.EnqueueBackupAsync(request, ct);

    return Results.Accepted("/api/admin/backups", new
    {
        jobId = backupId,
        status = "queued",
        trigger = "Manual",
        requestedAt = requestedAt,
        message = "Backup manual enfileirado com sucesso. Execução assíncrona iniciada."
    });
}).RequireAuthorization(EndpointSecurityExtensions.PolicyAdminOnly);

// GET /api/admin/backups — Listagem dos backups disponíveis via Filesystem
app.MapGet("/api/admin/backups", (IBackupOrchestrator orchestrator) =>
{
    var backups = orchestrator.GetAvailableBackups();
    return Results.Ok(backups);
}).RequireAuthorization(EndpointSecurityExtensions.PolicyAdminOnly);

// =========================================================================
// 8. MAPEAMENTO DO HUB SIGNALR
// =========================================================================
app.MapHub<ArenaPocHub>("/hubs/arena-poc");
app.MapHub<ArenaPocHub>("/arenaHub"); // Rota retrocompatível

// Exibição dos IPs locais no console para facilitar configuração do ESP32
Console.WriteLine("=============================================================");
Console.WriteLine("        ARENA VOICE POC — MINIMAL EVENT BRIDGE              ");
Console.WriteLine("=============================================================");
Console.WriteLine($" Escutando em: http://{hostEnv}:{port}");
Console.WriteLine(" Endpoints disponíveis:");
Console.WriteLine($"   POST http://<IP_DO_PC>:{port}/api/chair-press  (Recebe ESP32)");
Console.WriteLine($"   POST http://<IP_DO_PC>:{port}/api/support      (Retrocompatível)");
Console.WriteLine($"   POST http://localhost:{port}/api/reset        (Reset cadeiras)");
Console.WriteLine($"   GET  http://localhost:{port}/api/state        (Estado atual)");
Console.WriteLine($"   GET  http://localhost:{port}/api/status       (Health check)");
Console.WriteLine(" Hubs SignalR:");
Console.WriteLine($"   WS   http://localhost:{port}/hubs/arena-poc   (Voice Studio)");
Console.WriteLine($"   WS   http://localhost:{port}/arenaHub         (Retrocompatível)");
Console.WriteLine(" Audit Trail (4C.4):");
Console.WriteLine($"   GET  http://localhost:{port}/api/audit               (Timeline)");
Console.WriteLine($"   GET  http://localhost:{port}/api/audit/{{id}}          (Por ID)");
Console.WriteLine($"   GET  http://localhost:{port}/api/audit/project/{{id}}  (Por Projeto)");
Console.WriteLine($"   GET  http://localhost:{port}/api/audit/event/{{id}}    (Por Evento)");
Console.WriteLine($"   GET  http://localhost:{port}/api/audit/session        (Sessão)");
Console.WriteLine(" Backup & Disaster Recovery (4D.1):");
Console.WriteLine($"   POST http://localhost:{port}/api/admin/backup        (Disparar backup manual)");
Console.WriteLine($"   GET  http://localhost:{port}/api/admin/backups       (Listar backups disponíveis)");
Console.WriteLine("-------------------------------------------------------------");
Console.WriteLine(" Endereços IP locais desta máquina detectados:");
try
{
    var host = Dns.GetHostEntry(Dns.GetHostName());
    foreach (var ip in host.AddressList.Where(a => a.AddressFamily == AddressFamily.InterNetwork))
    {
        Console.WriteLine($"   -> IPv4: {ip}  (Use este IP no sketch do ESP32 se estiver no mesmo Wi-Fi)");
        if (showMode == "local")
        {
            Console.WriteLine($"[LOCAL SHOW MODE] Arena Voice acessível em: http://{ip}:{port}");
        }
    }
}
catch { }
Console.WriteLine("=============================================================\n");

app.Run();

// Modelo do payload aceito
public record ChairPressRequest(int? ChairId, int? SeatNumber, string? Source = null, string? Mac = null)
{
    public int GetEffectiveChairId() => ChairId ?? SeatNumber ?? 0;
}
