using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;

namespace ArenaVoicePocBackend.Services;

/// <summary>
/// Serviço mDNS / DNS-SD em .NET puro (RFC 6762 / RFC 6763) para Local Show Mode (ADR-029).
/// Anuncia `arena-voice.local` e `_arena-voice._tcp.local` na sub-rede LAN (UDP 5353).
/// Totalmente tolerante a falhas: nunca derruba o backend caso a porta 5353 esteja ocupada ou bloqueada.
/// </summary>
public sealed class MdnsAdvertiserService : BackgroundService
{
    private const int MdnsPort = 5353;
    private static readonly IPAddress MulticastAddr = IPAddress.Parse("224.0.0.251");
    private const string HostnameFqdn = "arena-voice.local";
    private const string ServiceTypeFqdn = "_arena-voice._tcp.local";
    private const string ServiceInstanceFqdn = "ArenaVoice._arena-voice._tcp.local";

    private readonly ILogger<MdnsAdvertiserService> _logger;
    private readonly int _httpPort;
    private readonly string _showMode;

    public bool IsActive { get; private set; }
    public string? LastError { get; private set; }

    public MdnsAdvertiserService(ILogger<MdnsAdvertiserService> logger, IConfiguration configuration)
    {
        _logger = logger;
        var portEnv = Environment.GetEnvironmentVariable("PORT") ?? Environment.GetEnvironmentVariable("BACKEND_PORT");
        _httpPort = int.TryParse(portEnv, out var p) ? p : 5000;
        _showMode = (Environment.GetEnvironmentVariable("ARENA_SHOW_MODE")
                  ?? configuration["LocalShow:ShowMode"]
                  ?? "cloud").Trim().ToLowerInvariant();
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        UdpClient? udp = null;
        try
        {
            udp = new UdpClient();
            udp.Client.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
            udp.Client.Bind(new IPEndPoint(IPAddress.Any, MdnsPort));
            udp.JoinMulticastGroup(MulticastAddr);

            IsActive = true;
            _logger.LogInformation(
                "[mDNS] Anunciando '{Host}' e serviço '{Svc}' na porta {Port} (mode={Mode}).",
                HostnameFqdn, ServiceTypeFqdn, _httpPort, _showMode);

            // Anúncio proativo inicial (2x com pequeno intervalo)
            await BroadcastAnnouncementsAsync(udp);
            await Task.Delay(1000, stoppingToken);
            await BroadcastAnnouncementsAsync(udp);

            var lastPeriodicBroadcast = DateTimeOffset.UtcNow;

            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
                    timeoutCts.CancelAfter(TimeSpan.FromSeconds(30));

                    var result = await udp.ReceiveAsync(timeoutCts.Token);
                    HandleIncomingQuery(udp, result.Buffer);
                }
                catch (OperationCanceledException) when (!stoppingToken.IsCancellationRequested)
                {
                    // Intervalo periódico — envia novo anúncio na LAN
                }

                if (DateTimeOffset.UtcNow - lastPeriodicBroadcast >= TimeSpan.FromSeconds(45))
                {
                    await BroadcastAnnouncementsAsync(udp);
                    lastPeriodicBroadcast = DateTimeOffset.UtcNow;
                }
            }
        }
        catch (OperationCanceledException)
        {
            // Shutdown normal
        }
        catch (Exception ex)
        {
            IsActive = false;
            LastError = ex.Message;
            _logger.LogWarning(
                "[mDNS] Responder UDP 5353 não iniciado ({Reason}). Backend continua operacional via IP/Fallback.",
                ex.Message);
        }
        finally
        {
            try { udp?.DropMulticastGroup(MulticastAddr); } catch { }
            udp?.Dispose();
        }
    }

    private void HandleIncomingQuery(UdpClient udp, byte[] packet)
    {
        if (packet.Length < 12) return;

        ushort flags = (ushort)((packet[2] << 8) | packet[3]);
        bool isQuery = (flags & 0x8000) == 0;
        if (!isQuery) return;

        ushort qdCount = (ushort)((packet[4] << 8) | packet[5]);
        if (qdCount == 0) return;

        int offset = 12;
        bool asksHost = false;
        bool asksService = false;

        for (int i = 0; i < qdCount && offset < packet.Length; i++)
        {
            var qname = ReadDnsName(packet, ref offset);
            if (offset + 4 > packet.Length) break;
            ushort qtype = (ushort)((packet[offset] << 8) | packet[offset + 1]);
            offset += 4; // qtype + qclass

            if (qname.Equals(HostnameFqdn, StringComparison.OrdinalIgnoreCase) && (qtype == 1 || qtype == 255))
            {
                asksHost = true;
            }
            else if (qname.Equals(ServiceTypeFqdn, StringComparison.OrdinalIgnoreCase)
                  || qname.Equals(ServiceInstanceFqdn, StringComparison.OrdinalIgnoreCase))
            {
                asksService = true;
            }
        }

        if (!asksHost && !asksService) return;

        foreach (var ip in GetPreferredLanIPv4Addresses())
        {
            if (asksHost)
            {
                var resp = BuildARecordResponse(ip);
                udp.Send(resp, resp.Length, new IPEndPoint(MulticastAddr, MdnsPort));
            }
            if (asksService)
            {
                var svcResp = BuildServiceResponse(ip);
                udp.Send(svcResp, svcResp.Length, new IPEndPoint(MulticastAddr, MdnsPort));
            }
        }
    }

    private async Task BroadcastAnnouncementsAsync(UdpClient udp)
    {
        var multicastEndpoint = new IPEndPoint(MulticastAddr, MdnsPort);
        foreach (var ip in GetPreferredLanIPv4Addresses())
        {
            try
            {
                var aResp = BuildARecordResponse(ip);
                await udp.SendAsync(aResp, aResp.Length, multicastEndpoint);

                var svcResp = BuildServiceResponse(ip);
                await udp.SendAsync(svcResp, svcResp.Length, multicastEndpoint);
            }
            catch { }
        }
    }

    public static List<IPAddress> GetPreferredLanIPv4Addresses()
    {
        var preferred = new List<(int Score, IPAddress Ip)>();
        try
        {
            foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (ni.OperationalStatus != OperationalStatus.Up) continue;
                if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;

                var desc = $"{ni.Name} {ni.Description}".ToLowerInvariant();
                var isVirtual = desc.Contains("vethernet") || desc.Contains("hyper-v") || desc.Contains("wsl") ||
                                desc.Contains("virtualbox") || desc.Contains("vmware") || desc.Contains("docker") ||
                                desc.Contains("tailscale") || desc.Contains("zerotier") || desc.Contains("vpn");

                int baseScore = ni.NetworkInterfaceType switch
                {
                    NetworkInterfaceType.Wireless80211 => 100,
                    NetworkInterfaceType.Ethernet => 80,
                    _ => 20
                };
                if (isVirtual) baseScore -= 70;

                foreach (var ua in ni.GetIPProperties().UnicastAddresses)
                {
                    if (ua.Address.AddressFamily != AddressFamily.InterNetwork || IPAddress.IsLoopback(ua.Address))
                        continue;

                    var bytes = ua.Address.GetAddressBytes();
                    // Ignora APIPA / link-local (169.254.x.x)
                    if (bytes[0] == 169 && bytes[1] == 254)
                        continue;

                    var rfc1918Bonus = (bytes[0] == 192 && bytes[1] == 168) || bytes[0] == 10 ||
                                       (bytes[0] == 172 && bytes[1] >= 16 && bytes[1] <= 31) ? 20 : 0;

                    preferred.Add((baseScore + rfc1918Bonus, ua.Address));
                }
            }
        }
        catch { }

        var ordered = preferred
            .OrderByDescending(x => x.Score)
            .Select(x => x.Ip)
            .Distinct()
            .ToList();

        if (ordered.Count == 0)
        {
            ordered.Add(IPAddress.Loopback);
        }

        return ordered;
    }

    private static byte[] BuildARecordResponse(IPAddress ipv4)
    {
        using var ms = new MemoryStream();
        // DNS Header: ID=0, Flags=0x8400 (Response, Authoritative), QD=0, AN=1, NS=0, AR=0
        WriteUInt16(ms, 0x0000);
        WriteUInt16(ms, 0x8400);
        WriteUInt16(ms, 0);
        WriteUInt16(ms, 1);
        WriteUInt16(ms, 0);
        WriteUInt16(ms, 0);

        WriteARecord(ms, HostnameFqdn, ipv4, 120);
        return ms.ToArray();
    }

    private byte[] BuildServiceResponse(IPAddress ipv4)
    {
        using var ms = new MemoryStream();
        // DNS Header: Response Authoritative, 4 answers (PTR, SRV, TXT, A)
        WriteUInt16(ms, 0x0000);
        WriteUInt16(ms, 0x8400);
        WriteUInt16(ms, 0);
        WriteUInt16(ms, 4);
        WriteUInt16(ms, 0);
        WriteUInt16(ms, 0);

        // 1. PTR: _arena-voice._tcp.local -> ArenaVoice._arena-voice._tcp.local
        WriteDnsName(ms, ServiceTypeFqdn);
        WriteUInt16(ms, 12); // PTR
        WriteUInt16(ms, 0x0001);
        WriteUInt32(ms, 120);
        var ptrData = EncodeDnsNameBytes(ServiceInstanceFqdn);
        WriteUInt16(ms, (ushort)ptrData.Length);
        ms.Write(ptrData);

        // 2. SRV: ArenaVoice._arena-voice._tcp.local -> arena-voice.local:_httpPort
        WriteDnsName(ms, ServiceInstanceFqdn);
        WriteUInt16(ms, 33); // SRV
        WriteUInt16(ms, 0x8001); // Cache-flush
        WriteUInt32(ms, 120);
        var targetBytes = EncodeDnsNameBytes(HostnameFqdn);
        WriteUInt16(ms, (ushort)(6 + targetBytes.Length));
        WriteUInt16(ms, 0); // Priority
        WriteUInt16(ms, 0); // Weight
        WriteUInt16(ms, (ushort)_httpPort);
        ms.Write(targetBytes);

        // 3. TXT: path=/health;mode=...
        WriteDnsName(ms, ServiceInstanceFqdn);
        WriteUInt16(ms, 16); // TXT
        WriteUInt16(ms, 0x8001);
        WriteUInt32(ms, 120);
        var txt1 = Encoding.ASCII.GetBytes($"mode={_showMode}");
        var txt2 = Encoding.ASCII.GetBytes("path=/health");
        WriteUInt16(ms, (ushort)(txt1.Length + txt2.Length + 2));
        ms.WriteByte((byte)txt1.Length);
        ms.Write(txt1);
        ms.WriteByte((byte)txt2.Length);
        ms.Write(txt2);

        // 4. A: arena-voice.local -> IPv4
        WriteARecord(ms, HostnameFqdn, ipv4, 120);

        return ms.ToArray();
    }

    private static void WriteARecord(MemoryStream ms, string name, IPAddress ipv4, uint ttl)
    {
        WriteDnsName(ms, name);
        WriteUInt16(ms, 1);      // Type A
        WriteUInt16(ms, 0x8001); // Class IN + Cache-flush
        WriteUInt32(ms, ttl);
        WriteUInt16(ms, 4);
        ms.Write(ipv4.GetAddressBytes(), 0, 4);
    }

    private static byte[] EncodeDnsNameBytes(string name)
    {
        using var tmp = new MemoryStream();
        WriteDnsName(tmp, name);
        return tmp.ToArray();
    }

    private static void WriteDnsName(MemoryStream ms, string name)
    {
        foreach (var label in name.Split('.', StringSplitOptions.RemoveEmptyEntries))
        {
            var bytes = Encoding.ASCII.GetBytes(label);
            ms.WriteByte((byte)bytes.Length);
            ms.Write(bytes, 0, bytes.Length);
        }
        ms.WriteByte(0);
    }

    private static string ReadDnsName(byte[] packet, ref int offset)
    {
        var parts = new List<string>();
        int safety = 0;
        while (offset < packet.Length && safety++ < 64)
        {
            byte len = packet[offset];
            if (len == 0)
            {
                offset++;
                break;
            }
            if ((len & 0xC0) == 0xC0)
            {
                // Compression pointer — skip
                offset += 2;
                break;
            }
            offset++;
            if (offset + len > packet.Length) break;
            parts.Add(Encoding.ASCII.GetString(packet, offset, len));
            offset += len;
        }
        return string.Join('.', parts);
    }

    private static void WriteUInt16(MemoryStream ms, ushort val)
    {
        ms.WriteByte((byte)(val >> 8));
        ms.WriteByte((byte)(val & 0xFF));
    }

    private static void WriteUInt32(MemoryStream ms, uint val)
    {
        ms.WriteByte((byte)((val >> 24) & 0xFF));
        ms.WriteByte((byte)((val >> 16) & 0xFF));
        ms.WriteByte((byte)((val >> 8) & 0xFF));
        ms.WriteByte((byte)(val & 0xFF));
    }
}
