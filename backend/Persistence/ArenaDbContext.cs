using ArenaVoicePocBackend.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace ArenaVoicePocBackend.Persistence;

public class ArenaDbContext : DbContext
{
    public ArenaDbContext(DbContextOptions<ArenaDbContext> options)
        : base(options)
    {
    }

    public DbSet<Event> Events => Set<Event>();
    public DbSet<Project> Projects => Set<Project>();
    public DbSet<Judge> Judges => Set<Judge>();
    public DbSet<EventJuryAssignment> EventJuryAssignments => Set<EventJuryAssignment>();
    public DbSet<Round> RoundHistoryEntries => Set<Round>();
    public DbSet<ActiveSessionState> ActiveSessionState => Set<ActiveSessionState>();
    public DbSet<AuditEvent> AuditEvents => Set<AuditEvent>();
    public DbSet<User> Users => Set<User>();
    public DbSet<SoundLibraryItem> SoundLibrary => Set<SoundLibraryItem>();
    public DbSet<SoundEventMapping> SoundEventMappings => Set<SoundEventMapping>();
    public DbSet<DeviceRegistration> DeviceRegistrations => Set<DeviceRegistration>();
    public DbSet<SecurityApiKey> SecurityApiKeys => Set<SecurityApiKey>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        // Aplica todas as configurações de IEntityTypeConfiguration<T> registradas no assembly
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(ArenaDbContext).Assembly);
    }
}
