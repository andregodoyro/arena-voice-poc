namespace ArenaVoicePocBackend.Domain.DTOs;

public static class ExperienceCatalog
{
    public const string LiveShow = "live-show";
    public const string StandbyStation = "standby-station";

    public static readonly IReadOnlyList<string> AllowedExperienceIds = new[]
    {
        LiveShow,
        StandbyStation,
    };

    public static readonly IReadOnlyList<string> AllowedControlModes = new[]
    {
        "manual",
        "automatic",
        "hybrid",
    };

    public static readonly IReadOnlyList<string> AllowedStandbyPresets = new[]
    {
        "welcome",
        "interval",
        "waiting-next",
        "closing",
        "scene-only",
    };

    public const string DefaultStandbyCameraPreset = "frontal-hero";

    public static readonly IReadOnlyList<string> AllowedStandbyCameraPresets = new[]
    {
        "frontal-hero",
        "platform-wide",
        "station-angle",
    };

    public static readonly IReadOnlyList<string> AllowedAfterEventBehaviors = new[]
    {
        "switch-to-standby",
        "stay-standby",
        "keep-current",
    };

    public static bool IsValidExperienceId(string? id) =>
        !string.IsNullOrWhiteSpace(id) &&
        AllowedExperienceIds.Contains(id.Trim(), StringComparer.OrdinalIgnoreCase);

    public static string NormalizeExperienceId(string? id) =>
        string.Equals(id?.Trim(), StandbyStation, StringComparison.OrdinalIgnoreCase)
            ? StandbyStation
            : LiveShow;

    public static bool IsValidControlMode(string? mode) =>
        !string.IsNullOrWhiteSpace(mode) &&
        AllowedControlModes.Contains(mode.Trim(), StringComparer.OrdinalIgnoreCase);

    public static bool IsValidStandbyPreset(string? preset) =>
        !string.IsNullOrWhiteSpace(preset) &&
        AllowedStandbyPresets.Contains(preset.Trim(), StringComparer.OrdinalIgnoreCase);

    public static string NormalizeStandbyCameraPreset(string? preset) =>
        AllowedStandbyCameraPresets.FirstOrDefault(p =>
            string.Equals(p, preset?.Trim(), StringComparison.OrdinalIgnoreCase))
        ?? DefaultStandbyCameraPreset;

    public static (string Headline, string Subtext) GetPresetDefaults(string? preset) =>
        preset?.Trim().ToLowerInvariant() switch
        {
            "interval" => ("INTERVALO NA ARENA", "Voltamos em instantes com o próximo bloco de apresentações."),
            "waiting-next" => ("AGUARDANDO PRÓXIMO PITCH", "Preparando o palco para a próxima startup."),
            "closing" => ("OBRIGADO PELA PARTICIPAÇÃO", "Apresentações encerradas. Acompanhe a apuração oficial."),
            "scene-only" => (string.Empty, string.Empty),
            _ => ("BEM-VINDO À ARENA VOICE", "As apresentações ao vivo começarão em instantes."),
        };
}

public class ExperiencePolicySettings
{
    // 6 gatilhos automáticos configuráveis
    public bool TriggerOnEventStartBeforeFirstPitch { get; set; } = true;
    public bool TriggerWhenNoActiveProject { get; set; } = true;
    public bool TriggerAfterPitchFinished { get; set; } = false;
    public bool TriggerAfterVotingClosed { get; set; } = false;
    public bool TriggerDuringBreak { get; set; } = true;
    public bool TriggerAfterEventFinished { get; set; } = true;

    // Temporização coordenada pelo backend (0..300s / 0..600s)
    public int ActivationDelaySeconds { get; set; } = 0;
    public int MinimumHoldSeconds { get; set; } = 0;

    // Retorno automático e política de sessão
    public bool AutoReturnOnPitchStart { get; set; } = true;
    public bool AutoReturnOnVotingStart { get; set; } = true;
    public string AfterEventBehavior { get; set; } = "switch-to-standby";
    public string DefaultSessionExperienceId { get; set; } = ExperienceCatalog.LiveShow;
    public bool StandbyAudioEnabled { get; set; } = true;
    public string StandbyCameraPreset { get; set; } = ExperienceCatalog.DefaultStandbyCameraPreset;

    // Estado runtime de coordenação híbrida e temporizador autoritativo
    public bool ManualOverrideActive { get; set; } = false;
    public DateTimeOffset? LastActivatedAt { get; set; }
    public string? PendingTargetExperienceId { get; set; }
    public DateTimeOffset? PendingTransitionAt { get; set; }
    public string? LastTriggerReason { get; set; }
}

public record ExperienceStateDto(
    string ActiveExperienceId,
    string ControlMode,
    string StandbyPreset,
    string StandbyHeadline,
    string StandbySubtext,
    ExperiencePolicySettings Policy,
    DateTimeOffset UpdatedAt
);

public class ExperiencePolicyPatchDto
{
    public bool? TriggerOnEventStartBeforeFirstPitch { get; set; }
    public bool? TriggerWhenNoActiveProject { get; set; }
    public bool? TriggerAfterPitchFinished { get; set; }
    public bool? TriggerAfterVotingClosed { get; set; }
    public bool? TriggerDuringBreak { get; set; }
    public bool? TriggerAfterEventFinished { get; set; }
    public int? ActivationDelaySeconds { get; set; }
    public int? MinimumHoldSeconds { get; set; }
    public bool? AutoReturnOnPitchStart { get; set; }
    public bool? AutoReturnOnVotingStart { get; set; }
    public string? AfterEventBehavior { get; set; }
    public string? DefaultSessionExperienceId { get; set; }
    public bool? StandbyAudioEnabled { get; set; }
    public string? StandbyCameraPreset { get; set; }
}

public record UpdateExperienceRequestDto(
    string? ActiveExperienceId = null,
    string? ControlMode = null,
    string? StandbyPreset = null,
    string? StandbyHeadline = null,
    string? StandbySubtext = null,
    bool? IsManualAction = null,
    bool? ResetManualOverride = null,
    ExperiencePolicyPatchDto? Policy = null
);

public record ExperienceUpdateResult(
    bool Success,
    ExperienceStateDto State,
    bool ExperienceChanged = false,
    bool Changed = false,
    string? ErrorMessage = null,
    string? TriggerReason = null
);
