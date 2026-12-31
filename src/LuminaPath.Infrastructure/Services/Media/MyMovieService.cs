using System.Linq.Expressions;
using LuminaPath.Core.Mapping;
using LuminaPath.Core.Models;
using LuminaPath.Infrastructure.Services.Media.Base;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.Media
{
    public class MyMovieService : UserMediaModelService<MyMovie, Movie>
    {
        public override string[] Includes { get; set; } =
        [
            nameof(MyMovie.Movie),
            $"{nameof(MyMovie.Movie)}.{nameof(Movie.Image)}"
        ];

        protected override Func<IQueryable<MyMovie>, IOrderedQueryable<MyMovie>> DefaultOrderBy
            => myMovies => myMovies.OrderByDescending(myMovie => myMovie.Movie!.ReleaseDate);

        public MyMovieService(IDbContextFactory<LuminaPathDbContext> dbContextFactory, IObjectMapper mapper)
            : base(dbContextFactory, mapper)
        {
        }

        protected override Expression<Func<MyMovie, bool>> HasMediaId(int mediaId)
        {
            return myMovie => myMovie.MovieId == mediaId;
        }
    }
}
