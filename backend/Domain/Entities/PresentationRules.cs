namespace ArenaVoicePocBackend.Domain.Entities;

public record PresentationRules
{
    public bool EnableQa { get; init; }
    public bool EnableVotingStage { get; init; }
    public bool EnableVotingOpen { get; init; }
    public bool EnableVotingClosed { get; init; }
    public bool AllowChairPressDuringPitch { get; init; } = true;
    public bool AllowChairPressDuringQa { get; init; }
    public bool AllowChairPressDuringVotingOpen { get; init; }
    public bool AllowChairPressDuringVotingClosed { get; init; }
    public bool AllowChairPressWhilePaused { get; init; }
    public bool AllowChairPressAfterTimerExpired { get; init; }

    public bool HasValidStageAvailability() =>
        !EnableVotingClosed || EnableVotingOpen;

    public static PresentationRules FromLegacyLockout(bool lockoutEnabled) =>
        new()
        {
            EnableQa = true,
            EnableVotingStage = true,
            EnableVotingOpen = true,
            EnableVotingClosed = true,
            AllowChairPressDuringPitch = !lockoutEnabled,
            AllowChairPressDuringQa = !lockoutEnabled,
            AllowChairPressDuringVotingOpen = true,
            AllowChairPressDuringVotingClosed = !lockoutEnabled,
            AllowChairPressWhilePaused = !lockoutEnabled
        };
}
