using ArenaVoicePocBackend.Hubs;
using Microsoft.AspNetCore.SignalR;

namespace ArenaVoicePocBackend.Services;

/// <summary>
/// Worker em background que executa transições agendadas de Standby
/// (ActivationDelaySeconds / MinimumHoldSeconds) de forma centralizada e autoritativa no servidor.
/// </summary>
public class ExperienceSchedulerWorker : BackgroundService
{
    private readonly IArenaProjectStore _store;
    private readonly IHubContext<ArenaPocHub> _hubContext;
    private readonly ILogger<ExperienceSchedulerWorker> _logger;

    public ExperienceSchedulerWorker(
        IArenaProjectStore store,
        IHubContext<ArenaPocHub> hubContext,
        ILogger<ExperienceSchedulerWorker> logger)
    {
        _store = store;
        _hubContext = hubContext;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(500));
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                var result = _store.ProcessPendingExperienceTransition();
                if (result != null && result.Changed)
                {
                    _logger.LogInformation(
                        "[ExperienceScheduler] Transição autoritativa executada -> {ExperienceId} (motivo={Reason})",
                        result.State.ActiveExperienceId,
                        result.TriggerReason ?? "Timer");

                    await _hubContext.Clients.All.SendAsync(
                        "ExperienceChanged",
                        new
                        {
                            experience = result.State,
                            reason = result.TriggerReason ?? "ScheduledTimer",
                            timestamp = DateTimeOffset.UtcNow,
                        },
                        stoppingToken);
                }
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "[ExperienceScheduler] Erro ao processar transição pendente.");
            }

            try
            {
                await timer.WaitForNextTickAsync(stoppingToken);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }
}
