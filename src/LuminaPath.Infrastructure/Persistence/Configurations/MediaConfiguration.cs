using LuminaPath.Core.Models.Base;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace LuminaPath.Infrastructure.Persistence.Configurations
{
    public class MediaConfiguration : IEntityTypeConfiguration<Media>
    {
        public void Configure(EntityTypeBuilder<Media> builder)
        {
            // Scope uniqueness to (Discriminator, Name) rather than Name alone so
            // different TPH media types (e.g. a Game and a Movie both named "Dune")
            // do not collide on a single table-wide unique index.
            builder.HasIndex("Discriminator", nameof(Media.Name))
                .IsUnique()
                .HasDatabaseName("IX_Media_Discriminator_Name");

            builder.Property<uint>("xmin")
                .IsRowVersion();
        }
    }
}
