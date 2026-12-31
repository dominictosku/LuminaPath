using LuminaPath.Core.Dtos;
using LuminaPath.Core.Models;
using LuminaPath.Core.Models.Base;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.Search;

public sealed class GlobalSearchService : IGlobalSearchService
{
    private readonly IDbContextFactory<LuminaPathDbContext> _dbContextFactory;

    public GlobalSearchService(IDbContextFactory<LuminaPathDbContext> dbContextFactory)
    {
        _dbContextFactory = dbContextFactory;
    }

    public async Task<IReadOnlyList<GlobalSearchResultDto>> SearchAsync(
        string userId,
        string? query,
        int limit = 12,
        CancellationToken cancellationToken = default)
    {
        var normalizedQuery = (query ?? string.Empty).Trim();
        if (normalizedQuery.Length < 2)
        {
            return [];
        }

        limit = Math.Clamp(limit, 1, 25);

        await using var dbContext = await _dbContextFactory.CreateDbContextAsync(cancellationToken);
        var hits = new List<SearchHit>();
        var candidateCap = Math.Max(limit * 4, 50);

        await AddGameHits(dbContext, userId, normalizedQuery, candidateCap, hits, cancellationToken);
        await AddAnimeHits(dbContext, userId, normalizedQuery, candidateCap, hits, cancellationToken);
        await AddMovieHits(dbContext, userId, normalizedQuery, candidateCap, hits, cancellationToken);
        await AddSeriesHits(dbContext, userId, normalizedQuery, candidateCap, hits, cancellationToken);
        await AddQuestHits(dbContext, userId, normalizedQuery, candidateCap, hits, cancellationToken);

        return hits
            .OrderByDescending(hit => hit.Score)
            .ThenBy(hit => hit.Result.Title)
            .Take(limit)
            .Select(hit => hit.Result)
            .ToList();
    }

    private static async Task AddGameHits(
        LuminaPathDbContext dbContext,
        string userId,
        string query,
        int candidateCap,
        List<SearchHit> hits,
        CancellationToken cancellationToken)
    {
        var pattern = BuildEscapedLikePattern(query);

        var queryable = dbContext.MyGames
            .AsNoTracking()
            .Include(myGame => myGame.Game)
            .Where(myGame => myGame.LuminaUserId == userId);

        if (dbContext.Database.IsNpgsql())
        {
            queryable = queryable.Where(myGame =>
                (myGame.PersonalNotes != null && EF.Functions.ILike(myGame.PersonalNotes, pattern, "\\"))
                || (myGame.Game != null && (
                    EF.Functions.ILike(myGame.Game.Name, pattern, "\\")
                    || (myGame.Game.Description != null && EF.Functions.ILike(myGame.Game.Description, pattern, "\\"))
                    || myGame.Game.Genres.Any(genre => EF.Functions.ILike(genre, pattern, "\\"))
                )))
                .Take(candidateCap);
        }

        var games = await queryable.ToListAsync(cancellationToken);

        foreach (var myGame in games)
        {
            var game = myGame.Game;
            var title = game?.Name ?? "Untitled game";
            var score = Score(query, title, myGame.PersonalNotes, game?.Description, GenresText(game));
            if (score == 0)
            {
                continue;
            }

            var noteMatch = Matches(myGame.PersonalNotes, query);
            hits.Add(new SearchHit(
                score + (noteMatch ? 10 : 0),
                new GlobalSearchResultDto
                {
                    Kind = noteMatch ? "note" : "library",
                    Title = title,
                    Subtitle = $"{myGame.Status} game",
                    MatchedText = FirstSnippet(query,
                        ("Notes", myGame.PersonalNotes),
                        ("Description", game?.Description),
                        ("Genres", GenresText(game))),
                    Route = $"/library/games/{myGame.GameId}",
                    Icon = noteMatch ? "document-text-outline" : "game-controller-outline",
                    MediaKind = "games",
                    MediaId = myGame.GameId,
                    LibraryEntryId = myGame.Id
                }));
        }
    }

