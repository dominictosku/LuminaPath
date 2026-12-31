using LuminaPath.Api.Controllers.Base;
using LuminaPath.Core.Dtos;
using LuminaPath.Core.Mapping;
using LuminaPath.Core.Models;
using LuminaPath.Infrastructure.Services.Media;

namespace LuminaPath.Api.Controllers
{
    public class MoviesController : MediaController<Movie, MoviesDto, MovieService, MyMovie>
    {
        public MoviesController(MovieService service, IObjectMapper mapper) : base(service, mapper)
        {
            Includes = new List<string>() { nameof(Movie.Image), nameof(Movie.MyMovies) };
        }
    }
}
