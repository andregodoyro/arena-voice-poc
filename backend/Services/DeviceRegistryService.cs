using ArenaVoicePocBackend.Domain.DTOs;
using ArenaVoicePocBackend.Domain.Entities;
using ArenaVoicePocBackend.Persistence;
using Microsoft.EntityFrameworkCore;

namespace ArenaVoicePocBackend.Services;

public class DeviceRegistryService : IDeviceRegistryService
{
    private readonly ArenaDbContext _db;
    private readonly ILogger<DeviceRegistryService> _logger;

    public DeviceRegistryService(ArenaDbContext db, ILogger<DeviceRegistryService> logger)
    {
        _db = db;
        _logger = logger;
    }

    public async Task<DeviceRegistration> InitializeDeviceAsync(DeviceInitializeDto dto, string ipAddress, CancellationToken ct = default)
    {
        if (dto.ChairId < 1 || dto.ChairId > 5)
            throw new ArgumentException($"ChairId inválido: {dto.ChairId}. Deve ser entre 1 e 5.");

        if (string.IsNullOrWhiteSpace(dto.MacAddress))
            throw new ArgumentException("MacAddress é obrigatório.");

        var normalizedMac = dto.MacAddress.Trim().ToUpperInvariant();
        var existing = await _db.DeviceRegistrations
            .FirstOrDefaultAsync(d => d.MacAddress == normalizedMac, ct);

        if (existing is not null)
        {
            existing.ChairId = dto.ChairId;
            existing.DeviceTag = string.IsNullOrWhiteSpace(dto.DeviceTag) ? $"CHAIR-{dto.ChairId:D2}" : dto.DeviceTag.Trim();
            existing.FirmwareVersion = dto.FirmwareVersion ?? string.Empty;
            existing.HardwareRevision = dto.HardwareRevision ?? string.Empty;
            existing.Status = "READY";
            existing.RssiDbm = dto.RssiDbm;
            existing.UptimeMs = dto.UptimeMs;
            existing.LastSeenAt = DateTimeOffset.UtcNow;
            existing.IpAddress = ipAddress;
        }
        else
        {
            existing = new DeviceRegistration
            {
                ChairId = dto.ChairId,
                MacAddress = normalizedMac,
                DeviceTag = string.IsNullOrWhiteSpace(dto.DeviceTag) ? $"CHAIR-{dto.ChairId:D2}" : dto.DeviceTag.Trim(),
                FirmwareVersion = dto.FirmwareVersion ?? string.Empty,
                HardwareRevision = dto.HardwareRevision ?? string.Empty,
                Status = "READY",
                RssiDbm = dto.RssiDbm,
                UptimeMs = dto.UptimeMs,
                RegisteredAt = DateTimeOffset.UtcNow,
                LastSeenAt = DateTimeOffset.UtcNow,
                IpAddress = ipAddress
            };
            _db.DeviceRegistrations.Add(existing);
        }

        await _db.SaveChangesAsync(ct);
        _logger.LogInformation("[DeviceRegistry] Dispositivo {Tag} (Cadeira #{Chair}, MAC {Mac}) registrado/atualizado. IP: {IP}",
            existing.DeviceTag, existing.ChairId, existing.MacAddress, ipAddress);
        return existing;
    }

    public async Task<DeviceRegistration?> HeartbeatAsync(DeviceHeartbeatDto dto, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(dto.MacAddress)) return null;

        var normalizedMac = dto.MacAddress.Trim().ToUpperInvariant();
        var device = await _db.DeviceRegistrations
            .FirstOrDefaultAsync(d => d.MacAddress == normalizedMac, ct);

        if (device is null) return null;

        device.LastSeenAt = DateTimeOffset.UtcNow;
        device.LastHeartbeatAt = DateTimeOffset.UtcNow;
        device.RssiDbm = dto.RssiDbm ?? device.RssiDbm;
        device.UptimeMs = dto.UptimeMs ?? device.UptimeMs;
        if (device.Status != "READY") device.Status = "READY";

        await _db.SaveChangesAsync(ct);
        return device;
    }

    public async Task<IReadOnlyList<DeviceRegistration>> GetAllDevicesAsync(CancellationToken ct = default)
    {
        return await _db.DeviceRegistrations
            .OrderBy(d => d.ChairId)
            .ThenBy(d => d.MacAddress)
            .ToListAsync(ct);
    }

    public async Task<IReadOnlyList<DeviceRegistration>> MarkOfflineIfStaleAsync(TimeSpan threshold, CancellationToken ct = default)
    {
        var cutoff = DateTimeOffset.UtcNow - threshold;
        var stale = await _db.DeviceRegistrations
            .Where(d => d.Status == "READY" && d.LastSeenAt < cutoff)
            .ToListAsync(ct);

        foreach (var d in stale)
        {
            d.Status = "OFFLINE";
            _logger.LogWarning("[DeviceRegistry] Dispositivo {Tag} (Cadeira #{Chair}) marcado OFFLINE (último heartbeat: {Last})",
                d.DeviceTag, d.ChairId, d.LastSeenAt);
        }

        if (stale.Count > 0)
            await _db.SaveChangesAsync(ct);

        return stale;
    }
}
