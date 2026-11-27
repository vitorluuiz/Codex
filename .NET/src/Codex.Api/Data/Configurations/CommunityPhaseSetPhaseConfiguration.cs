using Codex.Api.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Codex.Api.Data.Configurations;

public class CommunityPhaseSetPhaseConfiguration : IEntityTypeConfiguration<CommunityPhaseSetPhase>
{
    public void Configure(EntityTypeBuilder<CommunityPhaseSetPhase> builder)
    {
        builder.ToTable("community_phase_set_phases");

        builder.HasKey(x => new { x.CommunityPhaseSetId, x.OrderIndex });

        builder.HasOne(x => x.CommunityPhaseSet)
            .WithMany(s => s.Phases)
            .HasForeignKey(x => x.CommunityPhaseSetId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasOne(x => x.CommunityPhase)
            .WithMany()
            .HasForeignKey(x => x.CommunityPhaseId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(x => x.CommunityPhaseId)
            .HasDatabaseName("IX_community_phase_set_phases_CommunityPhaseId");
    }
}
