using ArenaVoicePocBackend.Domain.DTOs;
using ArenaVoicePocBackend.Domain.Entities;

namespace ArenaVoicePocBackend.Services;

public interface IDeviceRegistryService
{
    Task<DeviceRegistration> InitializeDeviceAsync(DeviceInitializeDto dto, string ipAddress, CancellationToken ct = default);
    Task<DeviceRegistration?> HeartbeatAsync(DeviceHeartbeatDto dto, CancellationToken ct = default);
    Task<IReadOnlyList<DeviceRegistration>> GetAllDevicesAsync(CancellationToken ct = default);
    Task<IReadOnlyList<DeviceRegistration>> MarkOfflineIfStaleAsync(TimeSpan threshold, CancellationToken ct = default);
}
