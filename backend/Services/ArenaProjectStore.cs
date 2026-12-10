using System.Collections.Concurrent;
using ArenaVoicePocBackend.Domain.DTOs;
using ArenaVoicePocBackend.Domain.Entities;
using ArenaVoicePocBackend.Domain.Enums;

namespace ArenaVoicePocBackend.Services;

public class ArenaProjectStore : IArenaProjectStore
{
    private readonly ConcurrentDictionary<string, Event> _events = new();
    private readonly ConcurrentDictionary<string, Project> _projects = new();
    private readonly object _contextLock = new();

    // Cadeiras físicas da Arena (1 a 5) — Thread-safe
    private readonly ConcurrentDictionary<int, bool> _chairStates = new(new[]
    {
        KeyValuePair.Create(1, false),
        KeyValuePair.Create(2, false),
        KeyValuePair.Create(3, false),
        KeyValuePair.Create(4, false),
        KeyValuePair.Create(5, false)
    });

    private string? _currentEventId;
    private string? _currentProjectId;
    private PitchStage _pitchStage = PitchStage.Waiting;
    private DateTimeOffset? _pitchStageStartedAt = DateTimeOffset.UtcNow;
    private int _stageDurationSeconds = 0;
    private bool _isTimerPaused = false;
    private DateTimeOffset? _timerPausedAt = null;
    private double _totalPausedSeconds = 0.0;
    private DateTimeOffset _lastUpdated = DateTimeOffset.UtcNow;
    private long _pitchSequence = 0;

    // Histórico de Rodadas (Milestone 3D) — In-memory
    private readonly List<Round> _roundHistory = new();
    private bool _isCurrentRoundArchived = false;
    private bool _hasReachedVoting = false;
    private DateTimeOffset? _currentRoundStartedAt = DateTimeOffset.UtcNow;

    // P6.2: Estado autoritativo da experiência no Stage
    private string _activeExperienceId = ExperienceCatalog.LiveShow;
    private string _experienceControlMode = "manual";
    private string _standbyPreset = "welcome";
    private string _standbyHeadline = "BEM-VINDO À ARENA VOICE";
    private string _standbySubtext = "As apresentações ao vivo começarão em instantes.";
    private ExperiencePolicySettings _experiencePolicy = new();

    // Catálogo Global de Jurados & Alocação de Banca (Milestone 3E)
    private readonly ConcurrentDictionary<string, Judge> _judges = new();
    private readonly ConcurrentDictionary<string, List<EventJuryAssignment>> _eventJury = new();

    // =========================================================================
    // P6.2: ESTADO AUTORITATIVO DE EXPERIÊNCIAS (LIVE SHOW / STANDBY)
    // =========================================================================
    private ExperienceStateDto BuildExperienceDtoUnderLock() =>
        ExperienceRuleEngine.BuildDto(
            _activeExperienceId,
            _experienceControlMode,
            _standbyPreset,
            _standbyHeadline,
            _standbySubtext,
            _experiencePolicy,
            _lastUpdated
        );

    public ExperienceStateDto GetExperienceState()
    {
        lock (_contextLock)
        {
            return BuildExperienceDtoUnderLock();
        }
    }

    public ExperienceUpdateResult UpdateExperience(UpdateExperienceRequestDto dto, string actor = "Operator")
    {
        var (ok, err) = ExperienceRuleEngine.ValidateUpdateRequest(dto);
        if (!ok)
        {
            return new ExperienceUpdateResult(false, GetExperienceState(), ErrorMessage: err);
        }

        lock (_contextLock)
        {
            var now = DateTimeOffset.UtcNow;
            bool expChanged = false;
            bool anyChanged = false;
            string? triggerReason = null;

            if (dto.ControlMode != null)
            {
                var nextMode = dto.ControlMode.Trim().ToLowerInvariant();
                if (_experienceControlMode != nextMode)
                {
                    _experienceControlMode = nextMode;
                    anyChanged = true;
                }
                if (nextMode != "hybrid") _experiencePolicy.ManualOverrideActive = false;
            }
            if (dto.ResetManualOverride == true)
            {
                _experiencePolicy.ManualOverrideActive = false;
                anyChanged = true;
            }
            if (dto.Policy != null)
            {
                ExperienceRuleEngine.ApplyPatchToPolicy(_experiencePolicy, dto.Policy);
                anyChanged = true;
            }
            if (dto.StandbyPreset != null)
            {
                var nextPreset = dto.StandbyPreset.Trim().ToLowerInvariant();
                _standbyPreset = nextPreset;
                if (dto.StandbyHeadline == null && dto.StandbySubtext == null)
                {
                    var (defHead, defSub) = ExperienceCatalog.GetPresetDefaults(nextPreset);
                    _standbyHeadline = defHead;
                    _standbySubtext = defSub;
                }
                anyChanged = true;
            }
            if (dto.StandbyHeadline != null) { _standbyHeadline = dto.StandbyHeadline.Trim(); anyChanged = true; }
            if (dto.StandbySubtext != null) { _standbySubtext = dto.StandbySubtext.Trim(); anyChanged = true; }

            if (dto.ActiveExperienceId != null)
            {
                var target = ExperienceCatalog.NormalizeExperienceId(dto.ActiveExperienceId);
                if (target != _activeExperienceId)
                {
                    _activeExperienceId = target;
                    _experiencePolicy.LastActivatedAt = now;
                    _experiencePolicy.PendingTargetExperienceId = null;
                    _experiencePolicy.PendingTransitionAt = null;
                    triggerReason = dto.IsManualAction == true ? "ManualSwitch" : "ApiUpdate";
                    _experiencePolicy.LastTriggerReason = triggerReason;
                    expChanged = true;
                    anyChanged = true;
                }
                if (dto.IsManualAction == true && string.Equals(_experienceControlMode, "hybrid", StringComparison.OrdinalIgnoreCase))
                {
                    _experiencePolicy.ManualOverrideActive = true;
                    anyChanged = true;
                }
            }

            _lastUpdated = now;
            return new ExperienceUpdateResult(true, BuildExperienceDtoUnderLock(), expChanged, anyChanged, TriggerReason: triggerReason);
        }
    }

    public ExperienceUpdateResult? ApplyExperienceLifecycleTrigger(string lifecycleEvent, string? detail = null)
    {
        lock (_contextLock)
        {
            var now = DateTimeOffset.UtcNow;
            var currentExp = _activeExperienceId;
            var (changed, expChanged, reason) = ExperienceRuleEngine.EvaluateLifecycleEvent(
                ref currentExp,
                _experienceControlMode,
                _experiencePolicy,
                lifecycleEvent,
                _pitchStage,
                !string.IsNullOrEmpty(_currentProjectId),
                now
            );
            if (!changed) return null;
            _activeExperienceId = currentExp;
            _lastUpdated = now;
            return new ExperienceUpdateResult(true, BuildExperienceDtoUnderLock(), expChanged, true, TriggerReason: reason ?? lifecycleEvent);
        }
    }

    public ExperienceUpdateResult? ProcessPendingExperienceTransition()
    {
        lock (_contextLock)
        {
            if (!_experiencePolicy.PendingTransitionAt.HasValue || string.IsNullOrWhiteSpace(_experiencePolicy.PendingTargetExperienceId))
                return null;
            var now = DateTimeOffset.UtcNow;
            if (now < _experiencePolicy.PendingTransitionAt.Value) return null;

            var beforeExp = _activeExperienceId;
            _activeExperienceId = ExperienceCatalog.NormalizeExperienceId(_experiencePolicy.PendingTargetExperienceId);
            var reason = _experiencePolicy.LastTriggerReason ?? "ScheduledTransition";
            _experiencePolicy.LastActivatedAt = now;
            _experiencePolicy.PendingTargetExperienceId = null;
            _experiencePolicy.PendingTransitionAt = null;
            _lastUpdated = now;
            var dto = BuildExperienceDtoUnderLock();
            return new ExperienceUpdateResult(true, dto, beforeExp != dto.ActiveExperienceId, true, TriggerReason: reason);
        }
    }

    public ArenaProjectStore()
    {
        SeedInitialData();
    }

