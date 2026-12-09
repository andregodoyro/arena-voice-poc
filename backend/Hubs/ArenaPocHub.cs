using ArenaVoicePocBackend.Domain.DTOs;
using Microsoft.AspNetCore.SignalR;

namespace ArenaVoicePocBackend.Hubs;

/// <summary>
/// Hub SignalR para propagação de eventos do jogo/hardware e controle remoto de câmera em tempo real.
/// </summary>
public class ArenaPocHub : Hub
{
    public override async Task OnConnectedAsync()
    {
        Console.WriteLine($"[SignalR] Cliente conectado: {Context.ConnectionId}");
        await base.OnConnectedAsync();
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        Console.WriteLine($"[SignalR] Cliente desconectado: {Context.ConnectionId}");
        await base.OnDisconnectedAsync(exception);
    }

    /// <summary>
    /// Propaga pose de câmera do modo Stand-by em tempo real (Operador -> SignalR -> Stage)
    /// sem persistir movimentos transitórios no banco de dados.
    /// </summary>
    public async Task SendStandbyCameraPose(StandbyCameraPoseDto pose)
    {
        var clamped = StandbyCameraBounds.Clamp(pose);
        await Clients.All.SendAsync("StandbyCameraUpdated", clamped);
    }

    public async Task SendMediaCommand(MediaCommandDto command)
    {
        var normalized = command with
        {
            Action = (command.Action ?? string.Empty).Trim().ToUpperInvariant(),
            Source = string.IsNullOrWhiteSpace(command.Source) ? "operator" : command.Source,
            Timestamp = command.Timestamp ?? DateTimeOffset.UtcNow
        };
        await Clients.All.SendAsync("MediaCommandUpdated", normalized);
    }

    public async Task SendMediaStatus(MediaStatusDto status)
    {
        var normalized = status with
        {
            Origin = string.IsNullOrWhiteSpace(status.Origin) ? "stage" : status.Origin,
            Timestamp = status.Timestamp ?? DateTimeOffset.UtcNow
        };
        await Clients.All.SendAsync("MediaStatusUpdated", normalized);
    }
}
