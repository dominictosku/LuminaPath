using LuminaPath.Core.Enums;
using LuminaPath.Core.Models;
using LuminaPath.Core.Models.ThirdParty;
using LuminaPath.Infrastructure.Helper;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.Imports;

public sealed partial class GameImportPipeline
{
    private static readonly ExternalMediaProvider[] ExternalIdImportOrder =
    [
        ExternalMediaProvider.Psn,
        ExternalMediaProvider.Steam,
        ExternalMediaProvider.Igdb,
        ExternalMediaProvider.Rawg
    ];

    private static IQueryable<Game> LoadGames(LuminaPathDbContext context, string userId)
    {
        return context.Games
            .Include(game => game.ExternalIds)
            .Include(game => game.MyGames!.Where(myGame => myGame.LuminaUserId == userId))
                .ThenInclude(myGame => myGame.MyGameInfo)
            .AsSplitQuery();
    }

    private sealed class GameLookupIndex
    {
        private readonly Dictionary<(ExternalMediaProvider Provider, string ExternalId), Game> _byExternalId = new(ExternalIdKeyComparer.Instance);
        private readonly Dictionary<string, Game> _byName = new(StringComparer.OrdinalIgnoreCase);

        public GameLookupIndex(IEnumerable<Game> games)
        {
            foreach (var game in games)
            {
                Register(game);
            }
        }

        public void Register(Game game)
        {
            if (!string.IsNullOrWhiteSpace(game.Name))
            {
                _byName.TryAdd(game.Name, game);
            }

            RegisterExternalIds(game);
        }

        public void RegisterExternalIds(Game game)
        {
            if (game.ExternalIds is null)
            {
                return;
            }

            foreach (var ext in game.ExternalIds)
            {
                if (!string.IsNullOrWhiteSpace(ext.ExternalId))
                {
                    _byExternalId.TryAdd((ext.Provider, ext.ExternalId), game);
                }
            }
        }

        public Game? FindGame(GameImportItem item)
        {
            foreach (var candidateExternalId in GetExternalIds(item))
            {
                if (_byExternalId.TryGetValue((candidateExternalId.Key, candidateExternalId.Value), out var byExternalId))
                {
                    return byExternalId;
                }
            }

            return !string.IsNullOrWhiteSpace(item.Name) && _byName.TryGetValue(item.Name, out var byName)
                ? byName
                : null;
        }

        private sealed class ExternalIdKeyComparer : IEqualityComparer<(ExternalMediaProvider Provider, string ExternalId)>
        {
            public static readonly ExternalIdKeyComparer Instance = new();

            public bool Equals((ExternalMediaProvider Provider, string ExternalId) x, (ExternalMediaProvider Provider, string ExternalId) y)
                => x.Provider == y.Provider && string.Equals(x.ExternalId, y.ExternalId, StringComparison.OrdinalIgnoreCase);

            public int GetHashCode((ExternalMediaProvider Provider, string ExternalId) obj)
                => HashCode.Combine(obj.Provider, StringComparer.OrdinalIgnoreCase.GetHashCode(obj.ExternalId));
        }
    }

    private static Game CreateGame(GameImportItem item, HashSet<string> names)
    {
        var primaryExternalId = GetExternalIds(item).FirstOrDefault();
        var game = new Game
        {
            Name = ResolveUniqueName(
                item.Name.Trim(),
                names,
                primaryExternalId.Key == default ? null : primaryExternalId.Key,
                primaryExternalId.Value),
            Source = item.Source,
        };

        names.Add(game.Name);
        ApplyGameValues(game, item);
        return game;
    }

    private static void ApplyGameValues(Game game, GameImportItem item)
    {
        game.Description = item.Description ?? game.Description;
        game.Source = string.IsNullOrWhiteSpace(item.Source) ? game.Source : item.Source;
        game.ReleaseDate = item.ReleaseDate ?? game.ReleaseDate;
        game.Playtime = item.Playtime ?? game.Playtime;

        if (item.Platforms != 0)
        {
            game.Platforms = game.Platforms == 0
                ? item.Platforms
                : game.Platforms | item.Platforms;
        }

        if (item.Genres.Count > 0)
        {
            game.Genres = item.Genres;
        }
    }

