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
}
