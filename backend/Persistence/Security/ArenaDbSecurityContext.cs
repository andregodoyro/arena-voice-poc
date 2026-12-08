namespace ArenaVoicePocBackend.Persistence.Security;

public sealed record DbSecurityPrincipal(string Role, string UserId)
{
    public static readonly DbSecurityPrincipal Anonymous = new("Anonymous", string.Empty);
}

/// <summary>
/// Contexto de segurança por fluxo assíncrono (AsyncLocal) propagado para o PostgreSQL via SET LOCAL.
/// </summary>
public static class ArenaDbSecurityContext
{
    private static readonly AsyncLocal<DbSecurityPrincipal?> CurrentPrincipal = new();

    public static DbSecurityPrincipal Current => CurrentPrincipal.Value ?? DbSecurityPrincipal.Anonymous;

    public static IDisposable BeginScope(string role, string? userId = null)
    {
        var previous = CurrentPrincipal.Value;
        var normalizedRole = NormalizeRole(role);
        var sanitizedUserId = SanitizeUserId(userId);
        CurrentPrincipal.Value = new DbSecurityPrincipal(normalizedRole, sanitizedUserId);
        return new ScopeHandle(previous);
    }

    public static IDisposable BeginSystemAuth() => BeginScope("SystemAuth", "system");

    private static string NormalizeRole(string? role)
    {
        return role?.Trim() switch
        {
            "Admin" => "Admin",
            "Operator" => "Operator",
            "Viewer" => "Viewer",
            "Device" => "Device",
            "SystemAuth" => "SystemAuth",
            _ => "Anonymous"
        };
    }

    private static string SanitizeUserId(string? userId)
    {
        if (string.IsNullOrWhiteSpace(userId)) return string.Empty;
        var trimmed = userId.Trim();
        // Aceita apenas caracteres seguros de ID para evitar qualquer risco em SET LOCAL
        return new string(trimmed.Where(c => char.IsLetterOrDigit(c) || c == '-' || c == '_' || c == ':' || c == '.').Take(64).ToArray());
    }

    private sealed class ScopeHandle : IDisposable
    {
        private readonly DbSecurityPrincipal? _previous;
        private bool _disposed;

        public ScopeHandle(DbSecurityPrincipal? previous) => _previous = previous;

        public void Dispose()
        {
            if (_disposed) return;
            _disposed = true;
            CurrentPrincipal.Value = _previous;
        }
    }
}