    private static async Task AddAnimeHits(
        LuminaPathDbContext dbContext,
        string userId,
        string query,
        int candidateCap,
        List<SearchHit> hits,
        CancellationToken cancellationToken)
    {
        var pattern = BuildEscapedLikePattern(query);

        var queryable = dbContext.MyAnimes
            .AsNoTracking()
            .Include(myAnime => myAnime.Anime)
            .Where(myAnime => myAnime.LuminaUserId == userId);

        if (dbContext.Database.IsNpgsql())
        {
            queryable = queryable.Where(myAnime =>
                myAnime.Anime != null && (
                    EF.Functions.ILike(myAnime.Anime.Name, pattern, "\\")
                    || (myAnime.Anime.Description != null && EF.Functions.ILike(myAnime.Anime.Description, pattern, "\\"))
                    || myAnime.Anime.Genres.Any(genre => EF.Functions.ILike(genre, pattern, "\\"))
                ))
                .Take(candidateCap);
        }

        var animes = await queryable.ToListAsync(cancellationToken);
        foreach (var myAnime in animes)
        {
            TryAddMediaHit(query, hits, myAnime.Anime, myAnime.Status.ToString(), "anime", "animes", myAnime.AnimeId, myAnime.Id, "sparkles-outline");
        }
    }

    private static async Task AddMovieHits(
        LuminaPathDbContext dbContext,
        string userId,
        string query,
        int candidateCap,
        List<SearchHit> hits,
        CancellationToken cancellationToken)
    {
        var pattern = BuildEscapedLikePattern(query);

        var queryable = dbContext.MyMovies
            .AsNoTracking()
            .Include(myMovie => myMovie.Movie)
            .Where(myMovie => myMovie.LuminaUserId == userId);

        if (dbContext.Database.IsNpgsql())
        {
            queryable = queryable.Where(myMovie =>
                myMovie.Movie != null && (
                    EF.Functions.ILike(myMovie.Movie.Name, pattern, "\\")
                    || (myMovie.Movie.Description != null && EF.Functions.ILike(myMovie.Movie.Description, pattern, "\\"))
                    || myMovie.Movie.Genres.Any(genre => EF.Functions.ILike(genre, pattern, "\\"))
                ))
                .Take(candidateCap);
        }

        var movies = await queryable.ToListAsync(cancellationToken);
        foreach (var myMovie in movies)
        {
            TryAddMediaHit(query, hits, myMovie.Movie, myMovie.Status.ToString(), "movie", "movies", myMovie.MovieId, myMovie.Id, "film-outline");
        }
    }

    private static async Task AddSeriesHits(
        LuminaPathDbContext dbContext,
        string userId,
        string query,
        int candidateCap,
        List<SearchHit> hits,
        CancellationToken cancellationToken)
    {
        var pattern = BuildEscapedLikePattern(query);

        var queryable = dbContext.MySeries
            .AsNoTracking()
            .Include(mySeries => mySeries.Series)
            .Where(mySeries => mySeries.LuminaUserId == userId);

        if (dbContext.Database.IsNpgsql())
        {
            queryable = queryable.Where(mySeries =>
                mySeries.Series != null && (
                    EF.Functions.ILike(mySeries.Series.Name, pattern, "\\")
                    || (mySeries.Series.Description != null && EF.Functions.ILike(mySeries.Series.Description, pattern, "\\"))
                    || mySeries.Series.Genres.Any(genre => EF.Functions.ILike(genre, pattern, "\\"))
                ))
                .Take(candidateCap);
        }

        var seriesItems = await queryable.ToListAsync(cancellationToken);
        foreach (var mySeries in seriesItems)
        {
            TryAddMediaHit(query, hits, mySeries.Series, mySeries.Status.ToString(), "series", "series", mySeries.SeriesId, mySeries.Id, "tv-outline");
        }
    }

    private static void TryAddMediaHit(
        string query,
        List<SearchHit> hits,
        Core.Models.Base.Media? media,
        string status,
        string singularLabel,
        string routeKind,
        int mediaId,
        int libraryEntryId,
        string icon)
    {
        var title = media?.Name ?? $"Untitled {singularLabel}";
        var score = Score(query, title, media?.Description, GenresText(media));
        if (score == 0)
        {
            return;
        }

        hits.Add(new SearchHit(
            score,
            new GlobalSearchResultDto
            {
                Kind = "library",
                Title = title,
                Subtitle = $"{status} {singularLabel}",
                MatchedText = FirstSnippet(query,
                    ("Description", media?.Description),
                    ("Genres", GenresText(media))),
                Route = $"/library/{routeKind}/{mediaId}",
                Icon = icon,
                MediaKind = routeKind,
                MediaId = mediaId,
                LibraryEntryId = libraryEntryId
            }));
    }

