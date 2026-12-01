namespace ArenaVoicePocBackend.Domain.DTOs;

public sealed record SecurityStatusItemDto(
    string Status,
    string Source,
    bool IsValid,
    string Detail
);

public sealed record SecurityUsersSummaryDto(
    int Total,
    int Active,
    int Inactive,
    int Admins,
    int ActiveAdmins,
    int Operators,
    int Viewers
);

public sealed record SecurityDevicesSummaryDto(
    int Total,
    int Ready,
    int Pending,
    int Offline,
    int Revoked,
    int StaleNoHeartbeat,
    int UnprovisionedChairs
);

public sealed record SecurityKeyMetadataDto(
    string Id,
    string Label,
    string KeyHint,
    bool IsActive,
    bool IsGracePrevious,
    bool IsRevoked,
    DateTimeOffset CreatedAt,
    DateTimeOffset? RotatedAt,
    DateTimeOffset? RevokedAt,
    string CreatedBy
);

public sealed record SecurityAlertDto(
    string Severity, // "critical" | "warning" | "info"
    string Code,
    string Title,
    string Message,
    string? ActionHint = null
);

public sealed record SecurityOverviewDto(
    bool BackendOperational,
    string Environment,
    string ShowMode,
    string StorageEngine,
    bool PostgresConnected,
    string DatabaseSource,
    bool SecurityValid,
    SecurityStatusItemDto Jwt,
    SecurityStatusItemDto DeviceApiKey,
    bool RequireDeviceKey,
    bool EnvDeviceKeyRevoked,
    bool HasGracePreviousKey,
    string? ActiveKeyHint,
    SecurityUsersSummaryDto Users,
    SecurityDevicesSummaryDto Devices,
    IReadOnlyList<SecurityKeyMetadataDto> KeyHistory,
    IReadOnlyList<SecurityAlertDto> Alerts,
    DateTimeOffset CheckedAt
);

public sealed record RotateDeviceKeyRequestDto(
    bool KeepPreviousInGrace = true,
    string? Label = null
);

public sealed record RotateDeviceKeyResponseDto(
    bool Success,
    string GeneratedKey,
    string KeyHint,
    bool GraceModeActive,
    string Message,
    string EnvUpdateInstruction,
    string FirmwareDefineLine
);

public sealed record RevokePreviousKeysResponseDto(
    bool Success,
    int RevokedCount,
    bool EnvKeyMatchesRevoked,
    string Message
);

public sealed record AdminRegisterDeviceDto(
    int ChairId,
    string MacAddress,
    string? DeviceTag = null,
    string? Notes = null
);

public sealed record AdminUpdateDeviceDto(
    int? ChairId = null,
    string? DeviceTag = null,
    string? Notes = null
);
