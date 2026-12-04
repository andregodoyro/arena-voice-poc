using System.Text.Json;
using ArenaVoicePocBackend.Domain.DTOs;
using ArenaVoicePocBackend.Domain.Entities;
using ArenaVoicePocBackend.Domain.Enums;

namespace ArenaVoicePocBackend.Services;

/// <summary>
/// Motor determinístico de regras e temporização das experiências do Stage (P6.2 / P6.3).
/// Compartilhado entre PostgresArenaProjectStore e ArenaProjectStore para garantir paridade.
/// </summary>
public static class ExperienceRuleEngine
{
    private static readonly JsonSerializerOptions JsonOpts = new(JsonSerializerDefaults.Web);

    public static string SerializePolicy(ExperiencePolicySettings policy) =>
        JsonSerializer.Serialize(policy ?? new ExperiencePolicySettings(), JsonOpts);

    public static ExperiencePolicySettings DeserializePolicy(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
            return new ExperiencePolicySettings();

        try
        {
            return JsonSerializer.Deserialize<ExperiencePolicySettings>(json, JsonOpts)
                ?? new ExperiencePolicySettings();
        }
        catch
        {
            return new ExperiencePolicySettings();
        }
    }

    public static ExperiencePolicySettings ClonePolicy(ExperiencePolicySettings src) =>
        DeserializePolicy(SerializePolicy(src));

    public static (bool Ok, string? Error) ValidateUpdateRequest(UpdateExperienceRequestDto? dto)
    {
        if (dto == null)
            return (false, "Payload inválido.");

        if (dto.ActiveExperienceId != null && !ExperienceCatalog.IsValidExperienceId(dto.ActiveExperienceId))
            return (false, $"Experiência inválida: '{dto.ActiveExperienceId}'. Permitidas: {string.Join(", ", ExperienceCatalog.AllowedExperienceIds)}.");

        if (dto.ControlMode != null && !ExperienceCatalog.IsValidControlMode(dto.ControlMode))
            return (false, $"Modo de controle inválido: '{dto.ControlMode}'. Permitidos: {string.Join(", ", ExperienceCatalog.AllowedControlModes)}.");

        if (dto.StandbyPreset != null && !ExperienceCatalog.IsValidStandbyPreset(dto.StandbyPreset))
            return (false, $"Preset de Standby inválido: '{dto.StandbyPreset}'. Permitidos: {string.Join(", ", ExperienceCatalog.AllowedStandbyPresets)}.");

        if (dto.Policy != null)
        {
            if (dto.Policy.ActivationDelaySeconds.HasValue && (dto.Policy.ActivationDelaySeconds < 0 || dto.Policy.ActivationDelaySeconds > 300))
                return (false, "ActivationDelaySeconds deve estar entre 0 e 300 segundos.");

            if (dto.Policy.MinimumHoldSeconds.HasValue && (dto.Policy.MinimumHoldSeconds < 0 || dto.Policy.MinimumHoldSeconds > 600))
                return (false, "MinimumHoldSeconds deve estar entre 0 e 600 segundos.");

            if (dto.Policy.AfterEventBehavior != null &&
                !ExperienceCatalog.AllowedAfterEventBehaviors.Contains(dto.Policy.AfterEventBehavior.Trim(), StringComparer.OrdinalIgnoreCase))
                return (false, "AfterEventBehavior inválido.");

            if (dto.Policy.DefaultSessionExperienceId != null &&
                !ExperienceCatalog.IsValidExperienceId(dto.Policy.DefaultSessionExperienceId))
                return (false, "DefaultSessionExperienceId inválido.");
        }

        return (true, null);
    }

    public static ExperienceStateDto BuildDto(
        string activeExperienceId,
        string controlMode,
        string standbyPreset,
        string standbyHeadline,
        string standbySubtext,
        ExperiencePolicySettings policy,
        DateTimeOffset updatedAt)
    {
        return new ExperienceStateDto(
            ActiveExperienceId: ExperienceCatalog.NormalizeExperienceId(activeExperienceId),
            ControlMode: string.IsNullOrWhiteSpace(controlMode) ? "manual" : controlMode.ToLowerInvariant(),
            StandbyPreset: string.IsNullOrWhiteSpace(standbyPreset) ? "welcome" : standbyPreset.ToLowerInvariant(),
            StandbyHeadline: standbyHeadline ?? string.Empty,
            StandbySubtext: standbySubtext ?? string.Empty,
            Policy: ClonePolicy(policy),
            UpdatedAt: updatedAt
        );
    }

