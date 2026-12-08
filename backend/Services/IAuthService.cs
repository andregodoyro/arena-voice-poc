using ArenaVoicePocBackend.Domain.DTOs;
using ArenaVoicePocBackend.Domain.Enums;

namespace ArenaVoicePocBackend.Services;

public sealed record AuthOperationResult(
    bool Success,
    AuthResponseDto? Data = null,
    bool IsRateLimited = false,
    bool IsUnauthorized = false,
    string? ErrorMessage = null
);

public sealed record DeviceKeyRuntimeSnapshot(
    bool HasEnvKey,
    string EnvSource,
    string? EnvKeyHash,
    bool EnvKeyRevoked,
    bool HasDbActiveKey,
    bool HasDbGraceKey,
    string? ActiveKeyHint,
    bool HasAnyDbKey = false
);

public interface IAuthService
{
    Task EnsureSeedUsersAsync(CancellationToken cancellationToken = default);
    Task<AuthOperationResult> AuthenticateAsync(string email, string password, string? sourceIp, CancellationToken cancellationToken = default);
    Task<AuthOperationResult> RefreshAsync(string refreshToken, string? sourceIp, CancellationToken cancellationToken = default);
    Task LogoutAsync(string userId, string? sourceIp, CancellationToken cancellationToken = default);
    Task<UserProfileDto?> GetProfileAsync(string userId, CancellationToken cancellationToken = default);
    bool ValidateDeviceKey(string? providedKey);
    bool IsDeviceKeyRequired();
    Task RefreshDeviceKeyCacheAsync(CancellationToken cancellationToken = default);
    DeviceKeyRuntimeSnapshot GetDeviceKeyRuntimeSnapshot();
    Task<(bool Success, string Message)> BootstrapAdminAsync(string email, string password, string? name = null, CancellationToken cancellationToken = default);
    Task<(bool Success, string Message)> CreateOrResetLocalUserCliAsync(string email, string password, UserRole role, string? name = null, CancellationToken cancellationToken = default);
    void RecordUnauthorizedAttempt(string path, string method, string? sourceIp, string? actorId = null, string? reason = null);
}
