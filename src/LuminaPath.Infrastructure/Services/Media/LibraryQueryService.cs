using LuminaPath.Core.Enums;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.ModelServices;

public sealed record LibrarySummary(int Total, int Completed, int Active);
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
