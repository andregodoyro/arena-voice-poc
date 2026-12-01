namespace ArenaVoicePocBackend.Domain.Entities;

/// <summary>
/// Registro de dispositivo ESP32 no Device Registry (Local Show Mode — ADR-029 / P2 Security Center).
/// </summary>
public class DeviceRegistration
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public int ChairId { get; set; }
    public string MacAddress { get; set; } = string.Empty;
    public string DeviceTag { get; set; } = string.Empty;
    public string FirmwareVersion { get; set; } = string.Empty;
    public string HardwareRevision { get; set; } = string.Empty;
    public string Status { get; set; } = "PENDING"; // PENDING, READY, OFFLINE, REVOKED
    public string AuthStatus { get; set; } = "PENDING"; // PENDING, AUTHORIZED, REVOKED, AUTH_FAILED
    public bool IsRevoked { get; set; } = false;
    public string? Notes { get; set; }
    public int? RssiDbm { get; set; }
    public long? UptimeMs { get; set; }
    public DateTimeOffset RegisteredAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset LastSeenAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? LastHandshakeAt { get; set; }
    public DateTimeOffset? LastHeartbeatAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
    public string IpAddress { get; set; } = string.Empty;
}
