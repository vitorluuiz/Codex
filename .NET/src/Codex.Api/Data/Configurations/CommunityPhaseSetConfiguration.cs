using Codex.Api.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Codex.Api.Data.Configurations;

public class CommunityPhaseSetConfiguration : IEntityTypeConfiguration<CommunityPhaseSet>
{
    public void Configure(EntityTypeBuilder<CommunityPhaseSet> builder)
    {
        builder.ToTable("community_phase_sets");

        builder.HasKey(s => s.Id);

        builder.Property(s => s.AuthorName).HasMaxLength(120).IsRequired();
        builder.Property(s => s.Title).HasMaxLength(160).IsRequired();
        builder.Property(s => s.Subject).HasMaxLength(64).IsRequired();
        builder.Property(s => s.CoverUrl).HasMaxLength(512);
        builder.Property(s => s.Status).HasConversion<string>().HasMaxLength(16).IsRequired();

        builder.HasOne(s => s.Author)
            .WithMany(u => u.CommunityPhaseSets)
            .HasForeignKey(s => s.AuthorId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(s => new { s.Status, s.Subject, s.UseCount, s.PublishedAt })
            .IsDescending(false, false, true, true)
            .HasDatabaseName("IX_community_phase_sets_Catalog_Popular");

        builder.HasIndex(s => new { s.Status, s.Subject, s.PublishedAt })
            .IsDescending(false, false, true)
            .HasDatabaseName("IX_community_phase_sets_Catalog_Recent");

        builder.HasIndex(s => new { s.AuthorId, s.Status, s.PublishedAt })
            .IsDescending(false, false, true)
            .HasDatabaseName("IX_community_phase_sets_AuthorId_Status_PublishedAt");

        builder.HasIndex(s => new { s.SourcePrivateSetId, s.Version })
            .IsDescending(false, true)
            .HasDatabaseName("IX_community_phase_sets_SourcePrivateSetId_Version");
    }
}