    public ActiveContext GetActiveContext()
    {
        lock (_contextLock)
        {
            var currentEvent = GetCurrentEvent();
            var currentProject = GetCurrentProject();
            var isTimedStage = _pitchStage is PitchStage.PitchRunning or PitchStage.QA or PitchStage.VotingOpen;
            var isExpired = isTimedStage &&
                CalculateRemainingSeconds(DateTimeOffset.UtcNow) <= 0.0;

            return new ActiveContext
            {
                CurrentEventId = _currentEventId,
                CurrentProjectId = _currentProjectId,
                PitchStage = _pitchStage,
                PitchStageStartedAt = _pitchStageStartedAt,
                CurrentStageDurationSeconds = _stageDurationSeconds,
                IsPaused = _isTimerPaused,
                PausedAt = _timerPausedAt,
                TotalPausedSeconds = _totalPausedSeconds,
                IsVotingAllowed =
                    currentEvent is not null &&
                    currentEvent.Status == EventStatus.Active &&
                    currentProject is not null &&
                    currentProject.Status == ProjectStatus.Current &&
                    currentProject.EventId == currentEvent.Id &&
                    _pitchStage == PitchStage.VotingOpen &&
                    !_isTimerPaused &&
                    !isExpired,
                LastUpdated = _lastUpdated
            };
        }
    }

    public Event? GetCurrentEvent()
    {
        lock (_contextLock)
        {
            return _currentEventId != null && _events.TryGetValue(_currentEventId, out var evt)
                ? CloneEvent(evt)
                : null;
        }
    }

    public Project? GetCurrentProject()
    {
        lock (_contextLock)
        {
            return _currentProjectId != null && _projects.TryGetValue(_currentProjectId, out var proj)
                ? proj
                : null;
        }
    }

    public bool SetCurrentEvent(string eventId)
    {
        if (!_events.ContainsKey(eventId)) return false;

        lock (_contextLock)
        {
            _currentEventId = eventId;
            _lastUpdated = DateTimeOffset.UtcNow;

            if (_currentProjectId != null && _projects.TryGetValue(_currentProjectId, out var currentProj))
            {
                if (currentProj.EventId != eventId)
                {
                    _currentProjectId = null;
                }
            }
        }
        return true;
    }

    public bool SetCurrentProject(string? projectId)
    {
        if (projectId == null)
        {
            lock (_contextLock)
            {
                if (_currentProjectId != null && _projects.TryGetValue(_currentProjectId, out var prev))
                {
                    if (prev.Status == ProjectStatus.Current)
                        prev.Status = ProjectStatus.Pending;
                }
                _currentProjectId = null;
                _lastUpdated = DateTimeOffset.UtcNow;
            }
            return true;
        }

        var res = SelectProject(projectId);
        return res.Success;
    }

    public SelectProjectResult SelectProject(string projectId)
    {
        if (!_projects.TryGetValue(projectId, out var nextProject))
        {
            return new SelectProjectResult(false, null, null, "Projeto não encontrado.");
        }

        lock (_contextLock)
        {
            if (_currentEventId != null && nextProject.EventId != _currentEventId)
            {
                return new SelectProjectResult(false, null, null, "O projeto não pertence ao evento ativo.");
            }

            var previousStage = _pitchStage;
            var archivedRound = ArchiveCurrentRoundIfNeeded(
                _currentProjectId == projectId ? "ProjectRestart" : "ProjectSwitch");

            if (_currentProjectId == projectId)
            {
                nextProject.Status = ProjectStatus.Current;
                nextProject.PresentationStartedAt = DateTimeOffset.UtcNow;
                nextProject.UpdatedAt = DateTimeOffset.UtcNow;
                _pitchStage = PitchStage.Waiting;
                _pitchStageStartedAt = DateTimeOffset.UtcNow;
                _stageDurationSeconds = 0;
                _isTimerPaused = false;
                _timerPausedAt = null;
                _totalPausedSeconds = 0.0;
                IncrementPitchSequenceUnderLock();
                _isCurrentRoundArchived = false;
                _hasReachedVoting = false;
                _currentRoundStartedAt = NextStateTimestamp(_lastUpdated);
                ResetChairsInternal();
                _lastUpdated = _currentRoundStartedAt.Value;
                return new SelectProjectResult(true, nextProject, null, null, archivedRound);
            }

            Project? prevProject = null;

            if (_currentProjectId != null && _projects.TryGetValue(_currentProjectId, out var prev))
            {
                if (prev.Status == ProjectStatus.Current)
                {
                    prev.Status = previousStage == PitchStage.Finished
                        ? ProjectStatus.Completed
                        : ProjectStatus.Pending;
                    prev.PresentationEndedAt ??= DateTimeOffset.UtcNow;
                    prev.UpdatedAt = DateTimeOffset.UtcNow;
                    prevProject = prev;
                }
            }

            // Atualiza status do novo projeto
            nextProject.Status = ProjectStatus.Current;
            nextProject.PresentationStartedAt ??= DateTimeOffset.UtcNow;
            nextProject.UpdatedAt = DateTimeOffset.UtcNow;

            _currentProjectId = projectId;
            _currentEventId = nextProject.EventId;
            _pitchStage = PitchStage.Waiting;
            IncrementPitchSequenceUnderLock();
            _pitchStageStartedAt = DateTimeOffset.UtcNow;
            _stageDurationSeconds = 0;
            _isTimerPaused = false;
            _timerPausedAt = null;
            _totalPausedSeconds = 0.0;
            _isCurrentRoundArchived = false;
            _hasReachedVoting = false;
            _currentRoundStartedAt = NextStateTimestamp(_lastUpdated);
            ResetChairsInternal();
            _lastUpdated = _currentRoundStartedAt.Value;

            return new SelectProjectResult(true, nextProject, prevProject, null, archivedRound);
        }
    }

    public IReadOnlyList<Event> GetAllEvents(EventStatus? statusFilter = null)
    {
        var query = _events.Values.AsEnumerable();
        if (statusFilter.HasValue)
        {
            query = query.Where(e => e.Status == statusFilter.Value);
        }
        return query.OrderByDescending(e => e.ScheduledDate).ToList();
    }

    public Event? GetEventById(string eventId) =>
        _events.TryGetValue(eventId, out var evt) ? CloneEvent(evt) : null;

    public Event AddEvent(Event evt)
    {
        if (string.IsNullOrWhiteSpace(evt.Id))
            evt.Id = $"evt-{Guid.NewGuid():N}"[..12];

        evt.CreatedAt = DateTimeOffset.UtcNow;
        evt.UpdatedAt = DateTimeOffset.UtcNow;
        _events[evt.Id] = evt;
        return evt;
    }

    public UpdateEventResult UpdateEvent(Event evt)
    {
        lock (_contextLock)
        {
            if (!_events.TryGetValue(evt.Id, out var existing))
            {
                return new UpdateEventResult(false, NotFound: true, ErrorMessage: "Evento não encontrado.");
            }

            if (existing.UpdatedAt != evt.UpdatedAt)
            {
                return new UpdateEventResult(
                    false,
                    Conflict: true,
                    ErrorMessage: "O evento foi atualizado por outra operação. Recarregue-o antes de salvar.");
            }

            if (_currentEventId == evt.Id &&
                PresentationPolicy.IsPresentationInProgress(_pitchStage) &&
                existing.PresentationRules != evt.PresentationRules)
            {
                return new UpdateEventResult(
                    false,
                    Conflict: true,
                    ErrorMessage: "As regras de apresentação não podem ser alteradas durante uma apresentação ativa.");
            }

            var updated = CloneEvent(evt);
            updated.UpdatedAt = NextStateTimestamp(existing.UpdatedAt);
            _events[evt.Id] = updated;
            return new UpdateEventResult(true);
        }
    }

    private void IncrementPitchSequenceUnderLock()
    {
        _pitchSequence = checked(_pitchSequence + 1);
        _lastUpdated = NextStateTimestamp(_lastUpdated);
    }

    private static DateTimeOffset NextStateTimestamp(DateTimeOffset current)
    {
        var now = DateTimeOffset.UtcNow;
        return now > current ? now : current.AddMilliseconds(1);
    }

