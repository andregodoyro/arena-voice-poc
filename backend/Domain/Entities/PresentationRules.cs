namespace ArenaVoicePocBackend.Domain.Entities;

public record PresentationRules
{
    public bool EnableQa { get; init; } = true;
    public bool EnableVotingStage { get; init; } = true;
    public bool AllowChairPressDuringPitch { get; init; } = true;
    public bool AllowChairPressDuringQa { get; init; }
    public bool AllowChairPressDuringVotingOpen { get; init; }
    public bool AllowChairPressDuringVotingClosed { get; init; }
    public bool AllowChairPressWhilePaused { get; init; }

    public static PresentationRules FromLegacyLockout(bool lockoutEnabled) =>
        new()
        {
            EnableQa = true,
            EnableVotingStage = true,
            AllowChairPressDuringPitch = !lockoutEnabled,
            AllowChairPressDuringQa = !lockoutEnabled,
            AllowChairPressDuringVotingOpen = true,
            AllowChairPressDuringVotingClosed = !lockoutEnabled,
            AllowChairPressWhilePaused = !lockoutEnabled
        };
}
