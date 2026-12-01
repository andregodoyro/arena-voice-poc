using ArenaVoicePocBackend.Domain;
using ArenaVoicePocBackend.Domain.DTOs;
using ArenaVoicePocBackend.Domain.Entities;
using ArenaVoicePocBackend.Domain.Enums;
using ArenaVoicePocBackend.Persistence;
using Microsoft.EntityFrameworkCore;

namespace ArenaVoicePocBackend.Services;

public class DeviceRegistryService : IDeviceRegistryService
{
    private readonly ArenaDbContext _db;
    private readonly IAuditEventPublisher _audit;
    private readonly ILogger<DeviceRegistryService> _logger;

    public DeviceRegistryService(
        ArenaDbContext db,
        IAuditEventPublisher audit,
        ILogger<DeviceRegistryService> logger)
    {
        _db = db;
        _audit = audit;
        _logger = logger;
    }

    public async Task<DeviceRegistration> InitializeDeviceAsync(DeviceInitializeDto dto, string ipAddress, CancellationToken ct = default)
    {
        if (dto.ChairId < 1 || dto.ChairId > 5)
            throw new ArgumentException($"ChairId inválido: {dto.ChairId}. Deve ser entre 1 e 5.");

        if (string.IsNullOrWhiteSpace(dto.MacAddress))
            throw new ArgumentException("MacAddress é obrigatório.");

        var normalizedMac = dto.MacAddress.Trim().ToUpperInvariant();
        var now = DateTimeOffset.UtcNow;
        var existing = await _db.DeviceRegistrations
            .FirstOrDefaultAsync(d => d.MacAddress == normalizedMac, ct);

        if (existing is not null && existing.IsRevoked)
        {
            existing.Status = "REVOKED";
            existing.AuthStatus = "REVOKED";
            existing.LastSeenAt = now;
            existing.UpdatedAt = now;
            existing.IpAddress = ipAddress;
            await _db.SaveChangesAsync(ct);

            _audit.TryPublish(new AuditEventRecord(
                EventType: "DEVICE_AUTH_REJECTED",
                AggregateType: "Device",
                AggregateId: existing.Id,
                ActorType: ActorType.ESP32,
                ActorName: existing.DeviceTag,
                Success: false,
                ErrorMessage: "Dispositivo com credencial revogada tentou handshake.",
                SourceIp: ipAddress,
                Payload: new { macAddress = normalizedMac, chairId = existing.ChairId }
            ));

            throw new UnauthorizedAccessException("Dispositivo revogado pelo administrador.");
        }

        if (existing is not null)
        {
            existing.ChairId = dto.ChairId;
            existing.DeviceTag = string.IsNullOrWhiteSpace(dto.DeviceTag) ? $"CHAIR-{dto.ChairId:D2}" : dto.DeviceTag.Trim();
            existing.FirmwareVersion = dto.FirmwareVersion ?? string.Empty;
            existing.HardwareRevision = dto.HardwareRevision ?? string.Empty;
            existing.Status = "READY";
            existing.AuthStatus = "AUTHORIZED";
            existing.RssiDbm = dto.RssiDbm;
            existing.UptimeMs = dto.UptimeMs;
            existing.LastSeenAt = now;
            existing.LastHandshakeAt = now;
            existing.UpdatedAt = now;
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
                AuthStatus = "AUTHORIZED",
                IsRevoked = false,
                RssiDbm = dto.RssiDbm,
                UptimeMs = dto.UptimeMs,
                RegisteredAt = now,
                LastSeenAt = now,
                LastHandshakeAt = now,
                UpdatedAt = now,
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

        var now = DateTimeOffset.UtcNow;
        if (device.IsRevoked)
        {
            device.Status = "REVOKED";
            device.AuthStatus = "REVOKED";
            device.LastSeenAt = now;
            device.UpdatedAt = now;
            await _db.SaveChangesAsync(ct);
            throw new UnauthorizedAccessException("Dispositivo revogado pelo administrador.");
        }

        device.LastSeenAt = now;
        device.LastHeartbeatAt = now;
        device.UpdatedAt = now;
        device.RssiDbm = dto.RssiDbm ?? device.RssiDbm;
        device.UptimeMs = dto.UptimeMs ?? device.UptimeMs;
        device.AuthStatus = "AUTHORIZED";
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
            .Where(d => !d.IsRevoked && d.Status == "READY" && d.LastSeenAt < cutoff)
            .ToListAsync(ct);

        foreach (var d in stale)
        {
            d.Status = "OFFLINE";
            d.UpdatedAt = DateTimeOffset.UtcNow;
            _logger.LogWarning("[DeviceRegistry] Dispositivo {Tag} (Cadeira #{Chair}) marcado OFFLINE (último heartbeat: {Last})",
                d.DeviceTag, d.ChairId, d.LastSeenAt);
        }

        if (stale.Count > 0)
            await _db.SaveChangesAsync(ct);

        return stale;
    }

    public async Task<bool> IsMacRevokedAsync(string? macAddress, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(macAddress)) return false;
        var normalized = macAddress.Trim().ToUpperInvariant();
        return await _db.DeviceRegistrations
            .AsNoTracking()
            .AnyAsync(d => d.MacAddress == normalized && d.IsRevoked, ct);
    }