    private static Event CloneEvent(Event evt) => new()
    {
        Id = evt.Id,
        Title = evt.Title,
        Description = evt.Description,
        ScheduledDate = evt.ScheduledDate,
        Status = evt.Status,
        Branding = evt.Branding with { },
        Timers = evt.Timers with { },
        PresentationRules = evt.PresentationRules with { },
        CreatedAt = evt.CreatedAt,
        UpdatedAt = evt.UpdatedAt
    };

    public ActivateEventResult ActivateEvent(string eventId, EventStatus previousEventStatus = EventStatus.Ready)
    {
        if (!_events.TryGetValue(eventId, out var targetEvent))
        {
            return new ActivateEventResult(false, null, null, "Evento não encontrado.");
        }

        lock (_contextLock)
        {
            if (_currentEventId == eventId && targetEvent.Status == EventStatus.Active)
            {
                return new ActivateEventResult(true, targetEvent, null);
            }

            var previousStage = _pitchStage;
            var archivedRound = ArchiveCurrentRoundIfNeeded("EventActivation");
            Event? prevEvent = null;
            if (_currentEventId != null && _events.TryGetValue(_currentEventId, out var prev))
            {
                if (prev.Id != eventId)
                {
                    prev.Status = previousEventStatus;
                    prev.UpdatedAt = DateTimeOffset.UtcNow;
                    prevEvent = prev;
                }
            }

            if (_currentProjectId != null &&
                _projects.TryGetValue(_currentProjectId, out var previousProject) &&
                previousProject.Status == ProjectStatus.Current)
            {
                previousProject.Status = previousStage == PitchStage.Finished
                    ? ProjectStatus.Completed
                    : ProjectStatus.Pending;
                previousProject.PresentationEndedAt ??= DateTimeOffset.UtcNow;
                previousProject.UpdatedAt = DateTimeOffset.UtcNow;
            }

            targetEvent.Status = EventStatus.Active;
            targetEvent.UpdatedAt = DateTimeOffset.UtcNow;

            _currentEventId = targetEvent.Id;
            _currentProjectId = null;
            _pitchStage = PitchStage.Waiting;
            IncrementPitchSequenceUnderLock();
            _pitchStageStartedAt = DateTimeOffset.UtcNow;
            _stageDurationSeconds = 0;
            _isTimerPaused = false;
            _timerPausedAt = null;
            _totalPausedSeconds = 0.0;
            _isCurrentRoundArchived = false;
            _hasReachedVoting = false;
            _currentRoundStartedAt = NextStateTimestamp(_lastUpdated);
            ResetChairsInternal();
            _lastUpdated = _currentRoundStartedAt.Value;

            return new ActivateEventResult(true, targetEvent, prevEvent, ArchivedRound: archivedRound);
        }
    }

    public FinishEventResult FinishEvent(string eventId)
    {
        if (!_events.TryGetValue(eventId, out var evt))
        {
            return new FinishEventResult(false, ErrorMessage: "Evento não encontrado.", NotFound: true);
        }

        lock (_contextLock)
        {
            if (evt.Status == EventStatus.Finished && _currentEventId != eventId)
            {
                return new FinishEventResult(true, CloneEvent(evt));
            }

            var previousStage = _pitchStage;
            var archivedRound = _currentEventId == eventId
                ? ArchiveCurrentRoundIfNeeded("EventFinish")
                : null;

            if (_currentEventId == eventId &&
                _currentProjectId != null &&
                _projects.TryGetValue(_currentProjectId, out var activeProject) &&
                activeProject.Status == ProjectStatus.Current)
            {
                activeProject.Status = previousStage == PitchStage.Finished
                    ? ProjectStatus.Completed
                    : ProjectStatus.Pending;
                activeProject.PresentationEndedAt ??= DateTimeOffset.UtcNow;
                activeProject.UpdatedAt = DateTimeOffset.UtcNow;
            }

            evt.Status = EventStatus.Finished;
            evt.UpdatedAt = DateTimeOffset.UtcNow;

            if (_currentEventId == eventId)
            {
                _currentEventId = null;
                _currentProjectId = null;
                _pitchStage = PitchStage.Waiting;
                IncrementPitchSequenceUnderLock();
                _pitchStageStartedAt = DateTimeOffset.UtcNow;
                _stageDurationSeconds = 0;
                _isTimerPaused = false;
                _timerPausedAt = null;
                _totalPausedSeconds = 0.0;
                _isCurrentRoundArchived = false;
                _hasReachedVoting = false;
                _currentRoundStartedAt = NextStateTimestamp(_lastUpdated);
                ResetChairsInternal();
                _lastUpdated = _currentRoundStartedAt.Value;
            }

            return new FinishEventResult(true, CloneEvent(evt), archivedRound);
        }
    }

    public ArchiveEventResult ArchiveEvent(string eventId)
    {
        if (!_events.TryGetValue(eventId, out var evt))
        {
            return new ArchiveEventResult(false, null, false, "Evento não encontrado.");
        }

        lock (_contextLock)
        {
            if (_currentEventId == eventId)
            {
                return new ArchiveEventResult(false, null, true, "Não é possível arquivar o evento atualmente ativo na arena. Ative outro evento antes de arquivar.");
            }

            evt.Status = EventStatus.Archived;
            evt.UpdatedAt = DateTimeOffset.UtcNow;
            return new ArchiveEventResult(true, evt, false);
        }
    }

    public Event? DuplicateEvent(string eventId)
    {
        if (!_events.TryGetValue(eventId, out var source))
        {
            return null;
        }

        var clonedId = $"evt-{Guid.NewGuid():N}"[..12];
        var cloned = new Event
        {
            Id = clonedId,
            Title = $"{source.Title} (Cópia)",
            Description = source.Description,
            ScheduledDate = source.ScheduledDate.AddDays(7),
            Status = EventStatus.Draft,
            Branding = new BrandingConfig
            {
                PrimaryColor = source.Branding.PrimaryColor,
                SecondaryColor = source.Branding.SecondaryColor,
                LogoUrl = source.Branding.LogoUrl,
                Tagline = source.Branding.Tagline,
                CoverImageUrl = source.Branding.CoverImageUrl,
                VideoUrl = source.Branding.VideoUrl,
                MediaMode = source.Branding.MediaMode
            },
            Timers = new TimerConfig
            {
                PitchDurationSeconds = source.Timers.PitchDurationSeconds,
                QaDurationSeconds = source.Timers.QaDurationSeconds,
                VotingDurationSeconds = source.Timers.VotingDurationSeconds,
                LockoutEnabled = source.Timers.LockoutEnabled
            },
            PresentationRules = source.PresentationRules,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };

        _events[cloned.Id] = cloned;
        return cloned;
    }

    public bool DeleteEvent(string eventId)
    {
        var removed = _events.TryRemove(eventId, out _);
        if (removed)
        {
            var related = _projects.Values.Where(p => p.EventId == eventId).Select(p => p.Id).ToList();
            foreach (var pid in related)
            {
                _projects.TryRemove(pid, out _);
            }

            lock (_contextLock)
            {
                if (_currentEventId == eventId)
                {
                    _currentEventId = null;
                    _currentProjectId = null;
                    _pitchStage = PitchStage.Waiting;
                    _pitchStageStartedAt = DateTimeOffset.UtcNow;
                    _stageDurationSeconds = 0;
                    _isTimerPaused = false;
                    _timerPausedAt = null;
                    _totalPausedSeconds = 0.0;
                    ResetChairsInternal();
                    _lastUpdated = DateTimeOffset.UtcNow;
                }
            }
        }
        return removed;
    }

    public IReadOnlyList<Project> GetProjectsByEvent(string eventId, bool includeCompleted = false)
    {
        var query = _projects.Values.Where(p => p.EventId == eventId);
        if (!includeCompleted)
        {
            query = query.Where(p => p.Status != ProjectStatus.Completed);
        }
        return query.OrderBy(p => p.OrderIndex).ToList();
    }

    public Project? GetProjectById(string projectId) =>
        _projects.TryGetValue(projectId, out var proj) ? proj : null;

