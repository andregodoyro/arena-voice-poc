using System.Security.Cryptography;
using System.Text;

namespace ArenaVoicePocBackend.Services;

public static class RoundIdentity
{
    public static string Create(string eventId, string projectId, DateTimeOffset sessionVersion)
    {
        var microsecondTicks = sessionVersion.UtcDateTime.Ticks / 10 * 10;
        var identity = $"{eventId}\n{projectId}\n{microsecondTicks}";
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(identity));
        return Convert.ToHexString(hash.AsSpan(0, 16)).ToLowerInvariant();
    }
}
