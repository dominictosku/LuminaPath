using LuminaPath.Core.Enums;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.ModelServices;

public sealed record LibrarySummary(int Total, int Completed, int Active);
public sealed record CollectionStats(int Total, int Active, double? RemainingHours, int Short, int Stalled, int Finishable);
public sealed record ReleaseAlert(int Id, string Name, DateTime ReleaseDate);
public sealed record LibraryGameOption(int MyGameId, string GameName, int? Playtime);
public sealed record CalendarRelease(int Id, string Name, DateTime ReleaseDate);

public sealed class LibraryQueryService(IDbContextFactory<LuminaPathDbContext> factory)
{
    public async Task<LibrarySummary> SummaryAsync(string userId, CancellationToken token)
    {
        await using var db = await factory.CreateDbContextAsync(token);
        // Match the default catalog filter: child titles have their own detail views.
        var rows = db.MyGames.Where(x => x.LuminaUserId == userId && x.Game!.ParentGameId == null)
            .Select(x => new { Done = x.Status == GameStatus.Completed, Active = x.Status == GameStatus.Playing })
            .Concat(db.MyMovies.Where(x => x.LuminaUserId == userId)
                .Select(x => new { Done = x.Status == MediaStatus.Completed, Active = x.Status == MediaStatus.Watching }))
            .Concat(db.MySeries.Where(x => x.LuminaUserId == userId && x.Series!.ParentSeriesId == null)
                .Select(x => new { Done = x.Status == MediaStatus.Completed, Active = x.Status == MediaStatus.Watching }))
            .Concat(db.MyAnimes.Where(x => x.LuminaUserId == userId && x.Anime!.ParentAnimeId == null)
                .Select(x => new { Done = x.Status == MediaStatus.Completed, Active = x.Status == MediaStatus.Watching }));
        return await rows.GroupBy(_ => 1)
            .Select(g => new LibrarySummary(g.Count(), g.Count(x => x.Done), g.Count(x => x.Active)))
            .SingleOrDefaultAsync(token) ?? new LibrarySummary(0, 0, 0);
    }

    public async Task<CollectionStats> CollectionAsync(string userId, string kind, CancellationToken token)
    {
        await using var db = await factory.CreateDbContextAsync(token);
        // Project only the values used by the aggregate. Child games and seasons
        // are excluded just as they are on the default library page.
        var titles = kind switch
        {
            "games" => db.MyGames.Where(x => x.LuminaUserId == userId && x.Game!.ParentGameId == null)
                .Select(x => new
                {
                    Active = x.Status == GameStatus.Playing,
                    Open = x.Status != GameStatus.Completed,
                    Length = (double)(x.Game!.Playtime ?? 0),
                    Played = (x.TimeSpend ?? 0) + (x.MyGameInfo == null ? 0 : x.MyGameInfo.TrackedHours)
                }),
            "movies" => db.MyMovies.Where(x => x.LuminaUserId == userId)
                .Select(x => new
                {
                    Active = x.Status == MediaStatus.Watching,
                    Open = x.Status != MediaStatus.Completed && x.Status != MediaStatus.Dropped,
                    Length = (x.Movie!.ExpectedWatchTimeMinutes ?? 0) / 60d,
                    Played = x.CurrentWatchTimeMinutes / 60d ?? x.TimeSpend ?? 0
                }),
            "series" => db.MySeries.Where(x => x.LuminaUserId == userId && x.Series!.ParentSeriesId == null)
                .Select(x => new
                {
                    Active = x.Status == MediaStatus.Watching,
                    Open = x.Status != MediaStatus.Completed && x.Status != MediaStatus.Dropped,
                    Length = (x.Series!.EpisodeCount ?? 0) * (x.Series.ExpectedWatchTimePerEpisodeMinutes ?? 0) / 60d,
                    Played = x.CurrentWatchTimeMinutes / 60d ?? x.TimeSpend ?? (x.CurrentEpisode ?? 0) * (x.Series!.ExpectedWatchTimePerEpisodeMinutes ?? 0) / 60d
                }),
            "animes" => db.MyAnimes.Where(x => x.LuminaUserId == userId && x.Anime!.ParentAnimeId == null)
                .Select(x => new
                {
                    Active = x.Status == MediaStatus.Watching,
                    Open = x.Status != MediaStatus.Completed && x.Status != MediaStatus.Dropped,
                    Length = (x.Anime!.EpisodeCount ?? 0) * (x.Anime.ExpectedWatchTimePerEpisodeMinutes ?? 0) / 60d,
                    Played = x.CurrentWatchTimeMinutes / 60d ?? x.TimeSpend ?? (x.CurrentEpisode ?? 0) * (x.Anime!.ExpectedWatchTimePerEpisodeMinutes ?? 0) / 60d
                }),
            _ => throw new ArgumentOutOfRangeException(nameof(kind))
        };

        var stats = await titles.Select(x => new
            {
                x.Active, x.Played, Unknown = x.Open && x.Length <= 0,
                Remaining = x.Open && x.Length > x.Played ? x.Length - x.Played : 0
            })
            .GroupBy(_ => 1)
            .Select(g => new
            {
                Total = g.Count(), Active = g.Count(x => x.Active),
                Unknown = g.Any(x => x.Unknown), Hours = g.Sum(x => x.Remaining),
                Short = g.Count(x => x.Remaining > 0 && x.Remaining <= 10),
                Stalled = g.Count(x => x.Remaining > 0 && !x.Active && x.Played > 0),
                Finishable = g.Count(x => x.Remaining > 0)
            }).SingleOrDefaultAsync(token);
        return stats == null ? new CollectionStats(0, 0, 0, 0, 0, 0)
            : new CollectionStats(stats.Total, stats.Active,
                stats.Unknown ? null : Math.Round(stats.Hours, MidpointRounding.AwayFromZero),
                stats.Short, stats.Stalled, stats.Finishable);
    }

