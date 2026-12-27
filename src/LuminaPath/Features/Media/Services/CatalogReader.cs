using LuminaPath.Core.Enums;
using LuminaPath.Core.Models;
using LuminaPath.Features.Media.Models;
using LuminaPath.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Episodic = LuminaPath.Core.Models.Base.EpisodicMedia;
using Title = LuminaPath.Core.Models.Base.Media;
using Show = LuminaPath.Core.Models.Series;

namespace LuminaPath.Features.Media.Services;

public sealed class CatalogReader(IDbContextFactory<LuminaPathDbContext> factory) : ICatalogReader
{
    public async Task<MediaResults> ReadAsync(string? owner, MediaBrowseFilter filter, int page,
        CancellationToken token = default, IReadOnlyDictionary<string, int>? counts = null, int? total = null)
    {
        await using var db = await factory.CreateDbContextAsync(token);
        var titles = db.Set<Title>().AsNoTracking().Where(t =>
            t is Game || t is Movie
            || (t is Show && ((Show)t).ParentSeriesId == null)
            || (t is Anime && ((Anime)t).ParentAnimeId == null));

        if (counts is null)
        {
            var tabs = await titles.GroupBy(t => t is Game
                    ? ((Game)t).ParentGameId == null ? "game" : "dlc"
                    : t is Movie ? "movie" : t is Show ? "series" : "anime")
                .Select(g => new { Kind = g.Key, Total = g.Count() })
                .ToDictionaryAsync(g => g.Kind, g => g.Total, token);
            counts = MediaBrowseFilter.TabCounts(tabs);
        }

        titles = filter.Kind switch
        {
            "game" => titles.Where(t => t is Game && ((Game)t).ParentGameId == null),
            "dlc" => titles.Where(t => t is Game && ((Game)t).ParentGameId != null),
            "movie" => titles.Where(t => t is Movie),
            "series" => titles.Where(t => t is Show),
            "anime" => titles.Where(t => t is Anime),
            _ => titles.Where(t => !(t is Game) || ((Game)t).ParentGameId == null)
        };
        if (filter.Ownership is "mine" or "unowned")
        {
            var mine = filter.Ownership == "mine";
            titles = titles.Where(t => mine == (
                (t is Game && ((Game)t).MyGames!.Any(x => x.LuminaUserId == owner))
                || (t is Movie && ((Movie)t).MyMovies!.Any(x => x.LuminaUserId == owner))
                || (t is Show && ((Show)t).MySeries!.Any(x => x.LuminaUserId == owner))
                || (t is Anime && ((Anime)t).MyAnimes!.Any(x => x.LuminaUserId == owner))));
        }
        if (filter.FromYear is int from) titles = titles.Where(t => t.ReleaseDate.HasValue && t.ReleaseDate.Value.Year >= from);
        if (filter.ToYear is int to) titles = titles.Where(t => t.ReleaseDate.HasValue && t.ReleaseDate.Value.Year <= to);

        if (filter.HasText && db.Database.IsNpgsql())
        {
            if (!string.IsNullOrWhiteSpace(filter.Search)) titles = MatchText(titles, filter.Search.Trim(), search: true);
            if (!string.IsNullOrWhiteSpace(filter.Source)) titles = MatchText(titles, filter.Source.Trim(), search: false);
            if (!string.IsNullOrWhiteSpace(filter.Genre))
            {
                var genre = Pattern(filter.Genre.Trim());
                titles = titles.Where(t => t.Genres.Any(g => EF.Functions.ILike(g, genre, "\\")));
            }
        }

        var ordered = Order(titles, filter.Sort, owner);
        // The EF InMemory test provider cannot translate ILike or array searches.
        if (filter.HasText && !db.Database.IsNpgsql())
        {
            var matches = filter.MatchText(await LoadAsync(ordered, owner, filter.Kind, token), includeDescription: true).ToList();
            var slice = new MediaPage(page, matches.Count);
            return new MediaResults(matches.GetRange(slice.Offset, slice.Length), slice, counts);
        }

        if (filter.Ownership == "all" && !filter.HasText && filter.FromYear is null && filter.ToYear is null)
            total = counts[filter.Kind];
        var pagination = new MediaPage(page, total ?? await titles.CountAsync(token));
        var items = pagination.Length == 0 ? [] :
            await LoadAsync(ordered.Skip(pagination.Offset).Take(MediaPage.Size), owner, filter.Kind, token);
        return new MediaResults(items, pagination, counts);
    }

    private static string Pattern(string term) => "%" + term.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_") + "%";

    // Match the display defaults and the flags enum labels used by UnifiedMediaItem.
    private static IQueryable<Title> MatchText(IQueryable<Title> titles, string term, bool search)
    {
        var pattern = Pattern(term);
        var platforms = Enumerable.Range(1, (int)Enum.GetValues<Platforms>().Aggregate((a, b) => a | b))
            .Select(value => (Platforms)value)
            .Where(value => value.ToString().Contains(term, StringComparison.OrdinalIgnoreCase)).ToArray();
        bool Matches(string value) => value.Contains(term, StringComparison.OrdinalIgnoreCase);
        var lumina = Matches("Lumina");
        var pc = Matches("PC");
        var cinema = Matches("Cinema");
        var streaming = Matches("Streaming");
        var anime = Matches("Crunchyroll");
        return titles.Where(t =>
            (search && (EF.Functions.ILike(t.Name, pattern, "\\")
                || (t is Game && ((Game)t).ParentGame != null && EF.Functions.ILike(((Game)t).ParentGame!.Name, pattern, "\\"))
                || (t.Description != null && EF.Functions.ILike(t.Description, pattern, "\\"))
                || t.Genres.Any(g => EF.Functions.ILike(g, pattern, "\\"))))
            || EF.Functions.ILike(t.Source, pattern, "\\")
            || (t is Game && platforms.Contains(((Game)t).Platforms))
            || (string.IsNullOrWhiteSpace(t.Source) && (
                (t is Game && (lumina || (pc && ((Game)t).Platforms == default)))
                || (t is Movie && cinema) || (t is Show && streaming) || (t is Anime && anime))));
    }

