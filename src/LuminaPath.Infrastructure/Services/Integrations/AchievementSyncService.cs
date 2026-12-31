using LuminaPath.Core.Enums;
using LuminaPath.Core.Extensions;
using LuminaPath.Core.Models;
using LuminaPath.Infrastructure.Helper;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.Settings;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using static LuminaPath.Core.Entities.PSN.PSNTrophy;

namespace LuminaPath.Infrastructure.Services.Integrations;

public sealed partial class AchievementSyncService
{
    private readonly IDbContextFactory<LuminaPathDbContext> _dbContextFactory;
    private readonly ISteamAchievementClient _steamAchievements;
    private readonly IPsnTrophyClient _psnTrophies;
    private readonly ApplicationSettingsService _settings;
    private readonly ILogger<AchievementSyncService> _logger;
    private readonly TimeProvider _timeProvider;

    public AchievementSyncService(
        IDbContextFactory<LuminaPathDbContext> dbContextFactory,
        ISteamAchievementClient steamAchievements,
        IPsnTrophyClient psnTrophies,
        ApplicationSettingsService settings,
        ILogger<AchievementSyncService> logger)
        : this(dbContextFactory, steamAchievements, psnTrophies, settings, logger, TimeProvider.System)
    {
    }

    [ActivatorUtilitiesConstructor]
    public AchievementSyncService(
        IDbContextFactory<LuminaPathDbContext> dbContextFactory,
        ISteamAchievementClient steamAchievements,
        IPsnTrophyClient psnTrophies,
        ApplicationSettingsService settings,
        ILogger<AchievementSyncService> logger,
        TimeProvider timeProvider)
    {
        _dbContextFactory = dbContextFactory;
        _steamAchievements = steamAchievements;
        _psnTrophies = psnTrophies;
        _settings = settings;
        _logger = logger;
        _timeProvider = timeProvider;
    }

    public AchievementSyncService(
        IDbContextFactory<LuminaPathDbContext> dbContextFactory,
        ISteamAchievementClient steamAchievements,
        IPsnTrophyClient psnTrophies,
        ApplicationSettingsService settings,
        ILogger<AchievementSyncService> logger,
        Func<DateTime> utcNow)
        : this(dbContextFactory, steamAchievements, psnTrophies, settings, logger, new DelegateTimeProvider(utcNow))
    {
    }

    private DateTime UtcNow => _timeProvider.GetUtcNow().UtcDateTime;

    public async Task<AchievementSyncResult> SyncSteamAsync(LuminaUser user, CancellationToken cancellationToken = default)
    {
        var result = new AchievementSyncResult();
        var steamId = user.LuminaUserInfo?.SteamId;
        if (string.IsNullOrWhiteSpace(steamId))
        {
            result.Warnings.Add("Steam profile is not connected.");
            return result;
        }

        await using var context = await _dbContextFactory.CreateDbContextAsync(cancellationToken);
        var games = await LoadUserGamesWithAchievementsAsync(context, user.Id, cancellationToken);

        foreach (var game in games)
        {
            var steamAppId = game.ExternalIds.GetExternalId(ExternalMediaProvider.Steam);
            if (!uint.TryParse(steamAppId, out var appId) || appId == 0)
            {
                continue;
            }

            result.GamesScanned++;
            var definitions = await _steamAchievements.GetAchievementSchemaAsync(appId, cancellationToken);
            if (definitions.Count == 0)
            {
                continue;
            }

            var earned = (await _steamAchievements.GetPlayerAchievementsAsync(steamId, appId, cancellationToken))
                .Where(achievement => achievement.Achieved)
                .ToDictionary(achievement => achievement.ApiName, StringComparer.OrdinalIgnoreCase);

            foreach (var definition in definitions)
            {
                var achievement = UpsertDefinition(
                    context,
                    game,
                    BuildCanonicalKey(definition.DisplayName, definition.Description, definition.ApiName),
                    ExternalMediaProvider.Steam,
                    definition.DisplayName,
                    definition.Description,
                    definition.IconUrl,
                    definition.Hidden,
                    UtcNow,
                    result);

                achievement.SteamApiName = definition.ApiName;
                achievement.SteamDisplayName = definition.DisplayName;

                if (earned.TryGetValue(definition.ApiName, out var playerAchievement))
                {
                    UpsertUnlock(
                        achievement,
                        user.Id,
                        ExternalMediaProvider.Steam,
                        definition.ApiName,
                        playerAchievement.UnlockTime,
                        UtcNow,
                        result);
                }
            }
        }

        await context.SaveChangesAsync(cancellationToken);
        return result;
    }

    private const int MaxConcurrentPsnGames = 4;

