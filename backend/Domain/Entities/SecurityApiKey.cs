namespace ArenaVoicePocBackend.Domain.Entities;

/// <summary>
/// Registro hash-only de chaves Device API Key para rotação controlada e revogação sem exposição de secrets (P2).
/// </summary>
public class SecurityApiKey
{
    public string Id { get; set; } = $"key-{Guid.NewGuid():N}"[..20];
    public string Label { get; set; } = "Chave ESP32";
    public string KeyHash { get; set; } = string.Empty;
    public string KeyHint { get; set; } = string.Empty;
    public bool IsActive { get; set; } = true;
    public bool IsGracePrevious { get; set; } = false;
    public bool IsRevoked { get; set; } = false;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? RotatedAt { get; set; }
    public DateTimeOffset? RevokedAt { get; set; }
    public string CreatedBy { get; set; } = "System";
}