    public async Task<List<ReleaseAlert>> ReleaseAlertsAsync(string userId, DateTime today, CancellationToken token)
    {
        await using var db = await factory.CreateDbContextAsync(token);
        var from = today.AddDays(-3);
        var through = today.AddDays(7);
        return await db.MyGames
            .Where(x => x.LuminaUserId == userId && x.Game!.ParentGameId == null
                && x.Game.ReleaseDate >= from && x.Game.ReleaseDate <= through
                && (x.Game.ReleaseDate >= today || (x.Status < GameStatus.Playing
                    && (x.TimeSpend ?? 0) + (x.MyGameInfo == null ? 0 : x.MyGameInfo.TrackedHours) <= 0)))
            .OrderBy(x => x.Game!.ReleaseDate).ThenBy(x => x.GameId)
            .Select(x => new ReleaseAlert(x.GameId, x.Game!.Name, x.Game.ReleaseDate!.Value))
            .ToListAsync(token);
    }

    public async Task<List<LibraryGameOption>> OptionsAsync(string userId, string? search, CancellationToken token)
    {
        await using var db = await factory.CreateDbContextAsync(token);
        var query = db.MyGames.Where(x => x.LuminaUserId == userId);
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim().ToLowerInvariant();
            query = query.Where(x => x.Game!.Name.ToLower().Contains(term));
        }
        return await query.OrderBy(x => x.Game!.Name).ThenBy(x => x.Id)
            .Select(x => new LibraryGameOption(x.Id, x.Game!.Name, x.Game.Playtime))
            .ToListAsync(token);
    }

    public async Task<List<CalendarRelease>> ReleasesAsync(DateTime from, DateTime to, CancellationToken token, bool includeChildren = false)
    {
        await using var db = await factory.CreateDbContextAsync(token);
        return await db.Games.Where(g => (includeChildren || g.ParentGameId == null) && g.ReleaseDate >= from && g.ReleaseDate < to)
            .OrderBy(g => g.ReleaseDate).ThenBy(g => g.Id)
            .Select(g => new CalendarRelease(g.Id, g.Name, g.ReleaseDate!.Value))
            .ToListAsync(token);
    }
}