    private static async Task AddQuestHits(
        LuminaPathDbContext dbContext,
        string userId,
        string query,
        int candidateCap,
        List<SearchHit> hits,
        CancellationToken cancellationToken)
    {
        var pattern = BuildEscapedLikePattern(query);

        var queryable = dbContext.Quests
            .AsNoTracking()
            .Include(quest => quest.Subtasks)
            .Include(quest => quest.MyGame)
                .ThenInclude(myGame => myGame!.Game)
            .Include(quest => quest.Skill)
            .Include(quest => quest.QuestFolder)
            .Where(quest => quest.LuminaUserId == userId);

        if (dbContext.Database.IsNpgsql())
        {
            queryable = queryable.Where(quest =>
                EF.Functions.ILike(quest.Title, pattern, "\\")
                || (quest.Notes != null && EF.Functions.ILike(quest.Notes, pattern, "\\"))
                || quest.Tags.Any(tag => EF.Functions.ILike(tag, pattern, "\\"))
                || (quest.MyGame != null && quest.MyGame.Game != null && EF.Functions.ILike(quest.MyGame.Game.Name, pattern, "\\"))
                || (quest.Skill != null && EF.Functions.ILike(quest.Skill.Name, pattern, "\\"))
                || (quest.QuestFolder != null && EF.Functions.ILike(quest.QuestFolder.Name, pattern, "\\"))
                || quest.Subtasks.Any(subtask => EF.Functions.ILike(subtask.Title, pattern, "\\")))
                .Take(candidateCap);
        }

        var quests = await queryable.ToListAsync(cancellationToken);

        foreach (var quest in quests)
        {
            var tags = string.Join(", ", quest.Tags);
            var subtasks = string.Join(", ", quest.Subtasks.Select(subtask => subtask.Title));
            var score = Score(
                query,
                quest.Title,
                quest.Notes,
                tags,
                quest.MyGame?.Game?.Name,
                quest.Skill?.Name,
                quest.QuestFolder?.Name,
                subtasks);
            if (score == 0)
            {
                continue;
            }

            var noteMatch = Matches(quest.Notes, query);
            hits.Add(new SearchHit(
                score + (noteMatch ? 10 : 0),
                new GlobalSearchResultDto
                {
                    Kind = "quest",
                    Title = quest.Title,
                    Subtitle = quest.MyGame?.Game?.Name ?? quest.Skill?.Name ?? quest.QuestFolder?.Name ?? "Quest",
                    MatchedText = FirstSnippet(query,
                        ("Notes", quest.Notes),
                        ("Tags", tags),
                        ("Subtasks", subtasks)),
                    Route = $"/quests?questId={quest.Id}",
                    Icon = noteMatch ? "document-text-outline" : "sparkles-outline",
                    QuestId = quest.Id,
                    LibraryEntryId = quest.MyGameId,
                    MediaKind = "quests"
                }));
        }
    }

    private static int Score(string query, params string?[] fields)
    {
        var score = 0;
        for (var index = 0; index < fields.Length; index++)
        {
            var field = fields[index];
            if (!Matches(field, query))
            {
                continue;
            }

            score = Math.Max(score, index switch
            {
                0 => 100,
                1 => 70,
                _ => 40
            });
        }

        return score;
    }

    private static bool Matches(string? value, string query)
    {
        return !string.IsNullOrWhiteSpace(value)
            && value.Contains(query, StringComparison.OrdinalIgnoreCase);
    }

    private static string? FirstSnippet(string query, params (string Label, string? Value)[] fields)
    {
        foreach (var (label, value) in fields)
        {
            if (!Matches(value, query))
            {
                continue;
            }

            return $"{label}: {Excerpt(value!, query)}";
        }

        return null;
    }

    private static string Excerpt(string value, string query)
    {
        var index = value.IndexOf(query, StringComparison.OrdinalIgnoreCase);
        if (index < 0)
        {
            return value.Length <= 140 ? value : $"{value[..137]}...";
        }

        var start = Math.Max(0, index - 42);
        var end = Math.Min(value.Length, index + query.Length + 72);
        var prefix = start > 0 ? "..." : string.Empty;
        var suffix = end < value.Length ? "..." : string.Empty;
        return $"{prefix}{value[start..end].Trim()}{suffix}";
    }

    private static string BuildEscapedLikePattern(string query)
    {
        var escaped = query
            .Replace("\\", "\\\\", StringComparison.Ordinal)
            .Replace("%", "\\%", StringComparison.Ordinal)
            .Replace("_", "\\_", StringComparison.Ordinal);
        return $"%{escaped}%";
    }

    private static string GenresText(Core.Models.Base.Media? media)
    {
        return media is null ? string.Empty : string.Join(", ", media.Genres);
    }

    private sealed record SearchHit(int Score, GlobalSearchResultDto Result);
}