    public Project AddProject(Project project)
    {
        if (string.IsNullOrWhiteSpace(project.Id))
            project.Id = $"proj-{Guid.NewGuid():N}"[..12];

        project.CreatedAt = DateTimeOffset.UtcNow;
        project.UpdatedAt = DateTimeOffset.UtcNow;
        _projects[project.Id] = project;
        return project;
    }

    public bool UpdateProject(Project project)
    {
        if (!_projects.ContainsKey(project.Id)) return false;
        project.UpdatedAt = DateTimeOffset.UtcNow;
        _projects[project.Id] = project;
        return true;
    }

    public DeleteProjectResult DeleteProject(string projectId)
    {
        lock (_contextLock)
        {
            if (_currentProjectId == projectId)
            {
                return new DeleteProjectResult(Success: false, IsActiveProject: true, NotFound: false);
            }
        }

        var removed = _projects.TryRemove(projectId, out _);
        if (!removed)
        {
            return new DeleteProjectResult(Success: false, IsActiveProject: false, NotFound: true);
        }

        return new DeleteProjectResult(Success: true, IsActiveProject: false, NotFound: false);
    }

    public PitchStateDto GetPitchState()
    {
        lock (_contextLock)
        {
            var now = DateTimeOffset.UtcNow;
            double elapsed = CalculateElapsedSeconds(now);
            double remaining = CalculateRemainingSeconds(now);
            var isTimedStage = _pitchStage is PitchStage.PitchRunning or PitchStage.QA or PitchStage.VotingOpen;
            bool isExpired = isTimedStage && remaining <= 0.0;

            var currentEvent = GetCurrentEvent();
            var currentProject = GetCurrentProject();
            var eventIsActive = currentEvent is not null &&
                currentEvent.Id == _currentEventId &&
                currentEvent.Status == EventStatus.Active;
            var projectIsActive = currentProject is not null &&
                currentProject.Id == _currentProjectId &&
                currentProject.Status == ProjectStatus.Current &&
                currentProject.EventId == currentEvent?.Id;
            var isVotingAllowed = eventIsActive &&
                projectIsActive &&
                _pitchStage == PitchStage.VotingOpen &&
                !_isTimerPaused &&
                !isExpired;
            var allowed = PresentationPolicy.GetAllowedTransitions(
                _pitchStage,
                currentEvent?.PresentationRules,
                eventIsActive,
                projectIsActive);
            var chairPressDenialReason = PresentationPolicy.GetChairPressDenialReason(
                currentEvent?.PresentationRules,
                _pitchStage,
                eventIsActive,
                projectIsActive,
                _isTimerPaused,
                isExpired);

            return new PitchStateDto(
                _currentProjectId,
                _pitchStage,
                _pitchStage.ToString(),
                (int)_pitchStage,
                _pitchStageStartedAt,
                Math.Round(elapsed, 1),
                _stageDurationSeconds,
                Math.Round(remaining, 1),
                _isTimerPaused,
                isExpired,
                isVotingAllowed,
                allowed,
                CanChairPress: chairPressDenialReason is null,
                ChairPressDenialReason: chairPressDenialReason,
                PitchSequence: _pitchSequence
            );
        }
    }

    public PitchTransitionResult TransitionPitch(PitchStage targetStage)
    {
        lock (_contextLock)
        {
            if (string.IsNullOrEmpty(_currentProjectId))
            {
                return new PitchTransitionResult(
                    Success: false,
                    PreviousStage: _pitchStage,
                    CurrentStage: _pitchStage,
                    StartedAt: _pitchStageStartedAt,
                    ErrorMessage: "Nenhum projeto ativo selecionado no momento.",
                    NoActiveProject: true
                );
            }

            var currentEvent = GetCurrentEvent();
            if (_pitchStage == PitchStage.Finished)
            {
                return new PitchTransitionResult(
                    Success: false,
                    PreviousStage: _pitchStage,
                    CurrentStage: _pitchStage,
                    StartedAt: _pitchStageStartedAt,
                    ErrorMessage: "A apresentação já está no estado Finished (terminal). Selecione o próximo projeto para iniciar nova rodada.",
                    IsInvalidTransition: true
                );
            }

            var currentProject = GetCurrentProject();
            var eventIsActive = currentEvent is not null &&
                currentEvent.Id == _currentEventId &&
                currentEvent.Status == EventStatus.Active;
            var projectIsActive = currentProject is not null &&
                currentProject.Id == _currentProjectId &&
                currentProject.Status == ProjectStatus.Current &&
                currentProject.EventId == currentEvent?.Id;

            if (!eventIsActive)
            {
                return new PitchTransitionResult(
                    Success: false,
                    PreviousStage: _pitchStage,
                    CurrentStage: _pitchStage,
                    StartedAt: _pitchStageStartedAt,
                    ErrorMessage: "Nenhum evento ativo no momento.",
                    NoActiveEvent: true
                );
            }

            if (!projectIsActive)
            {
                return new PitchTransitionResult(
                    Success: false,
                    PreviousStage: _pitchStage,
                    CurrentStage: _pitchStage,
                    StartedAt: _pitchStageStartedAt,
                    ErrorMessage: "Nenhum projeto ativo selecionado no momento.",
                    NoActiveProject: true
                );
            }

            if (!PresentationPolicy.IsValidTransition(
                    _pitchStage,
                    targetStage,
                    currentEvent?.PresentationRules,
                    eventIsActive,
                    projectIsActive))
            {
                return new PitchTransitionResult(
                    Success: false,
                    PreviousStage: _pitchStage,
                    CurrentStage: _pitchStage,
                    StartedAt: _pitchStageStartedAt,
                    ErrorMessage: $"Transição inválida de '{_pitchStage}' para '{targetStage}'.",
                    IsInvalidTransition: true
                );
            }

            var prev = _pitchStage;
            var roundVersion = _lastUpdated;
            Round? archivedOnTransition = null;
            if ((prev == PitchStage.PitchRunning && targetStage == PitchStage.Waiting) ||
                targetStage == PitchStage.Finished)
            {
                var shouldArchive = ShouldArchiveCurrentRound();
                if (!_isCurrentRoundArchived && shouldArchive)
                {
                    archivedOnTransition = ArchiveCurrentRoundInternal(
                        targetStage == PitchStage.Finished ? "Finished" : "PitchRunningToWaiting",
                        presentationCompleted: targetStage == PitchStage.Finished,
                        lastStageReached: targetStage == PitchStage.Finished ? PitchStage.Finished : prev,
                        roundVersion: roundVersion);
                    if (archivedOnTransition == null)
                    {
                        return new PitchTransitionResult(
                            Success: false,
                            PreviousStage: prev,
                            CurrentStage: prev,
                            StartedAt: _pitchStageStartedAt,
                            ErrorMessage: "A rodada ativa não pôde ser arquivada; o estado e as cadeiras foram preservados.");
                    }
                }
            }

            _pitchStage = targetStage;
            _pitchStageStartedAt = DateTimeOffset.UtcNow;
            IncrementPitchSequenceUnderLock();

            if (targetStage == PitchStage.VotingOpen)
            {
                _hasReachedVoting = true;
            }

            // Determina a duração alocada com base no TimerConfig do evento ativo
            var timerConfig = currentEvent?.Timers ?? new TimerConfig();
            _stageDurationSeconds = targetStage switch
            {
                PitchStage.PitchRunning => timerConfig.PitchDurationSeconds,
                PitchStage.QA => timerConfig.QaDurationSeconds,
                PitchStage.VotingOpen => timerConfig.VotingDurationSeconds,
                _ => 0
            };

            _isTimerPaused = false;
            _timerPausedAt = null;
            _totalPausedSeconds = 0.0;
            _lastUpdated = NextStateTimestamp(_lastUpdated);

            Round? archivedOnFinish = null;

            if (targetStage == PitchStage.Finished && _currentProjectId != null && _projects.TryGetValue(_currentProjectId, out var project))
            {
                project.Status = ProjectStatus.Completed;
                project.PresentationEndedAt ??= DateTimeOffset.UtcNow;
                project.UpdatedAt = DateTimeOffset.UtcNow;
                archivedOnFinish = archivedOnTransition;
            }
            else if (prev == PitchStage.PitchRunning && targetStage == PitchStage.Waiting)
            {
                ResetChairsInternal();
                _isCurrentRoundArchived = false;
                _hasReachedVoting = false;
                _currentRoundStartedAt = _lastUpdated;
            }

            return new PitchTransitionResult(
                Success: true,
                PreviousStage: prev,
                CurrentStage: _pitchStage,
                StartedAt: _pitchStageStartedAt,
                ArchivedRound: archivedOnFinish ?? archivedOnTransition
            );
        }
    }

