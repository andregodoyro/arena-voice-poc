using ArenaVoicePocBackend.Domain.Entities;
using ArenaVoicePocBackend.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace ArenaVoicePocBackend.Persistence.Configurations;

public class ActiveSessionStateConfiguration : IEntityTypeConfiguration<ActiveSessionState>
{
    public void Configure(EntityTypeBuilder<ActiveSessionState> builder)
    {
        builder.ToTable("active_session_state", t =>
        {
            t.HasCheckConstraint("ck_singleton_id", "singleton_id = 1");
            t.HasCheckConstraint("ck_pitch_stage", "pitch_stage BETWEEN 0 AND 5");
        });

        // Chave primária singleton (garante no máximo 1 linha na tabela de sessão)
        builder.HasKey(s => s.SingletonId);
        builder.Property(s => s.SingletonId).HasColumnName("singleton_id").HasDefaultValue(1);

        builder.Property(s => s.CurrentEventId).HasColumnName("current_event_id").HasMaxLength(64);
        builder.Property(s => s.CurrentProjectId).HasColumnName("current_project_id").HasMaxLength(64);

        builder.Property(s => s.PitchStage).HasColumnName("pitch_stage").HasConversion<int>().IsRequired();
        builder.Property(s => s.PitchStageStartedAt).HasColumnName("pitch_stage_started_at");
        builder.Property(s => s.CurrentStageDurationSeconds).HasColumnName("current_stage_duration_seconds").IsRequired();
        builder.Property(s => s.IsPaused).HasColumnName("is_paused").IsRequired();
        builder.Property(s => s.PausedAt).HasColumnName("paused_at");
        builder.Property(s => s.TotalPausedSeconds).HasColumnName("total_paused_seconds").IsRequired();
        builder.Property(s => s.PitchSequence).HasColumnName("pitch_sequence").IsRequired().HasDefaultValue(0L);

        // PostgreSQL Array nativo (int[]) para as cadeiras físicas ativas (Milestone 4B)
        builder.Property(s => s.TurnedChairs)
            .HasColumnName("turned_chairs")
            .HasColumnType("int[]")
            .HasDefaultValue(Array.Empty<int>())
            .IsRequired();

        // Metadados operacionais de Crash Recovery (Milestone 4B)
        builder.Property(s => s.RecoveredFromCrash)
            .HasColumnName("recovered_from_crash")
            .HasDefaultValue(false)
            .IsRequired();

        builder.Property(s => s.InterruptedStage)
            .HasColumnName("interrupted_stage")
            .HasConversion<int?>();

        builder.Property(s => s.RecoveredAt)
            .HasColumnName("recovered_at");

        // Metadados operacionais de auditoria de checkpoint (Milestone 4B)
        builder.Property(s => s.LastCheckpointAt)
            .HasColumnName("last_checkpoint_at");

        builder.Property(s => s.ActiveExperienceId)
            .HasColumnName("active_experience_id")
            .HasMaxLength(64)
            .HasDefaultValue("live-show")
            .IsRequired();

        builder.Property(s => s.ExperienceControlMode)
            .HasColumnName("experience_control_mode")
            .HasMaxLength(16)
            .HasDefaultValue("manual")
            .IsRequired();

        builder.Property(s => s.StandbyPreset)
            .HasColumnName("standby_preset")
            .HasMaxLength(32)
            .HasDefaultValue("welcome")
            .IsRequired();

        builder.Property(s => s.StandbyHeadline)
            .HasColumnName("standby_headline")
            .HasMaxLength(160)
            .HasDefaultValue("BEM-VINDO À ARENA VOICE")
            .IsRequired();

        builder.Property(s => s.StandbySubtext)
            .HasColumnName("standby_subtext")
            .HasMaxLength(300)
            .HasDefaultValue("As apresentações ao vivo começarão em instantes.")
            .IsRequired();

        builder.Property(s => s.ExperiencePolicyJson)
            .HasColumnName("experience_policy_json")
            .HasColumnType("text")
            .HasDefaultValue("{}")
            .IsRequired();

        builder.Property(s => s.LastUpdated).HasColumnName("last_updated").IsRequired();

        // Foreign keys opcionais apontando para evento e projeto atuais (ON DELETE SET NULL)
        builder.HasOne<Event>()
            .WithMany()
            .HasForeignKey(s => s.CurrentEventId)
            .OnDelete(DeleteBehavior.SetNull);

        builder.HasOne<Project>()
            .WithMany()
            .HasForeignKey(s => s.CurrentProjectId)
            .OnDelete(DeleteBehavior.SetNull);
    }
}