    public async Task<DeviceRegistration> RegisterOrProvisionDeviceAsync(
        AdminRegisterDeviceDto dto, string actorId, string actorName, CancellationToken ct = default)
    {
        if (dto.ChairId < 1 || dto.ChairId > 5)
            throw new ArgumentException($"ChairId inválido: {dto.ChairId}. Deve ser entre 1 e 5.");

        if (string.IsNullOrWhiteSpace(dto.MacAddress))
            throw new ArgumentException("MacAddress é obrigatório.");

        var normalizedMac = dto.MacAddress.Trim().ToUpperInvariant();
        if (normalizedMac.Length > 17)
            throw new ArgumentException("MacAddress deve ter no máximo 17 caracteres (ex: AA:BB:CC:DD:EE:FF).");

        var now = DateTimeOffset.UtcNow;
        var existing = await _db.DeviceRegistrations.FirstOrDefaultAsync(d => d.MacAddress == normalizedMac, ct);

        if (existing is null)
        {
            existing = new DeviceRegistration
            {
                ChairId = dto.ChairId,
                MacAddress = normalizedMac,
                DeviceTag = string.IsNullOrWhiteSpace(dto.DeviceTag) ? $"CHAIR-{dto.ChairId:D2}" : dto.DeviceTag.Trim(),
                HardwareRevision = "DEV_KIT_V4_ARCADE",
                Status = "PENDING",
                AuthStatus = "PENDING",
                IsRevoked = false,
                Notes = dto.Notes?.Trim(),
                RegisteredAt = now,
                LastSeenAt = now,
                UpdatedAt = now
            };
            _db.DeviceRegistrations.Add(existing);
        }
        else
        {
            existing.ChairId = dto.ChairId;
            if (!string.IsNullOrWhiteSpace(dto.DeviceTag)) existing.DeviceTag = dto.DeviceTag.Trim();
            if (dto.Notes != null) existing.Notes = dto.Notes.Trim();
            if (existing.IsRevoked)
            {
                existing.IsRevoked = false;
                existing.Status = "PENDING";
                existing.AuthStatus = "PENDING";
            }
            existing.UpdatedAt = now;
        }

        await _db.SaveChangesAsync(ct);

        _audit.TryPublish(new AuditEventRecord(
            EventType: "DEVICE_PROVISIONED",
            AggregateType: "Device",
            AggregateId: existing.Id,
            ActorType: ActorType.Operator,
            ActorId: actorId,
            ActorName: actorName,
            Success: true,
            Payload: new { existing.ChairId, existing.MacAddress, existing.DeviceTag }
        ));

        return existing;
    }

    public async Task<DeviceRegistration?> UpdateDeviceAsync(
        string id, AdminUpdateDeviceDto dto, string actorId, string actorName, CancellationToken ct = default)
    {
        var device = await _db.DeviceRegistrations.FirstOrDefaultAsync(d => d.Id == id, ct);
        if (device is null) return null;

        if (dto.ChairId.HasValue)
        {
            if (dto.ChairId.Value < 1 || dto.ChairId.Value > 5)
                throw new ArgumentException($"ChairId inválido: {dto.ChairId.Value}. Deve ser entre 1 e 5.");
            device.ChairId = dto.ChairId.Value;
        }

        if (!string.IsNullOrWhiteSpace(dto.DeviceTag))
            device.DeviceTag = dto.DeviceTag.Trim();

        if (dto.Notes != null)
            device.Notes = dto.Notes.Trim();

        device.UpdatedAt = DateTimeOffset.UtcNow;
        await _db.SaveChangesAsync(ct);

        _audit.TryPublish(new AuditEventRecord(
            EventType: "DEVICE_UPDATED",
            AggregateType: "Device",
            AggregateId: device.Id,
            ActorType: ActorType.Operator,
            ActorId: actorId,
            ActorName: actorName,
            Success: true,
            Payload: new { device.ChairId, device.MacAddress, device.DeviceTag }
        ));

        return device;
    }

    public async Task<DeviceRegistration?> RevokeDeviceAsync(string id, string actorId, string actorName, CancellationToken ct = default)
    {
        var device = await _db.DeviceRegistrations.FirstOrDefaultAsync(d => d.Id == id, ct);
        if (device is null) return null;

        device.IsRevoked = true;
        device.Status = "REVOKED";
        device.AuthStatus = "REVOKED";
        device.UpdatedAt = DateTimeOffset.UtcNow;
        await _db.SaveChangesAsync(ct);

        _audit.TryPublish(new AuditEventRecord(
            EventType: "DEVICE_REVOKED",
            AggregateType: "Device",
            AggregateId: device.Id,
            ActorType: ActorType.Operator,
            ActorId: actorId,
            ActorName: actorName,
            Success: true,
            Payload: new { device.ChairId, device.MacAddress, device.DeviceTag }
        ));

        return device;
    }

    public async Task<DeviceRegistration?> RestoreDeviceAsync(string id, string actorId, string actorName, CancellationToken ct = default)
    {
        var device = await _db.DeviceRegistrations.FirstOrDefaultAsync(d => d.Id == id, ct);
        if (device is null) return null;

        device.IsRevoked = false;
        device.Status = "PENDING";
        device.AuthStatus = "PENDING";
        device.UpdatedAt = DateTimeOffset.UtcNow;
        await _db.SaveChangesAsync(ct);

        _audit.TryPublish(new AuditEventRecord(
            EventType: "DEVICE_RESTORED",
            AggregateType: "Device",
            AggregateId: device.Id,
            ActorType: ActorType.Operator,
            ActorId: actorId,
            ActorName: actorName,
            Success: true,
            Payload: new { device.ChairId, device.MacAddress, device.DeviceTag }
        ));

        return device;
    }
}