    public static void ApplyPatchToPolicy(ExperiencePolicySettings policy, ExperiencePolicyPatchDto? patch)
    {
        if (patch == null) return;
        if (patch.TriggerOnEventStartBeforeFirstPitch.HasValue)
            policy.TriggerOnEventStartBeforeFirstPitch = patch.TriggerOnEventStartBeforeFirstPitch.Value;
        if (patch.TriggerWhenNoActiveProject.HasValue)
            policy.TriggerWhenNoActiveProject = patch.TriggerWhenNoActiveProject.Value;
        if (patch.TriggerAfterPitchFinished.HasValue)
            policy.TriggerAfterPitchFinished = patch.TriggerAfterPitchFinished.Value;
        if (patch.TriggerAfterVotingClosed.HasValue)
            policy.TriggerAfterVotingClosed = patch.TriggerAfterVotingClosed.Value;
        if (patch.TriggerDuringBreak.HasValue)
            policy.TriggerDuringBreak = patch.TriggerDuringBreak.Value;
        if (patch.TriggerAfterEventFinished.HasValue)
            policy.TriggerAfterEventFinished = patch.TriggerAfterEventFinished.Value;
        if (patch.ActivationDelaySeconds.HasValue)
            policy.ActivationDelaySeconds = Math.Clamp(patch.ActivationDelaySeconds.Value, 0, 300);
        if (patch.MinimumHoldSeconds.HasValue)
            policy.MinimumHoldSeconds = Math.Clamp(patch.MinimumHoldSeconds.Value, 0, 600);
        if (patch.AutoReturnOnPitchStart.HasValue)
            policy.AutoReturnOnPitchStart = patch.AutoReturnOnPitchStart.Value;
        if (patch.AutoReturnOnVotingStart.HasValue)
            policy.AutoReturnOnVotingStart = patch.AutoReturnOnVotingStart.Value;
        if (patch.AfterEventBehavior != null)
            policy.AfterEventBehavior = patch.AfterEventBehavior.Trim().ToLowerInvariant();
        if (patch.DefaultSessionExperienceId != null)
            policy.DefaultSessionExperienceId = ExperienceCatalog.NormalizeExperienceId(patch.DefaultSessionExperienceId);
        if (patch.StandbyAudioEnabled.HasValue)
            policy.StandbyAudioEnabled = patch.StandbyAudioEnabled.Value;
        if (patch.StandbyCameraPreset != null)
            policy.StandbyCameraPreset = ExperienceCatalog.NormalizeStandbyCameraPreset(patch.StandbyCameraPreset);
    }

