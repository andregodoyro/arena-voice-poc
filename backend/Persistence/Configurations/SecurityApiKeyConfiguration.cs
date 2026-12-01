using ArenaVoicePocBackend.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace ArenaVoicePocBackend.Persistence.Configurations;

public class SecurityApiKeyConfiguration : IEntityTypeConfiguration<SecurityApiKey>
{
    public void Configure(EntityTypeBuilder<SecurityApiKey> builder)
    {
        builder.ToTable("security_api_keys");
        builder.HasKey(k => k.Id);
        builder.Property(k => k.Id).HasColumnName("id").HasMaxLength(64);
        builder.Property(k => k.Label).HasColumnName("label").HasMaxLength(100).IsRequired();
        builder.Property(k => k.KeyHash).HasColumnName("key_hash").HasMaxLength(128).IsRequired();
        builder.Property(k => k.KeyHint).HasColumnName("key_hint").HasMaxLength(32).IsRequired();
        builder.Property(k => k.IsActive).HasColumnName("is_active").IsRequired().HasDefaultValue(true);
        builder.Property(k => k.IsGracePrevious).HasColumnName("is_grace_previous").IsRequired().HasDefaultValue(false);
        builder.Property(k => k.IsRevoked).HasColumnName("is_revoked").IsRequired().HasDefaultValue(false);
        builder.Property(k => k.CreatedAt).HasColumnName("created_at").IsRequired();
        builder.Property(k => k.RotatedAt).HasColumnName("rotated_at");
        builder.Property(k => k.RevokedAt).HasColumnName("revoked_at");
        builder.Property(k => k.CreatedBy).HasColumnName("created_by").HasMaxLength(120).IsRequired();

        builder.HasIndex(k => k.KeyHash).IsUnique().HasDatabaseName("idx_security_api_keys_hash");
        builder.HasIndex(k => k.IsActive).HasDatabaseName("idx_security_api_keys_active");
    }
}
