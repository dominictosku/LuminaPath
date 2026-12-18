using LuminaPath.Core.Enums;
using LuminaPath.Core.Models;
using LuminaPath.Core.Models.ThirdParty;
using LuminaPath.Infrastructure.Helper;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.Imports;

public sealed partial class GameImportPipeline
{
    private static IQueryable<Game> LoadGames(LuminaPathDbContext context, string userId)
    {
        return context.Games
            .Include(game => game.ExternalIds)
            .Include(game => game.MyGames!.Where(myGame => myGame.LuminaUserId == userId))
                .ThenInclude(myGame => myGame.MyGameInfo)
            .AsSplitQuery();
    }

    private static void ApplyGameValues(Game game, GameImportItem item)
    {
        game.Description = item.Description ?? game.Description;
        // Play history should not replace the catalog source of an existing game.
        if (item.ExternalProvider != ExternalMediaProvider.Psn && !string.IsNullOrWhiteSpace(item.Source))
            game.Source = item.Source;
        game.ReleaseDate = item.ReleaseDate ?? game.ReleaseDate;
        game.Playtime = item.Playtime ?? game.Playtime;

        if (item.Platforms != 0)
        {
            game.Platforms |= item.Platforms;
        }

        if (item.Genres.Count > 0)
        {
            game.Genres = item.Genres;
        }
    }

    private static void ApplyMyGameValues(MyGame myGame, GameImportItem item)
    {
        myGame.Status = item.Status ?? myGame.Status;
        myGame.Priority = item.Priority ?? myGame.Priority;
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

    private static IEnumerable<KeyValuePair<ExternalMediaProvider, string>> GetExternalIds(GameImportItem item)
    {
        foreach (var (provider, id) in item.ExternalIds)
        {
            if (!string.IsNullOrWhiteSpace(id))
                yield return new(provider, id.Trim());
        }

        // Steam and PSN supply one provider ID. A workbook supplies a dictionary.
        if (item.ExternalProvider is { } source && !item.ExternalIds.ContainsKey(source)
            && !string.IsNullOrWhiteSpace(item.ExternalId))
            yield return new(source, item.ExternalId.Trim());
    }
}
