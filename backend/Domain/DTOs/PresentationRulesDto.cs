using ArenaVoicePocBackend.Domain.Entities;

namespace ArenaVoicePocBackend.Domain.DTOs;

public record PresentationRulesDto
{
    public bool? EnableQa { get; init; }
    public bool? EnableVotingStage { get; init; }
    public bool? EnableVotingOpen { get; init; }
    public bool? EnableVotingClosed { get; init; }
    public bool? AllowChairPressDuringPitch { get; init; }
    public bool? AllowChairPressDuringQa { get; init; }
    public bool? AllowChairPressDuringVotingOpen { get; init; }
    public bool? AllowChairPressDuringVotingClosed { get; init; }
    public bool? AllowChairPressWhilePaused { get; init; }
    public bool? AllowChairPressAfterTimerExpired { get; init; }

    public PresentationRules ApplyTo(PresentationRules current)
    {
        var enableVotingOpen = EnableVotingOpen ?? EnableVotingStage ?? current.EnableVotingOpen;
        var enableVotingClosed = EnableVotingClosed ?? EnableVotingStage ?? current.EnableVotingClosed;

        return new PresentationRules
        {
            EnableQa = EnableQa ?? current.EnableQa,
            EnableVotingStage = enableVotingOpen && enableVotingClosed,
            EnableVotingOpen = enableVotingOpen,
            EnableVotingClosed = enableVotingClosed,
            AllowChairPressDuringPitch = AllowChairPressDuringPitch ?? current.AllowChairPressDuringPitch,
            AllowChairPressDuringQa = AllowChairPressDuringQa ?? current.AllowChairPressDuringQa,
            AllowChairPressDuringVotingOpen = AllowChairPressDuringVotingOpen ?? current.AllowChairPressDuringVotingOpen,
            AllowChairPressDuringVotingClosed = AllowChairPressDuringVotingClosed ?? current.AllowChairPressDuringVotingClosed,
            AllowChairPressWhilePaused = AllowChairPressWhilePaused ?? current.AllowChairPressWhilePaused,
            AllowChairPressAfterTimerExpired = AllowChairPressAfterTimerExpired ?? current.AllowChairPressAfterTimerExpired
        };
    }
}