    /// <summary>
    /// Avalia gatilhos automáticos / híbridos após eventos do ciclo do evento/pitch.
    /// Retorna `true` se houve alteração no estado da experiência (imediata ou agendada).
    /// </summary>
    public static (bool Changed, bool SwitchedExperience, string? Reason) EvaluateLifecycleEvent(
        ref string activeExperienceId,
        string controlMode,
        ExperiencePolicySettings policy,
        string lifecycleEvent,
        PitchStage currentStage,
        bool hasActiveProject,
        DateTimeOffset now)
    {
        if (string.Equals(controlMode, "manual", StringComparison.OrdinalIgnoreCase))
        {
            return (false, false, null);
        }

        bool isHybrid = string.Equals(controlMode, "hybrid", StringComparison.OrdinalIgnoreCase);

        // Em modo híbrido, override manual permanece ativo até ocorrer um evento de transição configurado
        string? desiredTarget = null;
        string? reason = null;
        bool isConfiguredTransition = false;

        switch (lifecycleEvent)
        {
            case "EventActivated":
                policy.ManualOverrideActive = false;
                policy.PendingTargetExperienceId = null;
                policy.PendingTransitionAt = null;
                desiredTarget = policy.TriggerOnEventStartBeforeFirstPitch && (!hasActiveProject || currentStage == PitchStage.Waiting)
                    ? ExperienceCatalog.StandbyStation
                    : policy.DefaultSessionExperienceId;
                reason = "EventActivated";
                isConfiguredTransition = true;
                break;

            case "ProjectSelected":
                if (policy.TriggerWhenNoActiveProject && !policy.TriggerDuringBreak && activeExperienceId == ExperienceCatalog.StandbyStation)
                {
                    desiredTarget = ExperienceCatalog.LiveShow;
                    reason = "ProjectSelected";
                    isConfiguredTransition = true;
                }
                else if (!hasActiveProject && policy.TriggerWhenNoActiveProject)
                {
                    desiredTarget = ExperienceCatalog.StandbyStation;
                    reason = "NoActiveProject";
                }
                break;

            case "PitchRunning":
            case "QA":
                if (policy.AutoReturnOnPitchStart)
                {
                    desiredTarget = ExperienceCatalog.LiveShow;
                    reason = $"AutoReturn:{lifecycleEvent}";
                    isConfiguredTransition = true;
                }
                break;

            case "VotingOpen":
                if (policy.AutoReturnOnVotingStart)
                {
                    desiredTarget = ExperienceCatalog.LiveShow;
                    reason = "AutoReturn:VotingOpen";
                    isConfiguredTransition = true;
                }
                break;

            case "VotingClosed":
                if (policy.TriggerAfterVotingClosed)
                {
                    desiredTarget = ExperienceCatalog.StandbyStation;
                    reason = "TriggerAfterVotingClosed";
                    isConfiguredTransition = true;
                }
                break;

            case "Finished":
                if (policy.TriggerAfterPitchFinished)
                {
                    desiredTarget = ExperienceCatalog.StandbyStation;
                    reason = "TriggerAfterPitchFinished";
                    isConfiguredTransition = true;
                }
                break;

            case "PitchReset":
            case "ChairsReset":
                if (policy.TriggerDuringBreak || (!hasActiveProject && policy.TriggerWhenNoActiveProject))
                {
                    desiredTarget = ExperienceCatalog.StandbyStation;
                    reason = !hasActiveProject ? "NoActiveProject" : "TriggerDuringBreak";
                    isConfiguredTransition = true;
                }
                break;

            case "EventFinished":
                if (policy.TriggerAfterEventFinished || policy.AfterEventBehavior == "switch-to-standby")
                {
                    desiredTarget = ExperienceCatalog.StandbyStation;
                    reason = "TriggerAfterEventFinished";
                    isConfiguredTransition = true;
                }
                else if (policy.AfterEventBehavior == "stay-standby" && activeExperienceId == ExperienceCatalog.StandbyStation)
                {
                    policy.PendingTargetExperienceId = null;
                    policy.PendingTransitionAt = null;
                    return (false, false, null);
                }
                break;
        }

        if (desiredTarget == null)
        {
            return (false, false, null);
        }

        if (isHybrid && policy.ManualOverrideActive)
        {
            if (!isConfiguredTransition)
                return (false, false, null);
            // Próximo evento de transição configurado encerra o override manual
            policy.ManualOverrideActive = false;
        }

        if (desiredTarget == activeExperienceId)
        {
            if (policy.PendingTargetExperienceId != null && policy.PendingTargetExperienceId != activeExperienceId)
            {
                policy.PendingTargetExperienceId = null;
                policy.PendingTransitionAt = null;
                return (true, false, "CancelledPendingTransition");
            }
            return (false, false, null);
        }

        // Respeita tempo mínimo de permanência no Standby ao tentar sair automaticamente para Live Show
        if (activeExperienceId == ExperienceCatalog.StandbyStation &&
            desiredTarget == ExperienceCatalog.LiveShow &&
            policy.MinimumHoldSeconds > 0 &&
            policy.LastActivatedAt.HasValue)
        {
            var holdUntil = policy.LastActivatedAt.Value.AddSeconds(policy.MinimumHoldSeconds);
            if (now < holdUntil)
            {
                policy.PendingTargetExperienceId = ExperienceCatalog.LiveShow;
                policy.PendingTransitionAt = holdUntil;
                policy.LastTriggerReason = $"{reason}(MinimumHold)";
                return (true, false, policy.LastTriggerReason);
            }
        }

        // Respeita ActivationDelaySeconds ao entrar automaticamente no Standby (exceto EventActivated inicial)
        if (desiredTarget == ExperienceCatalog.StandbyStation &&
            policy.ActivationDelaySeconds > 0 &&
            lifecycleEvent != "EventActivated")
        {
            policy.PendingTargetExperienceId = ExperienceCatalog.StandbyStation;
            policy.PendingTransitionAt = now.AddSeconds(policy.ActivationDelaySeconds);
            policy.LastTriggerReason = $"{reason}(Delayed:{policy.ActivationDelaySeconds}s)";
            return (true, false, policy.LastTriggerReason);
        }

        // Transição imediata autoritativa
        activeExperienceId = desiredTarget;
        policy.LastActivatedAt = now;
        policy.PendingTargetExperienceId = null;
        policy.PendingTransitionAt = null;
        policy.LastTriggerReason = reason;
        return (true, true, reason);
    }
}
