using ArenaVoicePocBackend.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace ArenaVoicePocBackend.Persistence.Configurations;

public class DeviceRegistrationConfiguration : IEntityTypeConfiguration<DeviceRegistration>
{
    public void Configure(EntityTypeBuilder<DeviceRegistration> builder)
    {
        builder.ToTable("device_registrations");
        builder.HasKey(d => d.Id);
        builder.Property(d => d.Id).HasMaxLength(36);
        builder.Property(d => d.ChairId).IsRequired();
        builder.Property(d => d.MacAddress).HasMaxLength(17).IsRequired();
        builder.Property(d => d.DeviceTag).HasMaxLength(50);
        builder.Property(d => d.FirmwareVersion).HasMaxLength(20);
        builder.Property(d => d.HardwareRevision).HasMaxLength(50);
        builder.Property(d => d.Status).HasMaxLength(20).HasDefaultValue("PENDING");
        builder.Property(d => d.AuthStatus).HasMaxLength(30).HasDefaultValue("PENDING");
        builder.Property(d => d.IsRevoked).IsRequired().HasDefaultValue(false);
        builder.Property(d => d.Notes).HasMaxLength(250);
        builder.Property(d => d.IpAddress).HasMaxLength(45);
        builder.HasIndex(d => d.MacAddress).IsUnique();
        builder.HasIndex(d => d.ChairId);
    }
}