    public PitchResetResult ResetPitch()
    {
        lock (_contextLock)
        {
            var archivedRound = ArchiveCurrentRoundIfNeeded("PitchReset");
            if (!_isCurrentRoundArchived && ShouldArchiveCurrentRound() && archivedRound == null)
            {
                return new PitchResetResult(
                    false,
                    _pitchStage,
                    _pitchStageStartedAt ?? DateTimeOffset.UtcNow,
                    _currentProjectId,
                    ErrorMessage: "A rodada ativa não pôde ser arquivada; o estado e as cadeiras foram preservados.");
            }

            var resetAt = NextStateTimestamp(_lastUpdated);
            _pitchStage = PitchStage.Waiting;
            IncrementPitchSequenceUnderLock();
            _pitchStageStartedAt = resetAt;
            _stageDurationSeconds = 0;
            _isTimerPaused = false;
            _timerPausedAt = null;
            _totalPausedSeconds = 0.0;
            _isCurrentRoundArchived = false;
            _hasReachedVoting = false;
            _currentRoundStartedAt = resetAt;
            ResetChairsInternal();
            _lastUpdated = resetAt;

            return new PitchResetResult(
                Success: true,
                CurrentStage: _pitchStage,
                StartedAt: _pitchStageStartedAt.Value,
                ProjectId: _currentProjectId,
                ArchivedRound: archivedRound
            );
        }
    }

    public PitchTimerActionResult PausePitchTimer()
    {
        lock (_contextLock)
        {
            if (_pitchStage == PitchStage.Waiting || _pitchStage == PitchStage.Finished)
            {
                return new PitchTimerActionResult(false, _isTimerPaused, _timerPausedAt, 0, _stageDurationSeconds,
                    $"Não é possível pausar cronômetro no estágio '{_pitchStage}'.");
            }

            if (_isTimerPaused)
            {
                var currentState = GetPitchState();
                return new PitchTimerActionResult(true, _isTimerPaused, _timerPausedAt, currentState.RemainingSeconds, _stageDurationSeconds);
            }

            _isTimerPaused = true;
            _timerPausedAt = DateTimeOffset.UtcNow;
            IncrementPitchSequenceUnderLock();

            var state = GetPitchState();
            return new PitchTimerActionResult(true, true, _timerPausedAt, state.RemainingSeconds, _stageDurationSeconds);
        }
    }

    public PitchTimerActionResult ResumePitchTimer()
    {
        lock (_contextLock)
        {
            if (!_isTimerPaused)
            {
                var currentState = GetPitchState();
                return new PitchTimerActionResult(true, false, null, currentState.RemainingSeconds, _stageDurationSeconds);
            }

            if (_timerPausedAt.HasValue)
            {
                var pauseDelta = (DateTimeOffset.UtcNow - _timerPausedAt.Value).TotalSeconds;
                _totalPausedSeconds += Math.Max(0.0, pauseDelta);
            }

            _isTimerPaused = false;
            _timerPausedAt = null;
            IncrementPitchSequenceUnderLock();

            var state = GetPitchState();
            return new PitchTimerActionResult(true, false, null, state.RemainingSeconds, _stageDurationSeconds);
        }
    }

    public PitchTimerActionResult AdjustPitchTimer(int addSeconds)
    {
        lock (_contextLock)
        {
            if (_pitchStage == PitchStage.Waiting || _pitchStage == PitchStage.Finished)
            {
                return new PitchTimerActionResult(false, _isTimerPaused, _timerPausedAt, 0, _stageDurationSeconds,
                    $"Não é possível ajustar tempo no estágio '{_pitchStage}'.");
            }

            _stageDurationSeconds = Math.Max(0, _stageDurationSeconds + addSeconds);
            IncrementPitchSequenceUnderLock();

            var state = GetPitchState();
            return new PitchTimerActionResult(true, _isTimerPaused, _timerPausedAt, state.RemainingSeconds, _stageDurationSeconds);
        }
    }

    // =========================================================================
    // CADEIRAS & LOCKOUT AUTORITATIVO (Milestone 3C)
    // =========================================================================

    public ChairPressResult TryTurnChair(int chairId, string source)
    {
        lock (_contextLock)
        {
            if (chairId < 1 || chairId > 5)
            {
                return new ChairPressResult(
                    Success: false,
                    IsLocked: false,
                    IsInvalidChair: true,
                    AlreadyTurned: false,
                    ChairId: chairId,
                    ActiveCount: GetActiveChairCount(),
                    ErrorMessage: $"chairId inválido: {chairId}. Deve ser um número entre 1 e 5."
                );
            }

            var currentEvent = GetCurrentEvent();
            var currentProject = GetCurrentProject();
            var now = DateTimeOffset.UtcNow;
            var isTimedStage = _pitchStage is PitchStage.PitchRunning or PitchStage.QA or PitchStage.VotingOpen;
            var isExpired = isTimedStage && CalculateRemainingSeconds(now) <= 0.0;
            var denialReason = PresentationPolicy.GetChairPressDenialReason(
                currentEvent?.PresentationRules,
                _pitchStage,
                currentEvent is not null &&
                    currentEvent.Id == _currentEventId &&
                    currentEvent.Status == EventStatus.Active,
                currentProject is not null &&
                    currentProject.Id == _currentProjectId &&
                    currentProject.Status == ProjectStatus.Current &&
                    currentProject.EventId == currentEvent?.Id,
                _isTimerPaused,
                isExpired);

            if (denialReason != null)
            {
                return new ChairPressResult(
                    Success: false,
                    IsLocked: true,
                    IsInvalidChair: false,
                    AlreadyTurned: _chairStates.TryGetValue(chairId, out var turned) && turned,
                    ChairId: chairId,
                    ActiveCount: GetActiveChairCount(),
                    ErrorMessage: denialReason
                );
            }

            bool wasAlready = _chairStates.TryGetValue(chairId, out var current) && current;
            if (wasAlready)
            {
                return new ChairPressResult(
                    Success: true,
                    IsLocked: false,
                    IsInvalidChair: false,
                    AlreadyTurned: true,
                    ChairId: chairId,
                    ActiveCount: GetActiveChairCount()
                );
            }

            _chairStates[chairId] = true;
            _lastUpdated = DateTimeOffset.UtcNow;

            return new ChairPressResult(
                Success: true,
                IsLocked: false,
                IsInvalidChair: false,
                AlreadyTurned: wasAlready,
                ChairId: chairId,
                ActiveCount: GetActiveChairCount()
            );
        }
    }

    private void ResetChairsInternal()
    {
        foreach (var key in _chairStates.Keys)
        {
            _chairStates[key] = false;
        }
    }

    public Round? ResetChairs()
    {
        lock (_contextLock)
        {
            var shouldArchive = ShouldArchiveCurrentRound();
            var archivedRound = ArchiveCurrentRoundIfNeeded("ManualChairReset");
            if (shouldArchive && archivedRound == null && !_isCurrentRoundArchived)
            {
                throw new InvalidOperationException("A rodada ativa não pôde ser arquivada; as cadeiras foram preservadas.");
            }

            var resetAt = NextStateTimestamp(_lastUpdated);
            ResetChairsInternal();
            if (archivedRound != null)
            {
                _isCurrentRoundArchived = false;
                _hasReachedVoting = _pitchStage is PitchStage.VotingOpen or PitchStage.VotingClosed;
                _currentRoundStartedAt = resetAt;
            }
            _lastUpdated = resetAt;
            return archivedRound;
        }
    }

    public IReadOnlyDictionary<int, bool> GetChairStates() => _chairStates;

    public int GetActiveChairCount() => _chairStates.Values.Count(c => c);

    // =========================================================================
    // ROUND HISTORY & RESULT ENGINE (Milestone 3D)
    // =========================================================================

