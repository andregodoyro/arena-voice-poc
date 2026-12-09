using ArenaVoicePocBackend.Domain.Entities;
using ArenaVoicePocBackend.Domain.Enums;

namespace ArenaVoicePocBackend.Services;

public static class PresentationPolicy
{
    public static bool IsPresentationInProgress(PitchStage stage) =>
        stage is PitchStage.PitchRunning or PitchStage.QA or PitchStage.VotingOpen or PitchStage.VotingClosed;

    public static bool IsValidTransition(
        PitchStage from,
        PitchStage to,
        PresentationRules? rules,
        bool eventIsActive,
        bool projectIsActive)
    {
        if (!eventIsActive || !projectIsActive || rules is null || !rules.HasValidStageAvailability() || from == PitchStage.Finished)
        {
            return false;
        }

        return (from, to) switch
        {
            (PitchStage.Waiting, PitchStage.PitchRunning) => true,
            (PitchStage.PitchRunning, PitchStage.QA) => rules.EnableQa,
            (PitchStage.PitchRunning, PitchStage.VotingOpen) => rules.EnableVotingOpen,
            (PitchStage.PitchRunning, PitchStage.Finished) => !rules.EnableVotingClosed,
            (PitchStage.PitchRunning, PitchStage.Waiting) => true,
            (PitchStage.QA, PitchStage.VotingOpen) => rules.EnableVotingOpen,
            (PitchStage.QA, PitchStage.PitchRunning) => true,
            (PitchStage.QA, PitchStage.Finished) => !rules.EnableVotingClosed,
            (PitchStage.VotingOpen, PitchStage.VotingClosed) => rules.EnableVotingClosed,
            (PitchStage.VotingOpen, PitchStage.QA) => rules.EnableQa,
            (PitchStage.VotingOpen, PitchStage.Finished) => !rules.EnableVotingClosed,
            (PitchStage.VotingClosed, PitchStage.Finished) => true,
            (PitchStage.VotingClosed, PitchStage.VotingOpen) => rules.EnableVotingOpen,
            _ => false
        };
    }

    public static IReadOnlyList<string> GetAllowedTransitions(
        PitchStage current,
        PresentationRules? rules,
        bool eventIsActive,
        bool projectIsActive)
    {
        var candidates = current switch
        {
            PitchStage.Waiting => new[] { PitchStage.PitchRunning },
            PitchStage.PitchRunning => new[]
            {
                PitchStage.QA,
                PitchStage.VotingOpen,
                PitchStage.Finished,
                PitchStage.Waiting
            },
            PitchStage.QA => new[]
            {
                PitchStage.VotingOpen,
                PitchStage.PitchRunning,
                PitchStage.Finished
            },
            PitchStage.VotingOpen => new[]
            {
                PitchStage.VotingClosed,
                PitchStage.QA,
                PitchStage.Finished
            },
            PitchStage.VotingClosed => new[]
            {
                PitchStage.Finished,
                PitchStage.VotingOpen
            },
            _ => Array.Empty<PitchStage>()
        };

        return candidates
            .Where(target => IsValidTransition(current, target, rules, eventIsActive, projectIsActive))
            .Select(target => target.ToString())
            .ToArray();
    }

    public static string? GetChairPressDenialReason(
        PresentationRules? rules,
        PitchStage stage,
        bool eventIsActive,
        bool projectIsActive,
        bool isPaused,
        bool isTimerExpired)
    {
        if (stage is PitchStage.Waiting or PitchStage.Finished)
        {
            return $"Acionamento bloqueado no estágio '{stage}'.";
        }

        if (!eventIsActive)
        {
            return "Acionamento bloqueado: não há evento ativo.";
        }

        if (!projectIsActive)
        {
            return "Acionamento bloqueado: não há projeto ativo.";
        }

        if (isTimerExpired && !(rules?.AllowChairPressAfterTimerExpired ?? false))
        {
            return "Acionamento bloqueado: o cronômetro expirou.";
        }

        if (rules is null || !IsChairPressAllowedDuring(stage, rules))
        {
            return $"Acionamento bloqueado no estágio '{stage}'.";
        }

        if (isPaused && !rules.AllowChairPressWhilePaused)
        {
            return "Acionamento bloqueado: o cronômetro está pausado.";
        }

        return null;
    }

    private static bool IsChairPressAllowedDuring(PitchStage stage, PresentationRules rules) =>
        stage switch
        {
            PitchStage.PitchRunning => rules.AllowChairPressDuringPitch,
            PitchStage.QA => rules.AllowChairPressDuringQa,
            PitchStage.VotingOpen => rules.AllowChairPressDuringVotingOpen,
            PitchStage.VotingClosed => rules.AllowChairPressDuringVotingClosed,
            _ => false
        };
}
