using LuminaPath.Core.Models.Base;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace LuminaPath.Infrastructure.Persistence.Configurations
{
    public class EpisodicMediaConfiguration : IEntityTypeConfiguration<EpisodicMedia>
    {
        public void Configure(EntityTypeBuilder<EpisodicMedia> builder)
        {
            // Register EpisodicMedia as an abstract TPH node under Media so Anime
            // and Series share a single EpisodeCount and
            // ExpectedWatchTimePerEpisodeMinutes column pair instead of EF creating
            // duplicate Series_EpisodeCount / Series_ExpectedWatchTimePerEpisodeMinutes columns.
            builder.HasBaseType<Media>();
        }
    }
}
