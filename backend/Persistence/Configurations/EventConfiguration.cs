using ArenaVoicePocBackend.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace ArenaVoicePocBackend.Persistence.Configurations;

public class EventConfiguration : IEntityTypeConfiguration<Event>
{
    public void Configure(EntityTypeBuilder<Event> builder)
    {
        builder.ToTable("events", t =>
        {
            t.HasCheckConstraint("ck_event_status", "status BETWEEN 0 AND 4");
        });

        builder.HasKey(e => e.Id);
        builder.Property(e => e.Id).HasColumnName("id").HasMaxLength(64);

        builder.Property(e => e.Title).HasColumnName("title").HasMaxLength(200).IsRequired();
        builder.Property(e => e.Description).HasColumnName("description").HasColumnType("text").IsRequired();
        builder.Property(e => e.ScheduledDate).HasColumnName("scheduled_date").IsRequired();
        builder.Property(e => e.Status).HasColumnName("status").HasConversion<int>().IsRequired();
        builder.Property(e => e.CreatedAt).HasColumnName("created_at").IsRequired();
        builder.Property(e => e.UpdatedAt).HasColumnName("updated_at").IsRequired();

        // Owned Type: BrandingConfig
        builder.OwnsOne(e => e.Branding, b =>
        {
            b.Property(p => p.PrimaryColor).HasColumnName("primary_color").HasMaxLength(9).IsRequired();
            b.Property(p => p.SecondaryColor).HasColumnName("secondary_color").HasMaxLength(9).IsRequired();
            b.Property(p => p.LogoUrl).HasColumnName("logo_url").HasMaxLength(500).IsRequired();
            b.Property(p => p.Tagline).HasColumnName("tagline").HasMaxLength(200).IsRequired();
            b.Property(p => p.CoverImageUrl).HasColumnName("cover_image_url").HasMaxLength(500).HasDefaultValue(string.Empty);
            b.Property(p => p.VideoUrl).HasColumnName("video_url").HasMaxLength(500).HasDefaultValue(string.Empty);
            b.Property(p => p.MediaMode).HasColumnName("media_mode").HasMaxLength(20).HasDefaultValue("auto");
        });

        // Owned Type: TimerConfig
        builder.OwnsOne(e => e.Timers, t =>
        {
            t.Property(p => p.PitchDurationSeconds).HasColumnName("pitch_duration_seconds").IsRequired();
            t.Property(p => p.QaDurationSeconds).HasColumnName("qa_duration_seconds").IsRequired();
            t.Property(p => p.VotingDurationSeconds).HasColumnName("voting_duration_seconds").IsRequired();
            t.Property(p => p.LockoutEnabled).HasColumnName("lockout_enabled").IsRequired();
        });

        // Owned Type: PresentationRules
        builder.OwnsOne(e => e.PresentationRules, r =>
        {
            r.Property(p => p.EnableQa).HasColumnName("enable_qa").IsRequired();
            r.Property(p => p.EnableVotingStage).HasColumnName("enable_voting_stage").IsRequired();
            r.Property(p => p.EnableVotingOpen).HasColumnName("enable_voting_open").IsRequired();
            r.Property(p => p.EnableVotingClosed).HasColumnName("enable_voting_closed").IsRequired();
            r.Property(p => p.AllowChairPressDuringPitch).HasColumnName("allow_chair_press_during_pitch").IsRequired();
            r.Property(p => p.AllowChairPressDuringQa).HasColumnName("allow_chair_press_during_qa").IsRequired();
            r.Property(p => p.AllowChairPressDuringVotingOpen).HasColumnName("allow_chair_press_during_voting_open").IsRequired();
            r.Property(p => p.AllowChairPressDuringVotingClosed).HasColumnName("allow_chair_press_during_voting_closed").IsRequired();
            r.Property(p => p.AllowChairPressWhilePaused).HasColumnName("allow_chair_press_while_paused").IsRequired();
            r.Property(p => p.AllowChairPressAfterTimerExpired).HasColumnName("allow_chair_press_after_timer_expired").IsRequired();
        });

        // Relacionamentos 1:N
        builder.HasMany<Project>()
            .WithOne()
            .HasForeignKey(p => p.EventId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasMany<EventJuryAssignment>()
            .WithOne()
            .HasForeignKey(a => a.EventId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}
