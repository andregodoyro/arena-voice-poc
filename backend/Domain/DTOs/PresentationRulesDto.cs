namespace ArenaVoicePocBackend.Domain.DTOs;

public record PresentationRulesDto
{
    public bool? EnableQa { get; init; }
    public bool? EnableVotingStage { get; init; }
    public bool? AllowChairPressDuringPitch { get; init; }
    public bool? AllowChairPressDuringQa { get; init; }
    public bool? AllowChairPressDuringVotingOpen { get; init; }
    public bool? AllowChairPressDuringVotingClosed { get; init; }
    public bool? AllowChairPressWhilePaused { get; init; }
}
