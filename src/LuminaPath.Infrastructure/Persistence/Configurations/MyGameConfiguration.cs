using LuminaPath.Core.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace LuminaPath.Infrastructure.Persistence.Configurations
{
    public class MyGameConfiguration : IEntityTypeConfiguration<MyGame>
    {
        public void Configure(EntityTypeBuilder<MyGame> builder)
        {
            builder.HasOne(myGame => myGame.Game)
                .WithMany(game => game.MyGames)
                .HasForeignKey(myGame => myGame.GameId)
                .OnDelete(DeleteBehavior.Cascade);

            builder.HasIndex(myGame => new { myGame.LuminaUserId, myGame.GameId })
                .IsUnique();

            builder.Property<uint>("xmin")
                .IsRowVersion();
        }
    }
}
