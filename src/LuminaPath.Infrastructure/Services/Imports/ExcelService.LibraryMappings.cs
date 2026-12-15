using ClosedXML.Excel;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Models;
using LuminaPath.Core.Models.Base;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services;

public partial class ExcelService
{
    private static LibraryWorkbookItem BuildAnimeItem(
        IXLWorksheet worksheet,
        int row,
        Dictionary<string, int> headerMap,
        string name)
    {
        var item = BuildCommonMediaItem(worksheet, row, headerMap, name, "Anime");
        AddExternalId(item.ExternalIds, ExternalMediaProvider.Anilist, GetText(worksheet, row, headerMap, "anilistid", "ani list id", "anilist"));
        AddExternalId(item.ExternalIds, ExternalMediaProvider.Mal, GetText(worksheet, row, headerMap, "malid", "mal id", "mal"));
        item.EpisodeCount = GetInt(worksheet, row, headerMap, "episodecount", "episodes");
        item.ExpectedMinutesPerEpisode = GetInt(worksheet, row, headerMap, "expectedminutesperepisode", "expectedwatchtimeperepisodeminutes");
        item.ExpectedWatchTimeMinutes = GetInt(worksheet, row, headerMap, "expectedwatchtimeminutes");
        item.ParentMediaId = GetInt(worksheet, row, headerMap, "parentanimeid");
        item.CurrentEpisode = GetInt(worksheet, row, headerMap, "currentepisode");
        item.CurrentWatchTimeMinutes = GetInt(worksheet, row, headerMap, "currentwatchtimeminutes");
        return item;
    }

    private static LibraryWorkbookItem BuildMovieItem(
        IXLWorksheet worksheet,
        int row,
        Dictionary<string, int> headerMap,
        string name)
    {
        var item = BuildCommonMediaItem(worksheet, row, headerMap, name, "Movie");
        AddExternalId(item.ExternalIds, ExternalMediaProvider.Tmdb, GetText(worksheet, row, headerMap, "tmdbid", "tmdb id", "tmdb"));
        item.ExpectedWatchTimeMinutes = GetInt(worksheet, row, headerMap, "expectedwatchtimeminutes");
        item.CurrentWatchTimeMinutes = GetInt(worksheet, row, headerMap, "currentwatchtimeminutes");
        return item;
    }

    private static LibraryWorkbookItem BuildSeriesItem(
        IXLWorksheet worksheet,
        int row,
        Dictionary<string, int> headerMap,
        string name)
    {
        var item = BuildCommonMediaItem(worksheet, row, headerMap, name, "Series");
        AddExternalId(item.ExternalIds, ExternalMediaProvider.Tmdb, GetText(worksheet, row, headerMap, "tmdbid", "tmdb id", "tmdb"));
        item.EpisodeCount = GetInt(worksheet, row, headerMap, "episodecount", "episodes");
        item.ExpectedMinutesPerEpisode = GetInt(worksheet, row, headerMap, "expectedminutesperepisode", "expectedwatchtimeperepisodeminutes");
        item.ExpectedWatchTimeMinutes = GetInt(worksheet, row, headerMap, "expectedwatchtimeminutes");
        item.ParentMediaId = GetInt(worksheet, row, headerMap, "parentseriesid");
        item.CurrentEpisode = GetInt(worksheet, row, headerMap, "currentepisode");
        item.CurrentWatchTimeMinutes = GetInt(worksheet, row, headerMap, "currentwatchtimeminutes");
        return item;
    }

    private static LibraryWorkbookItem BuildCommonMediaItem(
        IXLWorksheet worksheet,
        int row,
        Dictionary<string, int> headerMap,
        string name,
        string mediaType)
    {
        var genres = GetText(worksheet, row, headerMap, "genre", "genres");

        return new LibraryWorkbookItem
        {
            MediaType = mediaType,
            RowNumber = row,
            ExportedId = GetInt(worksheet, row, headerMap, "id"),
            Name = name,
            Status = GetText(worksheet, row, headerMap, "status") ?? MediaStatus.Planned.ToString(),
            Priority = GetInt(worksheet, row, headerMap, "priority") ?? 0,
            ReleaseDate = ToUtcDate(GetDate(worksheet, row, headerMap, "releasedate")),
            Genres = string.IsNullOrWhiteSpace(genres) ? new List<string>() : SplitList(genres).ToList(),
            Source = GetText(worksheet, row, headerMap, "source") ?? "Excel",
            Description = GetText(worksheet, row, headerMap, "description"),
            Rating = GetShort(worksheet, row, headerMap, "rating"),
            StartDate = ToUtcDate(GetDate(worksheet, row, headerMap, "startdate", "startedon")),
            EndDate = ToUtcDate(GetDate(worksheet, row, headerMap, "enddate", "finishedon")),
            TimeSpend = GetDouble(worksheet, row, headerMap, "timespend", "timespent")
        };
    }