    public Round? ArchiveCurrentRound(string reason = "Manual")
    {
        lock (_contextLock)
        {
            var shouldArchive = ShouldArchiveCurrentRound();
            var archivedRound = ArchiveCurrentRoundIfNeeded(reason);
            if (shouldArchive && archivedRound == null && !_isCurrentRoundArchived)
            {
                return null;
            }

            if (archivedRound != null)
            {
                var resetAt = NextStateTimestamp(_lastUpdated);
                ResetChairsInternal();
                _isCurrentRoundArchived = false;
                _hasReachedVoting = _pitchStage is PitchStage.VotingOpen or PitchStage.VotingClosed;
                _currentRoundStartedAt = resetAt;
                _lastUpdated = resetAt;
            }

            return archivedRound;
        }
    }

    private bool ShouldArchiveCurrentRound() =>
        !_isCurrentRoundArchived &&
        _currentProjectId != null &&
        (PresentationPolicy.IsPresentationInProgress(_pitchStage) || GetActiveChairCount() > 0);

    private Round? ArchiveCurrentRoundIfNeeded(
        string reason,
        bool presentationCompleted = false,
        PitchStage? lastStageReached = null,
        DateTimeOffset? roundVersion = null)
    {
        if (!ShouldArchiveCurrentRound())
        {
            return null;
        }

        return ArchiveCurrentRoundInternal(reason, presentationCompleted, lastStageReached, roundVersion);
    }

    private Round? ArchiveCurrentRoundInternal(
        string reason,
        bool presentationCompleted = false,
        PitchStage? lastStageReached = null,
        DateTimeOffset? roundVersion = null)
    {
        // Proteção explícita contra double-fire: arquiva cada rodada no máximo 1 vez
        if (_isCurrentRoundArchived)
        {
            return null;
        }

        if (string.IsNullOrEmpty(_currentProjectId) || !_projects.TryGetValue(_currentProjectId, out var project))
        {
            return null;
        }

        var currentEvent = GetCurrentEvent();
        var eventId = currentEvent?.Id ?? project.EventId;
        var version = roundVersion ?? _lastUpdated;
        var roundId = RoundIdentity.Create(eventId, project.Id, version);
        var existingRound = _roundHistory.FirstOrDefault(round => round.Id == roundId);
        if (existingRound != null)
        {
            _isCurrentRoundArchived = true;
            return null;
        }

        var timerConfig = currentEvent?.Timers != null
            ? new TimerConfig
            {
                PitchDurationSeconds = currentEvent.Timers.PitchDurationSeconds,
                QaDurationSeconds = currentEvent.Timers.QaDurationSeconds,
                VotingDurationSeconds = currentEvent.Timers.VotingDurationSeconds,
                LockoutEnabled = currentEvent.Timers.LockoutEnabled
            }
            : new TimerConfig();

        var turnedChairs = _chairStates.Where(kvp => kvp.Value).Select(kvp => kvp.Key).OrderBy(k => k).ToList();
        int turnedCount = turnedChairs.Count;
        int totalChairs = 5;

        // Result Engine canônico (Milestone 3D)
        RoundResult result;
        RoundApprovalMode approvalMode;

        if (!presentationCompleted)
        {
            result = RoundResult.Inconclusive;
            approvalMode = RoundApprovalMode.None;
        }
        else
        {
            if (turnedCount == 5)
            {
                result = RoundResult.Approved;
                approvalMode = RoundApprovalMode.Unanimous;
            }
            else if (turnedCount >= 3)
            {
                result = RoundResult.Approved;
                approvalMode = RoundApprovalMode.Majority;
            }
            else if (turnedCount >= 1)
            {
                result = RoundResult.Rejected;
                approvalMode = RoundApprovalMode.Minority;
            }
            else
            {
                result = RoundResult.Rejected;
                approvalMode = RoundApprovalMode.None;
            }
        }

        var endedAt = DateTimeOffset.UtcNow;
        var startedAt = _currentRoundStartedAt ?? project.PresentationStartedAt ?? endedAt;
        double duration = Math.Max(0.0, (endedAt - startedAt).TotalSeconds);
        double effective = Math.Max(0.0, duration - _totalPausedSeconds);

        var round = new Round
        {
            Id = roundId,
            EventId = eventId,
            ProjectId = project.Id,
            ProjectTitle = project.Title,
            PitchLeader = project.PitchLeader,
            Track = project.Track,
            StartedAt = startedAt,
            EndedAt = endedAt,
            DurationSeconds = Math.Round(duration, 2),
            EffectiveDurationSeconds = Math.Round(effective, 2),
            LastStageReached = lastStageReached ?? _pitchStage,
            TurnedChairs = turnedChairs,
            TurnedChairCount = turnedCount,
            TotalChairs = totalChairs,
            TimerConfig = timerConfig,
            PresentationRulesSnapshot = currentEvent?.PresentationRules is { } presentationRules
                ? presentationRules with { }
                : null,
            TotalPausedSeconds = Math.Round(_totalPausedSeconds, 2),
            ArchivedAt = endedAt,
            Result = result,
            ApprovalMode = approvalMode,
            Notes = $"Archived via {reason}"
        };

        _roundHistory.Add(round);
        _isCurrentRoundArchived = true;

        return round;
    }

    public IReadOnlyList<Round> GetRoundHistory(string? eventId = null)
    {
        lock (_contextLock)
        {
            return string.IsNullOrWhiteSpace(eventId)
                ? _roundHistory.ToList()
                : _roundHistory.Where(r => r.EventId.Equals(eventId.Trim(), StringComparison.OrdinalIgnoreCase)).ToList();
        }
    }

    public Round? GetRoundById(string roundId)
    {
        if (string.IsNullOrWhiteSpace(roundId)) return null;
        lock (_contextLock)
        {
            return _roundHistory.FirstOrDefault(r => r.Id.Equals(roundId.Trim(), StringComparison.OrdinalIgnoreCase));
        }
    }

    public EventResultsResponseDto? GetEventResults(string eventId)
    {
        if (string.IsNullOrWhiteSpace(eventId)) return null;
        lock (_contextLock)
        {
            var evt = _events.Values.FirstOrDefault(e => e.Id.Equals(eventId.Trim(), StringComparison.OrdinalIgnoreCase));
            if (evt == null) return null;

            var rounds = _roundHistory.Where(r => r.EventId.Equals(evt.Id, StringComparison.OrdinalIgnoreCase)).ToList();
            var projects = _projects.Values.Where(p => p.EventId.Equals(evt.Id, StringComparison.OrdinalIgnoreCase)).ToList();
            return EventRankingEngine.ComputeResults(evt, rounds, projects);
        }
    }

    public Round? GetLastRound()
    {
        lock (_contextLock)
        {
            return _roundHistory.LastOrDefault();
        }
    }

    private double CalculateElapsedSeconds(DateTimeOffset now)
    {
        if (!_pitchStageStartedAt.HasValue)
        {
            return 0.0;
        }

        var referenceTime = _isTimerPaused && _timerPausedAt.HasValue ? _timerPausedAt.Value : now;
        return Math.Max(0.0, (referenceTime - _pitchStageStartedAt.Value).TotalSeconds - _totalPausedSeconds);
    }

    private double CalculateRemainingSeconds(DateTimeOffset now) =>
        _stageDurationSeconds > 0
            ? Math.Max(0.0, _stageDurationSeconds - CalculateElapsedSeconds(now))
            : 0.0;

    public IReadOnlyList<Judge> GetAllJudges(bool includeInactive = false)
    {
        var list = _judges.Values.AsEnumerable();
        if (!includeInactive)
        {
            list = list.Where(j => j.IsActive);
        }
        return list.OrderBy(j => j.Name).ToList();
    }

    public Judge? GetJudgeById(string judgeId)
    {
        if (string.IsNullOrWhiteSpace(judgeId)) return null;
        return _judges.TryGetValue(judgeId.Trim(), out var judge) ? judge : null;
    }

    public Judge AddJudge(Judge judge)
    {
        if (string.IsNullOrWhiteSpace(judge.Id))
        {
            judge.Id = $"judge-{Guid.NewGuid().ToString("N")[..8]}";
        }
        judge.CreatedAt = DateTimeOffset.UtcNow;
        judge.UpdatedAt = DateTimeOffset.UtcNow;
        _judges[judge.Id] = judge;
        return judge;
    }

