using ArenaVoicePocBackend.Domain.Enums;

namespace ArenaVoicePocBackend.Domain.DTOs;

public record UpdateEventBrandingDto
{
    public string? PrimaryColor { get; init; }
    public string? SecondaryColor { get; init; }
    public string? LogoUrl { get; init; }
    public string? Tagline { get; init; }
    public string? CoverImageUrl { get; init; }
    public string? VideoUrl { get; init; }
    public string? MediaMode { get; init; }
}

public record UpdateEventDto
{
    public DateTimeOffset? ExpectedUpdatedAt { get; init; }
    public string? Title { get; init; }
    public string? Description { get; init; }
    public DateTimeOffset? ScheduledDate { get; init; }
    public EventStatus? Status { get; init; }
    public UpdateEventBrandingDto? Branding { get; init; }
    public TimerConfigDto? Timers { get; init; }
    public PresentationRulesDto? PresentationRules { get; init; }
}