    private static LibrarySheetImportSpec<Anime, MyAnime> CreateAnimeImportSpec()
    {
        return new LibrarySheetImportSpec<Anime, MyAnime>(
            "Animes",
            "Anime",
            BuildAnimeItem,
            (context, owner) => context.Animes
                .Include(anime => anime.ExternalIds)
                .Include(anime => anime.MyAnimes!.Where(entry => entry.LuminaUserId == owner))
                .AsSplitQuery(),
            name => new Anime { Name = name },
            ApplyAnimeValues,
            anime => anime.MyAnimes is null ? Enumerable.Empty<MyAnime>() : anime.MyAnimes,
            anime => anime.MyAnimes ??= new List<MyAnime>(),
            anime => new MyAnime { Anime = anime },
            ApplyMyAnimeValues,
            (anime, parent) => anime.ParentAnime = parent);
    }

    private static LibrarySheetImportSpec<Movie, MyMovie> CreateMovieImportSpec()
    {
        return new LibrarySheetImportSpec<Movie, MyMovie>(
            "Movies",
            "Movie",
            BuildMovieItem,
            (context, owner) => context.Movies
                .Include(movie => movie.ExternalIds)
                .Include(movie => movie.MyMovies!.Where(entry => entry.LuminaUserId == owner))
                .AsSplitQuery(),
            name => new Movie { Name = name },
            ApplyMovieValues,
            movie => movie.MyMovies is null ? Enumerable.Empty<MyMovie>() : movie.MyMovies,
            movie => movie.MyMovies ??= new List<MyMovie>(),
            movie => new MyMovie { Movie = movie },
            ApplyMyMovieValues,
            setParent: null);
    }

    private static LibrarySheetImportSpec<Series, MySeries> CreateSeriesImportSpec()
    {
        return new LibrarySheetImportSpec<Series, MySeries>(
            "Series",
            "Series",
            BuildSeriesItem,
            (context, owner) => context.Series
                .Include(series => series.ExternalIds)
                .Include(series => series.MySeries!.Where(entry => entry.LuminaUserId == owner))
                .AsSplitQuery(),
            name => new Series { Name = name },
            ApplySeriesValues,
            series => series.MySeries is null ? Enumerable.Empty<MySeries>() : series.MySeries,
            series => series.MySeries ??= new List<MySeries>(),
            series => new MySeries { Series = series },
            ApplyMySeriesValues,
            (series, parent) => series.ParentSeries = parent);
    }

    private static void ApplyCommonMediaValues(Media media, LibraryWorkbookItem item)
    {
        media.Description = item.Description ?? media.Description;
        media.Source = string.IsNullOrWhiteSpace(item.Source) ? media.Source : item.Source;
        media.ReleaseDate = item.ReleaseDate ?? media.ReleaseDate;

        if (item.Genres.Count > 0)
        {
            media.Genres = item.Genres;
        }
    }

    private static void ApplyAnimeValues(Anime anime, LibraryWorkbookItem item)
    {
        ApplyCommonMediaValues(anime, item);
        anime.EpisodeCount = item.EpisodeCount ?? anime.EpisodeCount;
        anime.ExpectedWatchTimePerEpisodeMinutes =
            ResolveMinutesPerEpisode(item, anime.ExpectedWatchTimePerEpisodeMinutes);
    }

    private static void ApplyMovieValues(Movie movie, LibraryWorkbookItem item)
    {
        ApplyCommonMediaValues(movie, item);
        movie.ExpectedWatchTimeMinutes = item.ExpectedWatchTimeMinutes ?? movie.ExpectedWatchTimeMinutes;
    }

    private static void ApplySeriesValues(Series series, LibraryWorkbookItem item)
    {
        ApplyCommonMediaValues(series, item);
        series.EpisodeCount = item.EpisodeCount ?? series.EpisodeCount;
        series.ExpectedWatchTimePerEpisodeMinutes =
            ResolveMinutesPerEpisode(item, series.ExpectedWatchTimePerEpisodeMinutes);
    }

    private static int? ResolveMinutesPerEpisode(LibraryWorkbookItem item, int? currentValue)
    {
        if (item.ExpectedMinutesPerEpisode.HasValue)
        {
            return item.ExpectedMinutesPerEpisode.Value;
        }

        return item.ExpectedWatchTimeMinutes.HasValue && item.EpisodeCount is > 0
            ? Math.Max(1, item.ExpectedWatchTimeMinutes.Value / item.EpisodeCount.Value)
            : currentValue;
    }

    private static void ApplyCommonLibraryValues(MyMedia libraryItem, LibraryWorkbookItem item)
    {
        libraryItem.Priority = item.Priority;
        libraryItem.Rating = item.Rating ?? libraryItem.Rating;
        libraryItem.StartDate = item.StartDate ?? libraryItem.StartDate;
        libraryItem.EndDate = item.EndDate ?? libraryItem.EndDate;
        libraryItem.TimeSpend = item.TimeSpend ?? libraryItem.TimeSpend;
    }

