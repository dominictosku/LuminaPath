using LuminaPath.Core.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace LuminaPath.Infrastructure.Persistence.Configurations
{
    public class GameConfiguration : IEntityTypeConfiguration<Game>
    {
        public void Configure(EntityTypeBuilder<Game> builder)
        {
            builder.HasOne(game => game.ParentGame)
                .WithMany(game => game.Dlcs)
                .HasForeignKey(game => game.ParentGameId)
                .OnDelete(DeleteBehavior.Cascade);

            builder.HasIndex(game => game.ParentGameId);
        }
    }
}