    private static IOrderedQueryable<Title> Order(IQueryable<Title> titles, string sort, string? owner) => sort switch
    {
        "title" => titles.OrderBy(t => t.Name).ThenBy(t => t.Id),
        "release" => titles.OrderBy(t => t.ReleaseDate == null).ThenByDescending(t => t.ReleaseDate).ThenBy(t => t.Name).ThenBy(t => t.Id),
        "rating" => titles.OrderByDescending(t =>
            (t is Game ? ((Game)t).MyGames!.Where(x => x.LuminaUserId == owner).Select(x => x.Rating).FirstOrDefault()
            : t is Movie ? ((Movie)t).MyMovies!.Where(x => x.LuminaUserId == owner).Select(x => x.Rating).FirstOrDefault()
            : t is Show ? ((Show)t).MySeries!.Where(x => x.LuminaUserId == owner).Select(x => x.Rating).FirstOrDefault()
            : ((Anime)t).MyAnimes!.Where(x => x.LuminaUserId == owner).Select(x => x.Rating).FirstOrDefault()) ?? 0)
            .ThenBy(t => t.Name).ThenBy(t => t.Id),
        // Compare tenths of an hour, including tracked time and episode/movie fallbacks.
        "hours" => titles.OrderByDescending(t => Math.Round(10 * (
            t is Game ? ((Game)t).MyGames!.Where(x => x.LuminaUserId == owner)
                .Select(x => Math.Max(0, x.TimeSpend ?? 0) + (x.MyGameInfo == null ? 0 : Math.Max(0, x.MyGameInfo.TrackedHours))).FirstOrDefault()
            : t is Movie ? ((Movie)t).MyMovies!.Where(x => x.LuminaUserId == owner)
                .Select(x => Math.Max(0, x.TimeSpend ?? (x.CurrentWatchTimeMinutes ?? 0) / 60d)).FirstOrDefault()
            : t is Show ? ((Show)t).MySeries!.Where(x => x.LuminaUserId == owner)
                .Select(x => Math.Max(0, x.TimeSpend ?? (x.CurrentEpisode ?? 0) * (((Show)t).ExpectedWatchTimePerEpisodeMinutes ?? 0) / 60d)).FirstOrDefault()
            : ((Anime)t).MyAnimes!.Where(x => x.LuminaUserId == owner)
                .Select(x => Math.Max(0, x.TimeSpend ?? (x.CurrentEpisode ?? 0) * (((Anime)t).ExpectedWatchTimePerEpisodeMinutes ?? 0) / 60d)).FirstOrDefault())))
            .ThenByDescending(t => Math.Round(10 * Math.Max(0, t is Game ? ((Game)t).Playtime ?? 0
                : t is Movie ? (((Movie)t).ExpectedWatchTimeMinutes ?? 0) / 60d
                : (((Episodic)t).EpisodeCount ?? 0) * (((Episodic)t).ExpectedWatchTimePerEpisodeMinutes ?? 0) / 60d)))
            .ThenBy(t => t.Name).ThenBy(t => t.Id),
        _ => titles.OrderBy(t => t.ReleaseDate == null).ThenByDescending(t => t.ReleaseDate).ThenByDescending(t => t.Id)
    };

    private static async Task<List<UnifiedMediaItem>> LoadAsync(IQueryable<Title> page, string? owner, string kind, CancellationToken token)
    {
        // All types share the Media table. Each filtered collection has at most
        // one entry for this owner, so the joins do not multiply rows.
        page = page.AsSingleQuery().Include(t => t.Image);
        if (kind == "dlc") page = page.Include(t => ((Game)t).ParentGame);
        if (kind is "all" or "game" or "dlc")
            page = page.Include(t => ((Game)t).MyGames!.Where(x => x.LuminaUserId == owner)).ThenInclude(x => x.MyGameInfo);
        if (kind is "all" or "movie")
            page = page.Include(t => ((Movie)t).MyMovies!.Where(x => x.LuminaUserId == owner));
        if (kind is "all" or "series")
            page = page.Include(t => ((Show)t).MySeries!.Where(x => x.LuminaUserId == owner));
        if (kind is "all" or "anime")
            page = page.Include(t => ((Anime)t).MyAnimes!.Where(x => x.LuminaUserId == owner));

        // Count children in the page query without joining their covers or tracking entries.
        var rows = await page.Select(t => new
        {
            Title = t,
            DlcCount = t is Game ? ((Game)t).Dlcs!.Count : 0
        }).ToListAsync(token);
        return rows.Select(row => row.Title switch
        {
            Game game => UnifiedMediaItem.FromGame(game, dlcCount: row.DlcCount),
            Movie movie => UnifiedMediaItem.FromMovie(movie),
            Show show => UnifiedMediaItem.FromSeries(show),
            Anime anime => UnifiedMediaItem.FromAnime(anime),
            _ => throw new InvalidOperationException("Unknown media type.")
        }).ToList();
    }
}
