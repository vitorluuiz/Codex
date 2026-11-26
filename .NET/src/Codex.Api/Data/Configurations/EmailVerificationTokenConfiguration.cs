using Codex.Api.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Codex.Api.Data.Configurations;

public class EmailVerificationTokenConfiguration : IEntityTypeConfiguration<EmailVerificationToken>
{
    public const string UniqueTokenHashIndex = "IX_email_verification_tokens_TokenHash";

    public void Configure(EntityTypeBuilder<EmailVerificationToken> builder)
    {
        builder.ToTable("email_verification_tokens");

        builder.Property(t => t.TargetEmail).HasMaxLength(256).IsRequired();
        builder.Property(t => t.Purpose).HasConversion<string>().HasMaxLength(32).IsRequired();
        builder.Property(t => t.TokenHash).HasMaxLength(64).IsRequired();
        builder.Property(t => t.RedirectTo).HasMaxLength(256);
        builder.Property(t => t.Resolution).HasConversion<string>().HasMaxLength(32);

        builder.HasIndex(t => t.TokenHash).IsUnique().HasDatabaseName(UniqueTokenHashIndex);
        builder.HasIndex(t => new { t.UserId, t.Purpose, t.ConsumedAt });

        builder.HasOne(t => t.User)
            .WithMany(u => u.EmailVerificationTokens)
            .HasForeignKey(t => t.UserId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}
