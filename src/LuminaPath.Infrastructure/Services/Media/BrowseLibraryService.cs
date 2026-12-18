using LuminaPath.Core.Dtos;
using LuminaPath.Core.Models;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.Application;

public sealed class BrowseLibraryService
{
    private const int MaxReleaseItems = 200;

    private readonly IDbContextFactory<LuminaPathDbContext> _dbContextFactory;

    public BrowseLibraryService(IDbContextFactory<LuminaPathDbContext> dbContextFactory)
    {
        _dbContextFactory = dbContextFactory;
    }

    public async Task<IReadOnlyList<BrowseItemDto>> GetGameReleasesAsync(string? userId, CancellationToken cancellationToken)
    {
        await using var context = await _dbContextFactory.CreateDbContextAsync(cancellationToken);

        var games = await context.Games
            .AsNoTracking()
            .Include(game => game.Image)
            .Where(game => game.ReleaseDate != null && game.ParentGameId == null)
            .OrderByDescending(game => game.ReleaseDate)
            .Take(MaxReleaseItems)
            .ToListAsync(cancellationToken);

        if (games.Count == 0)
        {
            return Array.Empty<BrowseItemDto>();
        }

        var gameIds = games.Select(game => game.Id).ToList();

        var addedCounts = await context.MyGames
            .AsNoTracking()
            .Where(myGame => gameIds.Contains(myGame.GameId))
            .GroupBy(myGame => myGame.GameId)
            .Select(group => new
            {
                GameId = group.Key,
                Count = group.Select(myGame => myGame.LuminaUserId).Distinct().Count()
            })
            .ToDictionaryAsync(row => row.GameId, row => row.Count, cancellationToken);

        var userEntries = new Dictionary<int, MyGame>();
        if (!string.IsNullOrWhiteSpace(userId))
        {
            var myGames = await context.MyGames
                .AsNoTracking()
                .Include(myGame => myGame.MyGameInfo)
                .Where(myGame => myGame.LuminaUserId == userId && gameIds.Contains(myGame.GameId))
                .ToListAsync(cancellationToken);

            foreach (var entry in myGames)
            {
                userEntries.TryAdd(entry.GameId, entry);
            }
        }

        return games
            .Select(game => new BrowseItemDto
            {
                Id = game.Id,
                Name = game.Name,
                Description = game.Description,
                Genre = string.Join(", ", game.Genres),
                ReleaseDate = game.ReleaseDate,
                Kind = "games",
                AddedCount = addedCounts.GetValueOrDefault(game.Id),
                Image = game.Image,
                Platforms = (int)game.Platforms,
                Playtime = game.Playtime,
                LibraryEntry = userEntries.TryGetValue(game.Id, out var entry) ? MapGameEntry(entry) : null
            })
            .OrderByDescending(item => item.ReleaseDate)
            .ThenByDescending(item => item.AddedCount)
            .ToList();
    }

    public async Task<IReadOnlyList<BrowseItemDto>> GetAnimeReleasesAsync(string? userId, CancellationToken cancellationToken)
    {
        await using var context = await _dbContextFactory.CreateDbContextAsync(cancellationToken);

        var animes = await context.Animes
            .AsNoTracking()
            .Include(anime => anime.Image)
            .Where(anime => anime.ReleaseDate != null && anime.ParentAnimeId == null)
            .OrderByDescending(anime => anime.ReleaseDate)
            .Take(MaxReleaseItems)
            .ToListAsync(cancellationToken);

        if (animes.Count == 0)
        {
            return Array.Empty<BrowseItemDto>();
        }

        var animeIds = animes.Select(anime => anime.Id).ToList();

        var addedCounts = await context.MyAnimes
            .AsNoTracking()
            .Where(myAnime => animeIds.Contains(myAnime.AnimeId))
            .GroupBy(myAnime => myAnime.AnimeId)
            .Select(group => new
            {
                AnimeId = group.Key,
                Count = group.Select(myAnime => myAnime.LuminaUserId).Distinct().Count()
            })
            .ToDictionaryAsync(row => row.AnimeId, row => row.Count, cancellationToken);

        var userEntries = new Dictionary<int, MyAnime>();
        if (!string.IsNullOrWhiteSpace(userId))
        {
            var myAnimes = await context.MyAnimes
                .AsNoTracking()
                .Where(myAnime => myAnime.LuminaUserId == userId && animeIds.Contains(myAnime.AnimeId))
                .ToListAsync(cancellationToken);

            foreach (var entry in myAnimes)
            {
                userEntries.TryAdd(entry.AnimeId, entry);
            }
        }

        return animes
            .Select(anime => new BrowseItemDto
            {
                Id = anime.Id,
                Name = anime.Name,
                Description = anime.Description,
                Genre = string.Join(", ", anime.Genres),
                ReleaseDate = anime.ReleaseDate,
                Kind = "animes",
                AddedCount = addedCounts.GetValueOrDefault(anime.Id),
                Image = anime.Image,
                EpisodeCount = anime.EpisodeCount,
                ExpectedWatchTimePerEpisodeMinutes = anime.ExpectedWatchTimePerEpisodeMinutes,
                ExpectedWatchTimeMinutes = anime.ExpectedWatchTimeMinutes,
                LibraryEntry = userEntries.TryGetValue(anime.Id, out var entry) ? MapAnimeEntry(entry) : null
            })
            .OrderByDescending(item => item.ReleaseDate)
            .ThenByDescending(item => item.AddedCount)
            .ToList();
    }

    private static BrowseUserEntryDto MapGameEntry(MyGame entry)
        => new()
        {
            Id = entry.Id,
            Priority = entry.Priority,
            Rating = entry.Rating,
            StartDate = entry.StartDate,
            EndDate = entry.EndDate,
            Status = (int)entry.Status,
            TimeSpend = entry.TimeSpend,
            PersonalNotes = entry.PersonalNotes,
            MyGameInfo = entry.MyGameInfo is null
                ? null
                : new BrowseGameInfoDto
                {
                    TrackedHours = entry.MyGameInfo.TrackedHours
                }
        };

    private static BrowseUserEntryDto MapAnimeEntry(MyAnime entry)
        => new()
        {
            Id = entry.Id,
            Priority = entry.Priority,
            Rating = entry.Rating,
            StartDate = entry.StartDate,
            EndDate = entry.EndDate,
            Status = (int)entry.Status,
            TimeSpend = entry.TimeSpend,
            CurrentWatchTimeMinutes = entry.CurrentWatchTimeMinutes,
            CurrentEpisode = entry.CurrentEpisode
        };
}
