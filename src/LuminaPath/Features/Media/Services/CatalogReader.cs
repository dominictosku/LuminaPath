using LuminaPath.Features.Media.Models;
using LuminaPath.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Features.Media.Services;

public sealed record CatalogFilter(string Kind, string Ownership, int? FromYear, int? ToYear,
    string Search, string Genre, string Source, string Sort);

public sealed record CatalogPage(List<UnifiedMediaItem> Items, int Page, int Pages, Dictionary<string, int> Counts);

public sealed class CatalogReader(IDbContextFactory<LuminaPathDbContext> factory)
{
    private const int Size = 48;

    public async Task<CatalogPage> ReadAsync(string? owner, CatalogFilter filter, int page)
    {
        await using var db = await factory.CreateDbContextAsync();
        var titles = db.Games.Where(g => g.ParentGameId == null)
            .Select(g => new { g.Id, g.Name, g.ReleaseDate, Kind = "game", Mine = g.MyGames!.Any(x => x.LuminaUserId == owner) })
            .Concat(db.Movies.Select(m => new { m.Id, m.Name, m.ReleaseDate, Kind = "movie", Mine = m.MyMovies!.Any(x => x.LuminaUserId == owner) }))
            .Concat(db.Series.Where(s => s.ParentSeriesId == null)
                .Select(s => new { s.Id, s.Name, s.ReleaseDate, Kind = "series", Mine = s.MySeries!.Any(x => x.LuminaUserId == owner) }))
            .Concat(db.Animes.Where(a => a.ParentAnimeId == null)
                .Select(a => new { a.Id, a.Name, a.ReleaseDate, Kind = "anime", Mine = a.MyAnimes!.Any(x => x.LuminaUserId == owner) }));
        var counts = await titles.GroupBy(t => t.Kind).Select(g => new { Kind = g.Key, Total = g.Count() })
            .ToDictionaryAsync(g => g.Kind, g => g.Total);
        counts["all"] = counts.Values.Sum();
        foreach (var kind in new[] { "game", "movie", "series", "anime" }) counts.TryAdd(kind, 0);

        if (filter.Kind != "all") titles = titles.Where(t => t.Kind == filter.Kind);
        if (filter.Ownership == "mine") titles = titles.Where(t => t.Mine);
        if (filter.Ownership == "unowned") titles = titles.Where(t => !t.Mine);
        if (filter.FromYear is int from) titles = titles.Where(t => t.ReleaseDate!.Value.Year >= from);
        if (filter.ToYear is int to) titles = titles.Where(t => t.ReleaseDate!.Value.Year <= to);

        // Display platform names, calculated hours and genre substrings need the
        // same formatting as the cards. Apply those filters before slicing.
        var advanced = filter.Sort is "rating" or "hours" || !string.IsNullOrWhiteSpace(filter.Search)
            || !string.IsNullOrWhiteSpace(filter.Genre) || !string.IsNullOrWhiteSpace(filter.Source);
        var ordered = filter.Sort switch
        {
            "title" => titles.OrderBy(t => t.Name).ThenBy(t => t.Id),
            "release" => titles.OrderBy(t => t.ReleaseDate == null).ThenByDescending(t => t.ReleaseDate).ThenBy(t => t.Name).ThenBy(t => t.Id),
            _ => titles.OrderBy(t => t.ReleaseDate == null).ThenByDescending(t => t.ReleaseDate).ThenByDescending(t => t.Id)
        };
        var total = advanced ? 0 : await titles.CountAsync();
        if (!advanced) page = Math.Clamp(page, 1, Pages(total));
        var keys = ordered.Select(t => t.Id);
        if (!advanced) keys = keys.Skip((page - 1) * Size).Take(Size);
        var ids = await keys.ToArrayAsync();
        var rows = new List<UnifiedMediaItem>();
        var games = await db.Games.AsNoTracking().Where(g => ids.Contains(g.Id)).Include(g => g.Image)
            .Include(g => g.MyGames!.Where(x => x.LuminaUserId == owner)).ThenInclude(x => x.MyGameInfo).ToListAsync();
        rows.AddRange(games.Select(g => UnifiedMediaItem.FromGame(g)));
        var movies = await db.Movies.AsNoTracking().Where(m => ids.Contains(m.Id)).Include(m => m.Image)
            .Include(m => m.MyMovies!.Where(x => x.LuminaUserId == owner)).ToListAsync();
        rows.AddRange(movies.Select(m => UnifiedMediaItem.FromMovie(m)));
        var series = await db.Series.AsNoTracking().Where(s => ids.Contains(s.Id)).Include(s => s.Image)
            .Include(s => s.MySeries!.Where(x => x.LuminaUserId == owner)).ToListAsync();
        rows.AddRange(series.Select(s => UnifiedMediaItem.FromSeries(s)));
        var anime = await db.Animes.AsNoTracking().Where(a => ids.Contains(a.Id)).Include(a => a.Image)
            .Include(a => a.MyAnimes!.Where(x => x.LuminaUserId == owner)).ToListAsync();
        rows.AddRange(anime.Select(a => UnifiedMediaItem.FromAnime(a)));

        if (!advanced)
        {
            var lookup = rows.ToDictionary(row => row.MediaId);
            return new CatalogPage(ids.Where(lookup.ContainsKey).Select(id => lookup[id]).ToList(), page, Pages(total), counts);
        }
        IEnumerable<UnifiedMediaItem> query = rows;
        if (!string.IsNullOrWhiteSpace(filter.Search))
        {
            var q = filter.Search.Trim();
            query = query.Where(i =>
                i.Title.Contains(q, StringComparison.OrdinalIgnoreCase)
                || (i.Description?.Contains(q, StringComparison.OrdinalIgnoreCase) ?? false)
                || i.Platform.Contains(q, StringComparison.OrdinalIgnoreCase)
                || i.Source.Contains(q, StringComparison.OrdinalIgnoreCase)
                || i.Genres.Any(g => g.Contains(q, StringComparison.OrdinalIgnoreCase)));
        }

        if (!string.IsNullOrWhiteSpace(filter.Genre))
        {
            var gf = filter.Genre.Trim();
            query = query.Where(i => i.Genres.Any(g => g.Contains(gf, StringComparison.OrdinalIgnoreCase)));
        }

        if (!string.IsNullOrWhiteSpace(filter.Source))
        {
            var sf = filter.Source.Trim();
            query = query.Where(i =>
                i.Source.Contains(sf, StringComparison.OrdinalIgnoreCase)
                || i.Platform.Contains(sf, StringComparison.OrdinalIgnoreCase));
        }

        query = filter.Sort switch
        {
            "title" => query.OrderBy(i => i.Title),
            "rating" => query.OrderByDescending(i => i.Rating ?? 0).ThenBy(i => i.Title),
            "hours" => query.OrderByDescending(i => i.TotalHours).ThenByDescending(i => i.EstimatedHours).ThenBy(i => i.Title),
            "release" => query.OrderByDescending(i => i.ReleaseDate).ThenBy(i => i.Title),
            _ => query.OrderByDescending(i => i.ReleaseDate).ThenByDescending(i => i.MediaId)
        };

        var matches = query.ToList();
        var pages = Pages(matches.Count);
        page = Math.Clamp(page, 1, pages);
        return new CatalogPage(matches.Skip((page - 1) * Size).Take(Size).ToList(), page, pages, counts);
    }

    private static int Pages(int count) => Math.Max(1, (count + Size - 1) / Size);
}
