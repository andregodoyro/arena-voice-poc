namespace ArenaVoicePocBackend.Domain.DTOs;

public sealed record MediaCommandDto(
    string Action,
    double? Time = null,
    double? Volume = null,
    long Seq = 0,
    string? Source = null,
    DateTimeOffset? Timestamp = null
);

public sealed record MediaStatusDto(
    bool IsPlaying,
    double CurrentTime,
    double Duration,
    double Volume,
    bool IsMuted,
    bool IsEnded,
    string MediaType,
    bool IsAudioBlocked,
    string? Origin = null,
    string? PlayerId = null,
    long Seq = 0,
    DateTimeOffset? Timestamp = null
);
