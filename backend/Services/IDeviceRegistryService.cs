using ArenaVoicePocBackend.Domain.DTOs;
using ArenaVoicePocBackend.Domain.Entities;

namespace ArenaVoicePocBackend.Services;

public interface IDeviceRegistryService
{
    Task<DeviceRegistration> InitializeDeviceAsync(DeviceInitializeDto dto, string ipAddress, CancellationToken ct = default);
    Task<DeviceRegistration?> HeartbeatAsync(DeviceHeartbeatDto dto, CancellationToken ct = default);
    Task<IReadOnlyList<DeviceRegistration>> GetAllDevicesAsync(CancellationToken ct = default);
    Task<IReadOnlyList<DeviceRegistration>> MarkOfflineIfStaleAsync(TimeSpan threshold, CancellationToken ct = default);
    Task<bool> IsMacRevokedAsync(string? macAddress, CancellationToken ct = default);
    Task<DeviceRegistration> RegisterOrProvisionDeviceAsync(AdminRegisterDeviceDto dto, string actorId, string actorName, CancellationToken ct = default);
    Task<DeviceRegistration?> UpdateDeviceAsync(string id, AdminUpdateDeviceDto dto, string actorId, string actorName, CancellationToken ct = default);
    Task<DeviceRegistration?> RevokeDeviceAsync(string id, string actorId, string actorName, CancellationToken ct = default);
    Task<DeviceRegistration?> RestoreDeviceAsync(string id, string actorId, string actorName, CancellationToken ct = default);
}