    public bool UpdateJudge(Judge judge)
    {
        if (string.IsNullOrWhiteSpace(judge.Id) || !_judges.TryGetValue(judge.Id, out var existing))
        {
            return false;
        }

        judge.CreatedAt = existing.CreatedAt;
        judge.UpdatedAt = DateTimeOffset.UtcNow;
        _judges[judge.Id] = judge;
        return true;
    }

    public DeleteJudgeResult DeleteJudge(string judgeId)
    {
        if (string.IsNullOrWhiteSpace(judgeId) || !_judges.TryGetValue(judgeId, out var judge))
        {
            return new DeleteJudgeResult(Success: false, IsAssignedToActiveEvent: false, NotFound: true, ErrorMessage: "Jurado não encontrado.");
        }

        lock (_contextLock)
        {
            if (_currentEventId != null && _eventJury.TryGetValue(_currentEventId, out var activeAssignments))
            {
                if (activeAssignments.Any(a => a.JudgeId.Equals(judgeId, StringComparison.OrdinalIgnoreCase)))
                {
                    return new DeleteJudgeResult(
                        Success: false,
                        IsAssignedToActiveEvent: true,
                        NotFound: false,
                        ErrorMessage: "Não é permitido excluir um jurado que está ocupando uma cadeira no evento ativo da Arena."
                    );
                }
            }
        }

        judge.IsActive = false;
        judge.UpdatedAt = DateTimeOffset.UtcNow;
        _judges.TryRemove(judgeId, out _);

        return new DeleteJudgeResult(Success: true, IsAssignedToActiveEvent: false, NotFound: false);
    }

    public IReadOnlyList<EventJuryAssignment> GetEventJury(string eventId)
    {
        if (string.IsNullOrWhiteSpace(eventId)) return Array.Empty<EventJuryAssignment>();
        var cleanId = eventId.Trim();
        if (!_eventJury.TryGetValue(cleanId, out var assignments))
        {
            return Array.Empty<EventJuryAssignment>();
        }

        return assignments.Select(a => new EventJuryAssignment
        {
            EventId = a.EventId,
            ChairId = a.ChairId,
            JudgeId = a.JudgeId,
            Judge = _judges.TryGetValue(a.JudgeId, out var j) ? j : null,
            AssignedAt = a.AssignedAt
        }).OrderBy(a => a.ChairId).ToList();
    }

    public AssignEventJuryResult AssignEventJury(string eventId, IReadOnlyList<ArenaVoicePocBackend.Domain.DTOs.JuryAssignmentItemDto> assignments)
    {
        if (string.IsNullOrWhiteSpace(eventId))
        {
            return new AssignEventJuryResult(Success: false, ErrorMessage: "ID do evento é obrigatório.");
        }

        var cleanEventId = eventId.Trim();
        if (!_events.ContainsKey(cleanEventId))
        {
            return new AssignEventJuryResult(Success: false, ErrorMessage: "Evento não encontrado.");
        }

        if (assignments == null || assignments.Count == 0)
        {
            _eventJury[cleanEventId] = new List<EventJuryAssignment>();
            return new AssignEventJuryResult(Success: true, Jury: Array.Empty<EventJuryAssignment>());
        }

        if (assignments.Count > 5)
        {
            return new AssignEventJuryResult(Success: false, ErrorMessage: "A banca pode ter no máximo 5 cadeiras alocadas.");
        }

        if (assignments.Any(a => a.ChairId < 1 || a.ChairId > 5))
        {
            return new AssignEventJuryResult(Success: false, ErrorMessage: "ChairId deve estar entre 1 e 5.");
        }

        if (assignments.Select(a => a.ChairId).Distinct().Count() != assignments.Count)
        {
            return new AssignEventJuryResult(Success: false, ErrorMessage: "Não é permitido alocar múltiplos jurados na mesma cadeira.");
        }

        if (assignments.Select(a => a.JudgeId).Distinct().Count() != assignments.Count)
        {
            return new AssignEventJuryResult(Success: false, ErrorMessage: "O mesmo jurado não pode ocupar mais de uma cadeira no mesmo evento.");
        }

        var validAssignments = new List<EventJuryAssignment>();
        foreach (var item in assignments)
        {
            if (!_judges.TryGetValue(item.JudgeId, out var judge) || !judge.IsActive)
            {
                return new AssignEventJuryResult(Success: false, ErrorMessage: $"Jurado com ID '{item.JudgeId}' não encontrado ou inativo.");
            }

            validAssignments.Add(new EventJuryAssignment
            {
                EventId = cleanEventId,
                ChairId = item.ChairId,
                JudgeId = item.JudgeId,
                Judge = judge,
                AssignedAt = DateTimeOffset.UtcNow
            });
        }

        _eventJury[cleanEventId] = validAssignments;
        return new AssignEventJuryResult(Success: true, Jury: validAssignments.OrderBy(a => a.ChairId).ToList());
    }

