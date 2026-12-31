using LuminaPath.Core.Enums;
using LuminaPath.Core.Models;
using LuminaPath.Core.Models.Base;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.Imports;

public partial class ExcelService
{
    private sealed record LibrarySheetImportSpec<TMedia, TMyMedia>(
        string SheetName,
        Func<LuminaPathDbContext, string, IQueryable<TMedia>> LoadMedia,
        Func<TMedia, IEnumerable<TMyMedia>?> LibraryItems,
        Func<TMedia, TMyMedia> CreateLibraryItem,
        Action<TMedia, TMedia>? SetParent)
        where TMedia : Core.Models.Base.Media
        where TMyMedia : MyMedia;

    private static readonly LibrarySheetImportSpec<Anime, MyAnime> AnimeSheet = new(
        "Animes",
        (context, owner) => context.Animes.Include(a => a.MyAnimes!.Where(e => e.LuminaUserId == owner)),
        a => a.MyAnimes, a => new MyAnime { Anime = a, Status = MediaStatus.Planned },
        (anime, parent) => anime.ParentAnime = parent);

    private static readonly LibrarySheetImportSpec<Movie, MyMovie> MovieSheet = new(
        "Movies",
        (context, owner) => context.Movies.Include(m => m.MyMovies!.Where(e => e.LuminaUserId == owner)),
        m => m.MyMovies, m => new MyMovie { Movie = m, Status = MediaStatus.Planned },
        SetParent: null);

    private static readonly LibrarySheetImportSpec<Series, MySeries> SeriesSheet = new(
        "Series",
        (context, owner) => context.Series.Include(s => s.MySeries!.Where(e => e.LuminaUserId == owner)),
        s => s.MySeries, s => new MySeries { Series = s, Status = MediaStatus.Planned },
        (series, parent) => series.ParentSeries = parent);

    private sealed class LibraryWorkbookItem(WorkbookRow row, string name)
    {
        public string Name { get; } = name;
        public int? ExportedId { get; } = row.Integer("Id", 1);
        public int? ParentMediaId { get; private set; }
        public Dictionary<ExternalMediaProvider, string> ExternalIds { get; } = new();
        public MediaStatus? Status { get; } = row.Text("Status") is { } status ? ParseMediaStatus(status) : null;
        public string? Source { get; } = row.Text("Source");
        private int? Priority { get; } = row.Integer("Priority", 0, 4);
        private DateTime? ReleaseDate { get; } = row.Date("Release Date");
        private List<string> Genres { get; } = ParseGenres(row.Text("Genre"));
        private string? Description { get; } = row.Text("Description", trim: false);
        private short? Rating { get; } = (short?)row.Integer("Rating", 1, 10);
        private DateTime? StartDate { get; } = row.Date("Start Date");
        private DateTime? EndDate { get; } = row.Date("End Date");
        private double? TimeSpend { get; } = row.Hours("Time Spent");
        private int? EpisodeCount { get; set; }
        private int? ExpectedMinutesPerEpisode { get; set; }
        private int? ExpectedWatchTimeMinutes { get; } = row.Integer("Expected Watch Time Minutes");
        private int? CurrentEpisode { get; set; }
        private int? CurrentWatchTimeMinutes { get; } = row.Integer("Current Watch Time Minutes");

        public static LibraryWorkbookItem Read<TMedia>(WorkbookRow row, string name) where TMedia : Core.Models.Base.Media
        {
            var item = new LibraryWorkbookItem(row, name);
            if (typeof(TMedia) == typeof(Anime))
            {
                row.AddId(item.ExternalIds, ExternalMediaProvider.Anilist, "AniListId");
                row.AddId(item.ExternalIds, ExternalMediaProvider.Mal, "MALId");
            }
            else
            {
                row.AddId(item.ExternalIds, ExternalMediaProvider.Tmdb, "TMDBId");
            }

            if (typeof(TMedia) != typeof(Movie))
            {
                item.ParentMediaId = row.Integer($"Parent {typeof(TMedia).Name} Id", 1);
                item.EpisodeCount = row.Integer("Episode Count");
                item.CurrentEpisode = row.Integer("Current Episode");
                item.ExpectedMinutesPerEpisode = row.Integer("Expected Minutes Per Episode");
                if (item.ExpectedMinutesPerEpisode is null && item.EpisodeCount is > 0 && item.ExpectedWatchTimeMinutes is int total)
                    item.ExpectedMinutesPerEpisode = total / item.EpisodeCount.Value;
                if ((long?)item.ExpectedMinutesPerEpisode * item.EpisodeCount > int.MaxValue)
                    throw new FormatException("Expected watch time exceeds the supported range.");
            }
            return item;
        }

        public void Apply(Core.Models.Base.Media media, MyMedia entry)
        {
            media.Description = Description ?? media.Description;
            media.Source = Source ?? media.Source;
            media.ReleaseDate = ReleaseDate ?? media.ReleaseDate;
            if (Genres.Count > 0) media.Genres = Genres;

            entry.Priority = Priority ?? entry.Priority;
            entry.Rating = Rating ?? entry.Rating;
            entry.StartDate = StartDate ?? entry.StartDate;
            entry.EndDate = EndDate ?? entry.EndDate;

            if (media is Movie movie && entry is MyMovie myMovie)
            {
                movie.ExpectedWatchTimeMinutes = ExpectedWatchTimeMinutes ?? movie.ExpectedWatchTimeMinutes;
                myMovie.Status = Status ?? myMovie.Status;
                myMovie.CurrentWatchTimeMinutes = CurrentWatchTimeMinutes ?? myMovie.CurrentWatchTimeMinutes;
            }
            else if (media is EpisodicMedia series && entry is MyEpisodicMedia progress)
            {
                series.EpisodeCount = EpisodeCount ?? series.EpisodeCount;
                series.ExpectedWatchTimePerEpisodeMinutes = ExpectedMinutesPerEpisode ?? series.ExpectedWatchTimePerEpisodeMinutes;
                progress.Status = Status ?? progress.Status;
                progress.CurrentEpisode = CurrentEpisode ?? progress.CurrentEpisode;
                if (CurrentWatchTimeMinutes.HasValue)
                    progress.CurrentWatchTimeMinutes = CurrentWatchTimeMinutes;
                else if (CurrentEpisode.HasValue && series.ExpectedWatchTimePerEpisodeMinutes.HasValue)
                    progress.RecalculateWatchTimeFor(series);
            }
            entry.TimeSpend = TimeSpend ?? entry.TimeSpend;
        }
    }
}
