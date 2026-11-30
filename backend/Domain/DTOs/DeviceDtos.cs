namespace ArenaVoicePocBackend.Domain.DTOs;

public record DeviceInitializeDto(
    int ChairId,
    string MacAddress,
    string DeviceTag,
    string FirmwareVersion,
    string HardwareRevision,
    int? RssiDbm,
    long? UptimeMs
);

public record DeviceHeartbeatDto(
    string MacAddress,
    int? RssiDbm,
    long? UptimeMs
);
