using LuminaPath.Core.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace LuminaPath.Infrastructure.Persistence.Configurations
{
    public class MyMovieConfiguration : IEntityTypeConfiguration<MyMovie>
    {
        public void Configure(EntityTypeBuilder<MyMovie> builder)
        {
            builder.HasOne(myMovie => myMovie.Movie)
                .WithMany(movie => movie.MyMovies)
                .HasForeignKey(myMovie => myMovie.MovieId)
                .OnDelete(DeleteBehavior.Cascade);

            builder.HasIndex(myMovie => new { myMovie.LuminaUserId, myMovie.MovieId })
                .IsUnique();

            builder.Property<uint>("xmin")
                .IsRowVersion();
        }
    }
}
