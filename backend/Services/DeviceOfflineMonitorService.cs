using ArenaVoicePocBackend.Hubs;
using Microsoft.AspNetCore.SignalR;

namespace ArenaVoicePocBackend.Services;

/// <summary>
/// Background service que verifica dispositivos offline a cada 15 segundos
/// e emite notificações SignalR para o Operator Cockpit (ADR-029).
/// </summary>
public class DeviceOfflineMonitorService : BackgroundService
{
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly IHubContext<ArenaPocHub> _hub;
    private readonly ILogger<DeviceOfflineMonitorService> _logger;
    private static readonly TimeSpan OfflineThreshold = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan CheckInterval = TimeSpan.FromSeconds(15);

    public DeviceOfflineMonitorService(
        IServiceScopeFactory scopeFactory,
        IHubContext<ArenaPocHub> hub,
        ILogger<DeviceOfflineMonitorService> logger)
    {
        _scopeFactory = scopeFactory;
        _hub = hub;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await Task.Delay(CheckInterval, stoppingToken);
                using var scope = _scopeFactory.CreateScope();
                var svc = scope.ServiceProvider.GetService<IDeviceRegistryService>();
                if (svc is null) continue;

                using var _ = ArenaVoicePocBackend.Persistence.Security.ArenaDbSecurityContext.BeginSystemAuth();
                var newlyOffline = await svc.MarkOfflineIfStaleAsync(OfflineThreshold, stoppingToken);
                foreach (var d in newlyOffline)
                {
                    await _hub.Clients.All.SendAsync("DeviceStatusChanged", new
                    {
                        chairId = d.ChairId,
                        deviceTag = d.DeviceTag,
                        macAddress = d.MacAddress,
                        status = d.Status,
                        timestamp = DateTimeOffset.UtcNow
                    }, stoppingToken);

                    await _hub.Clients.All.SendAsync("DeviceDisconnected", new
                    {
                        chairId = d.ChairId,
                        deviceTag = d.DeviceTag,
                        macAddress = d.MacAddress,
                        lastSeenAt = d.LastSeenAt,
                        timestamp = DateTimeOffset.UtcNow
                    }, stoppingToken);
                }

                if (newlyOffline.Count > 0)
                {
                    var devices = await svc.GetAllDevicesAsync(stoppingToken);
                    await _hub.Clients.All.SendAsync("DeviceStatusUpdated", devices, stoppingToken);
                }
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "[DeviceOfflineMonitor] Erro no ciclo de verificação offline.");
            }
        }
    }
}