    public async Task<AchievementSyncResult> SyncPsnAsync(
        LuminaUser user,
        CancellationToken cancellationToken = default,
        Func<PsnTrophyProgress, Task>? onProgress = null)
    {
        var result = new AchievementSyncResult();
        var accountId = user.LuminaUserInfo?.PSNAccountId;
        if (string.IsNullOrWhiteSpace(accountId))
        {
            result.Warnings.Add("PSN profile is not connected.");
            return result;
        }

        var bearerToken = await _settings.GetPsnBearerTokenAsync(cancellationToken);
        if (string.IsNullOrWhiteSpace(bearerToken))
        {
            result.Warnings.Add("PSN bearer token is not configured.");
            return result;
        }

        var trophyTitles = await _psnTrophies.GetUserTrophyTitles(accountId, bearerToken, cancellationToken);
        if (trophyTitles.TrophyTitles.Count == 0)
        {
            result.Warnings.Add("No PSN trophy titles were returned.");
            return result;
        }

        var userId = user.Id;
        var matches = await MatchPsnTitlesAsync(userId, trophyTitles, cancellationToken);
        if (matches.Count == 0)
        {
            result.Warnings.Add("No PSN trophy titles matched games in your library.");
            return result;
        }

        if (onProgress is not null)
            await onProgress(new PsnTrophyProgress(0, matches.Count));

        var options = new ParallelOptions
        {
            MaxDegreeOfParallelism = MaxConcurrentPsnGames,
            CancellationToken = cancellationToken
        };
        using var writer = new SemaphoreSlim(1, 1);
        await Parallel.ForEachAsync(matches, options, async (match, token) =>
        {
            var sets = new List<(TitleTrophyData Definitions, UserTrophyData Unlocks)>();
            foreach (var title in match.DistinctBy(t => (t.NpCommunicationId, t.NpServiceName)))
            {
                var definitions = await _psnTrophies.GetTitleTrophies(
                    title.NpCommunicationId, bearerToken, title.NpServiceName, token);
                if (definitions.Trophies.Count == 0) continue;

                var unlocks = await _psnTrophies.GetUserTrophiesEarnedForTitle(
                    accountId, title.NpCommunicationId, bearerToken, title.NpServiceName, token);
                sets.Add((definitions, unlocks));
            }

            // Only downloads overlap. Keep EF tracking, counters and UI notifications in commit order.
            await writer.WaitAsync(token);
            try
            {
                if (sets.Count > 0)
                {
                    await using var context = await _dbContextFactory.CreateDbContextAsync(token);
                    var game = await context.Games
                        .Include(g => g.Achievements!)
                            .ThenInclude(a => a.UserAchievements.Where(u => u.LuminaUserId == userId))
                        .AsSplitQuery()
                        .SingleAsync(g => g.Id == match.Key && g.MyGames!.Any(m => m.LuminaUserId == userId), token);
                    foreach (var (definitions, unlocks) in sets)
                        ApplyPsnTrophies(context, game, userId, definitions, unlocks, result);

                    await context.SaveChangesAsync(token);
                }

                result.GamesScanned++;
                if (onProgress is not null)
                    await onProgress(new PsnTrophyProgress(result.GamesScanned, matches.Count));
            }
            finally
            {
                writer.Release();
            }
        });
        return result;
    }

    private async Task<List<IGrouping<int, TrophyTitle>>> MatchPsnTitlesAsync(
        string userId, TrophyData trophyTitles, CancellationToken cancellationToken)
    {
        await using var context = await _dbContextFactory.CreateDbContextAsync(cancellationToken);
        var games = await context.Games.AsNoTracking()
            .Where(game => game.MyGames!.Any(entry => entry.LuminaUserId == userId))
            .Select(game => new PsnGame(game.Id, Normalize(game.Name), game.Platforms,
                game.ExternalIds.Where(id => id.Provider == ExternalMediaProvider.Psn)
                    .Select(id => id.ExternalId).FirstOrDefault()))
            .ToListAsync(cancellationToken);
        var byId = games.Where(g => g.PsnId is not null).ToLookup(g => g.PsnId!, StringComparer.OrdinalIgnoreCase);
        var byName = games.ToLookup(g => g.NormalizedName);

        // Multiple trophy sets can belong to one library game. Save them together.
        return trophyTitles.TrophyTitles
            .Where(title => !string.IsNullOrWhiteSpace(title.NpCommunicationId))
            .Select(title => (Game: MatchPsnGame(byId, byName, title), Title: title))
            .Where(match => match.Game is not null)
            .GroupBy(match => match.Game!.Id, match => match.Title)
            .ToList();
    }

    private void ApplyPsnTrophies(
        LuminaPathDbContext context, Game game, string userId,
        TitleTrophyData definitions, UserTrophyData unlocks, AchievementSyncResult result)
    {
        var earned = unlocks.Trophies
            .Where(trophy => trophy.Earned)
            // Earned trophies may omit the group. IDs are unique within the title.
            .GroupBy(trophy => trophy.TrophyId)
            .ToDictionary(group => group.Key, group => group.First());

        foreach (var trophy in definitions.Trophies)
        {
            var achievement = UpsertDefinition(
                context,
                game,
                BuildCanonicalKey(trophy.TrophyName, trophy.TrophyDetail, $"{trophy.TrophyGroupId}:{trophy.TrophyId}"),
                ExternalMediaProvider.Psn,
                trophy.TrophyName,
                trophy.TrophyDetail,
                trophy.TrophyIconUrl,
                trophy.TrophyHidden,
                UtcNow,
                result);

            achievement.PsnTrophyId = trophy.TrophyId;
            achievement.PsnGroupId = trophy.TrophyGroupId;
            achievement.PsnTrophyType = trophy.TrophyType;

            var sourceId = PsnSourceId(trophy.TrophyId, trophy.TrophyGroupId);
            if (earned.TryGetValue(trophy.TrophyId, out var userTrophy))
            {
                UpsertUnlock(
                    achievement,
                    userId,
                    ExternalMediaProvider.Psn,
                    sourceId,
                    userTrophy.EarnedDateTime,
                    UtcNow,
                    result);
            }
        }
    }

    private static async Task<List<Game>> LoadUserGamesWithAchievementsAsync(
        LuminaPathDbContext context,
        string userId,
        CancellationToken cancellationToken)
    {
        return await context.Games
            .Include(game => game.ExternalIds)
            .Include(game => game.Achievements!)
                .ThenInclude(achievement => achievement.UserAchievements)
            .AsSplitQuery()
            .Where(game => game.MyGames!.Any(myGame => myGame.LuminaUserId == userId))
            .ToListAsync(cancellationToken);
    }
}