    private static void ApplyMyGameValues(MyGame myGame, GameImportItem item)
    {
        myGame.Status = item.Status;
        myGame.Priority = item.Priority;
        myGame.Rating = item.Rating ?? myGame.Rating;
        myGame.StartDate = item.StartDate ?? myGame.StartDate;
        myGame.EndDate = item.EndDate ?? myGame.EndDate;
        myGame.TimeSpend = item.TimeSpend ?? myGame.TimeSpend;
        myGame.PersonalNotes = string.IsNullOrWhiteSpace(item.PersonalNotes)
            ? myGame.PersonalNotes
            : item.PersonalNotes;

        if (item.FirstPlayed.HasValue || item.LastPlayed.HasValue || item.TrackedHours.HasValue)
        {
            myGame.MyGameInfo ??= new MyGameInfo
            {
                FirstPlayed = UtcDateTime.Normalize(DateTime.MinValue),
                LastPlayed = UtcDateTime.Normalize(DateTime.MinValue)
            };

            myGame.MyGameInfo.FirstPlayed = item.FirstPlayed ?? myGame.MyGameInfo.FirstPlayed;
            myGame.MyGameInfo.LastPlayed = item.LastPlayed ?? myGame.MyGameInfo.LastPlayed;
            myGame.MyGameInfo.TrackedHours = item.TrackedHours ?? myGame.MyGameInfo.TrackedHours;
        }
    }

    private static void EnsureExternalId(Game game, GameImportItem item)
    {
        game.ExternalIds ??= new List<MediaExternalId>();
        foreach (var candidateExternalId in GetExternalIds(item))
        {
            if (game.ExternalIds.Any(externalId =>
                    externalId.Provider == candidateExternalId.Key
                    && externalId.ExternalId.Equals(candidateExternalId.Value, StringComparison.OrdinalIgnoreCase)))
            {
                continue;
            }

            game.ExternalIds.Add(new MediaExternalId
            {
                Provider = candidateExternalId.Key,
                ExternalId = candidateExternalId.Value
            });
        }
    }

    private static string? NormalizeExternalId(string? externalId)
        => string.IsNullOrWhiteSpace(externalId) ? null : externalId.Trim();

    private static IEnumerable<KeyValuePair<ExternalMediaProvider, string>> GetExternalIds(GameImportItem item)
    {
        var returnedProviders = new HashSet<ExternalMediaProvider>();

        foreach (var provider in ExternalIdImportOrder)
        {
            if (item.ExternalIds.TryGetValue(provider, out var externalId))
            {
                var normalizedExternalId = NormalizeExternalId(externalId);
                if (!string.IsNullOrWhiteSpace(normalizedExternalId))
                {
                    returnedProviders.Add(provider);
                    yield return new KeyValuePair<ExternalMediaProvider, string>(provider, normalizedExternalId);
                }
            }
        }

        foreach (var externalId in item.ExternalIds)
        {
            if (returnedProviders.Contains(externalId.Key))
            {
                continue;
            }

            var normalizedExternalId = NormalizeExternalId(externalId.Value);
            if (!string.IsNullOrWhiteSpace(normalizedExternalId))
            {
                returnedProviders.Add(externalId.Key);
                yield return new KeyValuePair<ExternalMediaProvider, string>(externalId.Key, normalizedExternalId);
            }
        }

        var fallbackExternalId = NormalizeExternalId(item.ExternalId);
        if (item.ExternalProvider is not null
            && !returnedProviders.Contains(item.ExternalProvider.Value)
            && !string.IsNullOrWhiteSpace(fallbackExternalId))
        {
            yield return new KeyValuePair<ExternalMediaProvider, string>(item.ExternalProvider.Value, fallbackExternalId);
        }
    }

    private static string GetImportKey(GameImportItem item)
    {
        var externalId = GetExternalIds(item).FirstOrDefault();
        if (externalId.Key != default && !string.IsNullOrWhiteSpace(externalId.Value))
        {
            return $"{externalId.Key}:{externalId.Value}";
        }

        return $"name:{item.Name.Trim()}";
    }

    private static string ResolveUniqueName(
        string desired,
        HashSet<string> names,
        ExternalMediaProvider? provider,
        string? externalId)
    {
        if (!names.Contains(desired))
        {
            return desired;
        }

        var suffix = provider is null || string.IsNullOrWhiteSpace(externalId)
            ? "Import"
            : $"{provider} {externalId}";

        return $"{desired} ({suffix})";
    }
}