    private void SeedInitialData()
    {
        var defaultEvent = new Event
        {
            Id = "evt-demo-day-2026",
            Title = "Demo Day Inovação 2026",
            Description = "Apresentação dos projetos finalistas do programa de aceleração e inovação aberta.",
            ScheduledDate = new DateTimeOffset(2026, 10, 30, 19, 0, 0, TimeSpan.FromHours(-3)),
            Status = EventStatus.Active,
            Branding = new BrandingConfig
            {
                PrimaryColor = "#d90429",
                SecondaryColor = "#ffd166",
                LogoUrl = "/branding/event-logo.png",
                Tagline = "O palco onde as melhores ideias conquistam as cadeiras."
            },
            Timers = new TimerConfig
            {
                PitchDurationSeconds = 180,
                QaDurationSeconds = 120,
                VotingDurationSeconds = 30,
                LockoutEnabled = false // Mantém compatibilidade livre para suítes legadas do Marco 1/2
            },
            PresentationRules = PresentationRules.FromLegacyLockout(lockoutEnabled: false)
        };
        _events[defaultEvent.Id] = defaultEvent;
        _currentEventId = defaultEvent.Id;

        // Catálogo e governança de eventos (Milestone 3A & 3C)
        var readyEvent = new Event
        {
            Id = "evt-hackathon-ferrolab",
            Title = "Hackathon FerroLab",
            Description = "Maratona de inovação tecnológica focada em inteligência artificial e automação industrial.",
            ScheduledDate = DateTimeOffset.UtcNow.AddDays(7),
            Status = EventStatus.Ready,
            Branding = new BrandingConfig
            {
                PrimaryColor = "#00b4d8",
                SecondaryColor = "#ffb703",
                LogoUrl = "/samples/ferrolab-logo.png",
                Tagline = "Forjando o futuro da indústria com inteligência artificial."
            },
            Timers = new TimerConfig
            {
                PitchDurationSeconds = 180,
                QaDurationSeconds = 120,
                VotingDurationSeconds = 30,
                LockoutEnabled = true // Evento moderno 3C com Lockout estrito
            },
            PresentationRules = PresentationRules.FromLegacyLockout(lockoutEnabled: true)
        };
        _events[readyEvent.Id] = readyEvent;

        var draftEvent = new Event
        {
            Id = "evt-startup-challenge",
            Title = "Startup Challenge 2027",
            Description = "Competição de novos modelos de negócio e aceleração de venture capital.",
            ScheduledDate = DateTimeOffset.UtcNow.AddDays(21),
            Status = EventStatus.Draft,
            Branding = new BrandingConfig
            {
                PrimaryColor = "#7209b7",
                SecondaryColor = "#4cc9f0",
                LogoUrl = "/samples/challenge-logo.png",
                Tagline = "A próxima geração de unicórnios começa aqui."
            },
            Timers = new TimerConfig
            {
                PitchDurationSeconds = 180,
                QaDurationSeconds = 120,
                VotingDurationSeconds = 30,
                LockoutEnabled = true
            },
            PresentationRules = PresentationRules.FromLegacyLockout(lockoutEnabled: true)
        };
        _events[draftEvent.Id] = draftEvent;

        var archivedEvent = new Event
        {
            Id = "evt-innovation-summit-2025",
            Title = "Innovation Summit 2025",
            Description = "Edição anterior do summit executivo de liderança e pitches corporativos.",
            ScheduledDate = DateTimeOffset.UtcNow.AddDays(-180),
            Status = EventStatus.Archived,
            Branding = new BrandingConfig
            {
                PrimaryColor = "#2b2d42",
                SecondaryColor = "#8d99ae",
                LogoUrl = "/samples/summit-logo.png",
                Tagline = "Histórico oficial dos pitches homologados."
            },
            Timers = new TimerConfig
            {
                PitchDurationSeconds = 180,
                QaDurationSeconds = 120,
                VotingDurationSeconds = 30,
                LockoutEnabled = true
            },
            PresentationRules = PresentationRules.FromLegacyLockout(lockoutEnabled: true)
        };
        _events[archivedEvent.Id] = archivedEvent;

        var projects = new[]
        {
            new Project
            {
                Id = "proj-neurosync-01",
                EventId = defaultEvent.Id,
                Title = "NeuroSync AI",
                PitchLeader = "Dra. Helena Prado",
                Track = "Healthtech",
                Description = "Plataforma de inteligência artificial aplicada à tele-reabilitação neurológica com sensores IoT vestíveis.",
                OrderIndex = 1,
                Status = ProjectStatus.Current,
                PresentationStartedAt = DateTimeOffset.UtcNow,
                Media = new ProjectMedia
                {
                    LogoUrl = "/samples/neurosync-logo.png",
                    CoverImageUrl = "/samples/neurosync-cover.png"
                }
            },
            new Project
            {
                Id = "proj-ecolog-02",
                EventId = defaultEvent.Id,
                Title = "EcoLog",
                PitchLeader = "Lucas Rocha",
                Track = "Sustentabilidade",
                Description = "Rastreabilidade de cadeias de suprimentos verdes com validação de créditos de carbono em tempo real.",
                OrderIndex = 2,
                Status = ProjectStatus.Pending,
                Media = new ProjectMedia
                {
                    LogoUrl = "/samples/ecolog-logo.png",
                    CoverImageUrl = "/samples/ecolog-cover.png"
                }
            },
            new Project
            {
                Id = "proj-finflow-03",
                EventId = defaultEvent.Id,
                Title = "FinFlow",
                PitchLeader = "Ana Beatriz Silva",
                Track = "Fintech",
                Description = "Motor preditivo de liquidez e fluxo de caixa para PMEs via Open Finance e conciliação bancária autônoma.",
                OrderIndex = 3,
                Status = ProjectStatus.Pending,
                Media = new ProjectMedia
                {
                    LogoUrl = "/samples/finflow-logo.png",
                    CoverImageUrl = "/samples/finflow-cover.png"
                }
            },
            new Project
            {
                Id = "proj-agrosmart-04",
                EventId = defaultEvent.Id,
                Title = "AgroSmart",
                PitchLeader = "Rafael Mendes",
                Track = "Agrotech",
                Description = "Monitoramento autônomo de lavouras e irrigação inteligente com sensores de baixa potência e visão computacional.",
                OrderIndex = 4,
                Status = ProjectStatus.Pending,
                Media = new ProjectMedia
                {
                    LogoUrl = "/samples/agrosmart-logo.png",
                    CoverImageUrl = "/samples/agrosmart-cover.png"
                }
            },
            new Project
            {
                Id = "proj-cybershield-05",
                EventId = defaultEvent.Id,
                Title = "CyberShield",
                PitchLeader = "Mariana Costa",
                Track = "Cibersegurança",
                Description = "Detecção proativa de ameaças e resposta automatizada a incidentes para infraestruturas críticas em nuvem.",
                OrderIndex = 5,
                Status = ProjectStatus.Pending,
                Media = new ProjectMedia
                {
                    LogoUrl = "/samples/cybershield-logo.png",
                    CoverImageUrl = "/samples/cybershield-cover.png"
                }
            }
        };

        foreach (var project in projects)
        {
            _projects[project.Id] = project;
        }

        _currentProjectId = "proj-neurosync-01";

        // Seed: Catálogo Global de Jurados (Milestone 3E)
        var judges = new[]
        {
            new Judge
            {
                Id = "judge-camila-01",
                Name = "Camila Farani",
                Company = "G2 Capital",
                Role = "Shark Investor & Chairwoman",
                AvatarUrl = "",
                Bio = "Investidora-anjo, fundadora da G2 Capital e referência nacional em venture capital e aceleração.",
                Expertise = new[] { "Venture Capital", "SaaS", "Fintech" },
                SocialUrl = "https://linkedin.com/in/camilafarani",
                Email = "camila@g2capital.com.br",
                IsActive = true,
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow
            },
            new Judge
            {
                Id = "judge-kepler-02",
                Name = "João Kepler",
                Company = "Bossanova Investimentos",
                Role = "Managing Partner",
                AvatarUrl = "",
                Bio = "Referência em investimento-anjo e startups early stage na América Latina, autor e conselheiro.",
                Expertise = new[] { "Early Stage", "Anjo", "Growth" },
                SocialUrl = "https://linkedin.com/in/joaokepler",
                Email = "kepler@bossanova.com.br",
                IsActive = true,
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow
            },
            new Judge
            {
                Id = "judge-paula-03",
                Name = "Paula Bellizia",
                Company = "Global Tech Ventures",
                Role = "VP de Operações LatAm",
                AvatarUrl = "",
                Bio = "Líder executiva com trajetória destacada na expansão global de plataformas de tecnologia.",
                Expertise = new[] { "Operações", "Tech", "Escala" },
                SocialUrl = "https://linkedin.com/in/paulabellizia",
                Email = "paula@gtv.com",
                IsActive = true,
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow
            },
            new Judge
            {
                Id = "judge-carlos-04",
                Name = "Carlos Wizard",
                Company = "Sforza Holding",
                Role = "Fundador & Investor",
                AvatarUrl = "",
                Bio = "Empreendedor serial e investidor de private equity com foco em modelos de escala e canais.",
                Expertise = new[] { "Franquias", "Consumo", "M&A" },
                SocialUrl = "https://linkedin.com/in/carloswizardmartins",
                Email = "carlos@sforza.com.br",
                IsActive = true,
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow
            },
            new Judge
            {
                Id = "judge-marina-05",
                Name = "Marina Silva Rocha",
                Company = "InovAtiva Ventures",
                Role = "Diretora de Inovação Aberta",
                AvatarUrl = "",
                Bio = "Especialista em corporate venture e conexão de ecossistemas de impacto sustentável e IA.",
                Expertise = new[] { "ESG", "GovTech", "Open Innovation" },
                SocialUrl = "https://linkedin.com/in/marinarochainov",
                Email = "marina@inovativalab.org",
                IsActive = true,
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow
            }
        };

        foreach (var judge in judges)
        {
            _judges[judge.Id] = judge;
        }

        // Alocação da Banca Oficial do Evento Ativo (Cadeiras 1 a 5)
        _eventJury[defaultEvent.Id] = new List<EventJuryAssignment>
        {
            new() { EventId = defaultEvent.Id, ChairId = 1, JudgeId = "judge-camila-01", Judge = judges[0], AssignedAt = DateTimeOffset.UtcNow },
            new() { EventId = defaultEvent.Id, ChairId = 2, JudgeId = "judge-kepler-02", Judge = judges[1], AssignedAt = DateTimeOffset.UtcNow },
            new() { EventId = defaultEvent.Id, ChairId = 3, JudgeId = "judge-paula-03", Judge = judges[2], AssignedAt = DateTimeOffset.UtcNow },
            new() { EventId = defaultEvent.Id, ChairId = 4, JudgeId = "judge-carlos-04", Judge = judges[3], AssignedAt = DateTimeOffset.UtcNow },
            new() { EventId = defaultEvent.Id, ChairId = 5, JudgeId = "judge-marina-05", Judge = judges[4], AssignedAt = DateTimeOffset.UtcNow }
        };

        _lastUpdated = DateTimeOffset.UtcNow;
    }
}
