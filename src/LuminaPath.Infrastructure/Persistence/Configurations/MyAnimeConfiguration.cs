using LuminaPath.Core.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace LuminaPath.Infrastructure.Persistence.Configurations
{
    public class MyAnimeConfiguration : IEntityTypeConfiguration<MyAnime>
    {
        public void Configure(EntityTypeBuilder<MyAnime> builder)
        {
            builder.HasOne(myAnime => myAnime.Anime)
                .WithMany(anime => anime.MyAnimes)
                .HasForeignKey(myAnime => myAnime.AnimeId)
                .OnDelete(DeleteBehavior.Cascade);

            builder.HasIndex(myAnime => new { myAnime.LuminaUserId, myAnime.AnimeId })
                .IsUnique();

            builder.Property<uint>("xmin")
                .IsRowVersion();
        }
    }
}