    private static void ApplyMyAnimeValues(MyAnime myAnime, LibraryWorkbookItem item, Anime anime)
    {
        myAnime.Status = ParseMediaStatus(item.Status);
        ApplyCommonLibraryValues(myAnime, item);
        myAnime.CurrentEpisode = item.CurrentEpisode ?? myAnime.CurrentEpisode;

        if (item.CurrentWatchTimeMinutes.HasValue)
        {
            myAnime.CurrentWatchTimeMinutes = item.CurrentWatchTimeMinutes.Value;
        }
        else if (item.CurrentEpisode.HasValue)
        {
            myAnime.RecalculateWatchTime(anime);
        }
    }

    private static void ApplyMyMovieValues(MyMovie myMovie, LibraryWorkbookItem item, Movie movie)
    {
        myMovie.Status = ParseMediaStatus(item.Status);
        ApplyCommonLibraryValues(myMovie, item);
        myMovie.CurrentWatchTimeMinutes = item.CurrentWatchTimeMinutes ?? myMovie.CurrentWatchTimeMinutes;
    }

    private static void ApplyMySeriesValues(MySeries mySeries, LibraryWorkbookItem item, Series series)
    {
        mySeries.Status = ParseMediaStatus(item.Status);
        ApplyCommonLibraryValues(mySeries, item);
        mySeries.CurrentEpisode = item.CurrentEpisode ?? mySeries.CurrentEpisode;

        if (item.CurrentWatchTimeMinutes.HasValue)
        {
            mySeries.CurrentWatchTimeMinutes = item.CurrentWatchTimeMinutes.Value;
        }
        else if (item.CurrentEpisode.HasValue)
        {
            mySeries.RecalculateWatchTime(series);
        }
    }

    private sealed class LibraryWorkbookItem
    {
        public string MediaType { get; set; } = string.Empty;
        public int RowNumber { get; set; }
        public int? ExportedId { get; set; }
        public string Name { get; set; } = string.Empty;
        public string Status { get; set; } = string.Empty;
        public int Priority { get; set; }
        public DateTime? ReleaseDate { get; set; }
        public List<string> Genres { get; set; } = new();
        public string Source { get; set; } = "Excel";
        public string? Description { get; set; }
        public Dictionary<ExternalMediaProvider, string> ExternalIds { get; } = new();
        public short? Rating { get; set; }
        public DateTime? StartDate { get; set; }
        public DateTime? EndDate { get; set; }
        public double? TimeSpend { get; set; }
        public int? EpisodeCount { get; set; }
        public int? ExpectedMinutesPerEpisode { get; set; }
        public int? ExpectedWatchTimeMinutes { get; set; }
        public int? ParentMediaId { get; set; }
        public int? CurrentEpisode { get; set; }
        public int? CurrentWatchTimeMinutes { get; set; }
    }

    private sealed class LibrarySheetImportSpec<TMedia, TMyMedia>
        where TMedia : Media
        where TMyMedia : MyMedia
    {
        public LibrarySheetImportSpec(
            string sheetName,
            string mediaType,
            Func<IXLWorksheet, int, Dictionary<string, int>, string, LibraryWorkbookItem> buildItem,
            Func<LuminaPathDbContext, string, IQueryable<TMedia>> loadMedia,
            Func<string, TMedia> createMedia,
            Action<TMedia, LibraryWorkbookItem> applyMediaValues,
            Func<TMedia, IEnumerable<TMyMedia>> getLibraryItems,
            Func<TMedia, ICollection<TMyMedia>> ensureLibraryItems,
            Func<TMedia, TMyMedia> createLibraryItem,
            Action<TMyMedia, LibraryWorkbookItem, TMedia> applyLibraryValues,
            Action<TMedia, TMedia>? setParent)
        {
            SheetName = sheetName;
            MediaType = mediaType;
            BuildItem = buildItem;
            LoadMedia = loadMedia;
            CreateMedia = createMedia;
            ApplyMediaValues = applyMediaValues;
            GetLibraryItems = getLibraryItems;
            EnsureLibraryItems = ensureLibraryItems;
            CreateLibraryItem = createLibraryItem;
            ApplyLibraryValues = applyLibraryValues;
            SetParent = setParent;
        }

        public string SheetName { get; }
        public string MediaType { get; }
        public Func<IXLWorksheet, int, Dictionary<string, int>, string, LibraryWorkbookItem> BuildItem { get; }
        public Func<LuminaPathDbContext, string, IQueryable<TMedia>> LoadMedia { get; }
        public Func<string, TMedia> CreateMedia { get; }
        public Action<TMedia, LibraryWorkbookItem> ApplyMediaValues { get; }
        public Func<TMedia, IEnumerable<TMyMedia>> GetLibraryItems { get; }
        public Func<TMedia, ICollection<TMyMedia>> EnsureLibraryItems { get; }
        public Func<TMedia, TMyMedia> CreateLibraryItem { get; }
        public Action<TMyMedia, LibraryWorkbookItem, TMedia> ApplyLibraryValues { get; }
        public Action<TMedia, TMedia>? SetParent { get; }
    }
}
