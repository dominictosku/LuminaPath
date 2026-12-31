using System.Globalization;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Models;
using LuminaPath.Core.Models.ThirdParty;
using LuminaPath.Infrastructure.Helper;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.Imports;

public sealed partial class GameImportPipeline
{
    private const string GameScope = "Game";
    private const string LibraryScope = "Library";

    private static IQueryable<Game> LoadGames(LuminaPathDbContext context, string userId)
    {
        return context.Games
            .Include(game => game.ExternalIds)
            .Include(game => game.MyGames!.Where(myGame => myGame.LuminaUserId == userId))
                .ThenInclude(myGame => myGame.MyGameInfo)
            .AsSplitQuery();
    }

    private static void ApplyNewGameValues(Game game, GameImportItem item, List<GameImportFieldChange> changes)
    {
        AddChange(changes, GameScope, "Title", null, game.Name);
        if (!string.IsNullOrWhiteSpace(game.Source))
        {
            AddChange(changes, GameScope, "Source", null, game.Source);
        }

        if (item.Description is not null)
        {
            game.Description = item.Description;
            if (!string.IsNullOrWhiteSpace(item.Description))
            {
                AddChange(changes, GameScope, "Description", null, Truncate(item.Description));
            }
        }

        if (item.ReleaseDate.HasValue)
        {
            game.ReleaseDate = item.ReleaseDate;
            AddChange(changes, GameScope, "Release date", null, FormatDate(item.ReleaseDate));
        }

        if (item.Playtime.HasValue)
        {
            game.Playtime = item.Playtime;
            AddChange(changes, GameScope, "Estimated playtime", null, $"{item.Playtime.Value} h");
        }

        if (item.Platforms != 0)
        {
            game.Platforms = item.Platforms;
            AddChange(changes, GameScope, "Platforms", null, FormatPlatforms(game.Platforms));
        }

        if (item.Genres.Count > 0)
        {
            game.Genres = item.Genres;
            AddChange(changes, GameScope, "Genres", null, FormatGenres(game.Genres));
        }
    }

    private static bool ApplyGameChanges(Game game, GameImportItem item, List<GameImportFieldChange> changes)
    {
        var changed = false;

        if (item.Description is not null && !string.Equals(game.Description, item.Description, StringComparison.Ordinal))
        {
            AddChange(changes, GameScope, "Description", Truncate(game.Description), Truncate(item.Description));
            game.Description = item.Description;
            changed = true;
        }

        // Play history should not replace the catalog source of an existing game.
        if (item.ExternalProvider != ExternalMediaProvider.Psn
            && !string.IsNullOrWhiteSpace(item.Source)
            && !string.Equals(game.Source, item.Source, StringComparison.Ordinal))
        {
            AddChange(changes, GameScope, "Source", NullIfWhiteSpace(game.Source), item.Source);
            game.Source = item.Source;
            changed = true;
        }

        if (item.ReleaseDate.HasValue && !DatesEqual(game.ReleaseDate, item.ReleaseDate))
        {
            AddChange(changes, GameScope, "Release date", FormatDate(game.ReleaseDate), FormatDate(item.ReleaseDate));
            game.ReleaseDate = item.ReleaseDate;
            changed = true;
        }

        if (item.Playtime.HasValue && game.Playtime != item.Playtime)
        {
            AddChange(changes, GameScope, "Estimated playtime",
                game.Playtime.HasValue ? $"{game.Playtime.Value} h" : null,
                $"{item.Playtime.Value} h");
            game.Playtime = item.Playtime;
            changed = true;
        }

        if (item.Platforms != 0)
        {
            var mergedPlatforms = game.Platforms | item.Platforms;
            if (mergedPlatforms != game.Platforms)
            {
                AddChange(changes, GameScope, "Platforms", FormatPlatforms(game.Platforms), FormatPlatforms(mergedPlatforms));
                game.Platforms = mergedPlatforms;
                changed = true;
            }
        }

        if (item.Genres.Count > 0 && !GenresEqual(game.Genres, item.Genres))
        {
            AddChange(changes, GameScope, "Genres", FormatGenres(game.Genres), FormatGenres(item.Genres));
            game.Genres = item.Genres;
            changed = true;
        }

        return changed;
    }

    private static void ApplyNewMyGameValues(MyGame myGame, GameImportItem item, List<GameImportFieldChange> changes)
    {
        myGame.Status = item.Status ?? myGame.Status;
        AddChange(changes, LibraryScope, "Status", null, FormatGameStatus(myGame.Status));

        if (item.Priority.HasValue)
        {
            myGame.Priority = item.Priority.Value;
            if (myGame.Priority != 0)
            {
                AddChange(changes, LibraryScope, "Priority", null, myGame.Priority.ToString(CultureInfo.InvariantCulture));
            }
        }

        if (item.Rating.HasValue)
        {
            myGame.Rating = item.Rating;
            AddChange(changes, LibraryScope, "Rating", null, item.Rating.Value.ToString(CultureInfo.InvariantCulture));
        }

        if (item.StartDate.HasValue)
        {
            myGame.StartDate = item.StartDate;
            AddChange(changes, LibraryScope, "Start date", null, FormatDate(item.StartDate));
        }

        if (item.EndDate.HasValue)
        {
            myGame.EndDate = item.EndDate;
            AddChange(changes, LibraryScope, "End date", null, FormatDate(item.EndDate));
        }

        if (item.TimeSpend.HasValue)
        {
            myGame.TimeSpend = item.TimeSpend;
            AddChange(changes, LibraryScope, "Manual hours", null, FormatHours(item.TimeSpend));
        }

        if (!string.IsNullOrWhiteSpace(item.PersonalNotes))
        {
            myGame.PersonalNotes = item.PersonalNotes;
            AddChange(changes, LibraryScope, "Personal notes", null, Truncate(item.PersonalNotes));
        }

        if (item.FirstPlayed.HasValue || item.LastPlayed.HasValue || item.TrackedHours.HasValue)
        {
            myGame.MyGameInfo = new MyGameInfo
            {
                FirstPlayed = item.FirstPlayed ?? UtcDateTime.Normalize(DateTime.MinValue),
                LastPlayed = item.LastPlayed ?? UtcDateTime.Normalize(DateTime.MinValue),
                TrackedHours = item.TrackedHours ?? 0
            };

            if (!IsDefaultDate(myGame.MyGameInfo.FirstPlayed))
            {
                AddChange(changes, LibraryScope, "First played", null, FormatTimestamp(myGame.MyGameInfo.FirstPlayed));
            }

            if (!IsDefaultDate(myGame.MyGameInfo.LastPlayed))
            {
                AddChange(changes, LibraryScope, "Last played", null, FormatTimestamp(myGame.MyGameInfo.LastPlayed));
            }

            if (item.TrackedHours.HasValue && item.TrackedHours.Value > 0)
            {
                AddChange(changes, LibraryScope, "Tracked hours", null, FormatHours(item.TrackedHours));
            }
        }
    }

    private static bool ApplyMyGameChanges(MyGame myGame, GameImportItem item, List<GameImportFieldChange> changes)
    {
        var changed = false;

        if (item.Status.HasValue && myGame.Status != item.Status.Value)
        {
            AddChange(changes, LibraryScope, "Status", FormatGameStatus(myGame.Status), FormatGameStatus(item.Status.Value));
            myGame.Status = item.Status.Value;
            changed = true;
        }

        if (item.Priority.HasValue && myGame.Priority != item.Priority.Value)
        {
            AddChange(changes, LibraryScope, "Priority",
                myGame.Priority.ToString(CultureInfo.InvariantCulture),
                item.Priority.Value.ToString(CultureInfo.InvariantCulture));
            myGame.Priority = item.Priority.Value;
            changed = true;
        }

        if (item.Rating.HasValue && myGame.Rating != item.Rating)
        {
            AddChange(changes, LibraryScope, "Rating",
                myGame.Rating?.ToString(CultureInfo.InvariantCulture),
                item.Rating.Value.ToString(CultureInfo.InvariantCulture));
            myGame.Rating = item.Rating;
            changed = true;
        }

        if (item.StartDate.HasValue && !DatesEqual(myGame.StartDate, item.StartDate))
        {
            AddChange(changes, LibraryScope, "Start date", FormatDate(myGame.StartDate), FormatDate(item.StartDate));
            myGame.StartDate = item.StartDate;
            changed = true;
        }

        if (item.EndDate.HasValue && !DatesEqual(myGame.EndDate, item.EndDate))
        {
            AddChange(changes, LibraryScope, "End date", FormatDate(myGame.EndDate), FormatDate(item.EndDate));
            myGame.EndDate = item.EndDate;
            changed = true;
        }

        if (item.TimeSpend.HasValue && !DoublesEqual(myGame.TimeSpend, item.TimeSpend))
        {
            AddChange(changes, LibraryScope, "Manual hours", FormatHours(myGame.TimeSpend), FormatHours(item.TimeSpend));
            myGame.TimeSpend = item.TimeSpend;
            changed = true;
        }

        if (!string.IsNullOrWhiteSpace(item.PersonalNotes)
            && !string.Equals(myGame.PersonalNotes, item.PersonalNotes, StringComparison.Ordinal))
        {
            AddChange(changes, LibraryScope, "Personal notes", Truncate(myGame.PersonalNotes), Truncate(item.PersonalNotes));
            myGame.PersonalNotes = item.PersonalNotes;
            changed = true;
        }

        if (item.FirstPlayed.HasValue || item.LastPlayed.HasValue || item.TrackedHours.HasValue)
        {
            var existingInfo = myGame.MyGameInfo;
            var oldFirst = existingInfo is not null && !IsDefaultDate(existingInfo.FirstPlayed)
                ? existingInfo.FirstPlayed
                : (DateTime?)null;
            var oldLast = existingInfo is not null && !IsDefaultDate(existingInfo.LastPlayed)
                ? existingInfo.LastPlayed
                : (DateTime?)null;
            var oldHours = existingInfo?.TrackedHours;

            var newFirst = item.FirstPlayed.HasValue && !IsDefaultDate(item.FirstPlayed.Value)
                ? item.FirstPlayed
                : oldFirst;
            var newLast = item.LastPlayed.HasValue && !IsDefaultDate(item.LastPlayed.Value)
                ? item.LastPlayed
                : oldLast;

            var firstChanged = !TimestampsEqual(oldFirst, newFirst);
            var lastChanged = !TimestampsEqual(oldLast, newLast);
            var hoursChanged = item.TrackedHours.HasValue
                && !DoublesEqual(oldHours ?? 0, item.TrackedHours.Value);

            if (firstChanged || lastChanged || hoursChanged)
            {
                myGame.MyGameInfo ??= new MyGameInfo
                {
                    FirstPlayed = UtcDateTime.Normalize(DateTime.MinValue),
                    LastPlayed = UtcDateTime.Normalize(DateTime.MinValue)
                };

                if (firstChanged)
                {
                    AddChange(changes, LibraryScope, "First played", FormatTimestamp(oldFirst), FormatTimestamp(newFirst));
                    myGame.MyGameInfo.FirstPlayed = item.FirstPlayed!.Value;
                }

                if (lastChanged)
                {
                    AddChange(changes, LibraryScope, "Last played", FormatTimestamp(oldLast), FormatTimestamp(newLast));
                    myGame.MyGameInfo.LastPlayed = item.LastPlayed!.Value;
                }

                if (hoursChanged)
                {
                    AddChange(changes, LibraryScope, "Tracked hours",
                        existingInfo is null ? null : FormatHours(existingInfo.TrackedHours),
                        FormatHours(item.TrackedHours));
                    myGame.MyGameInfo.TrackedHours = item.TrackedHours!.Value;
                }

                changed = true;
            }
        }

        return changed;
    }

    private static bool EnsureExternalId(Game game, GameImportItem item, List<GameImportFieldChange> changes)
    {
        game.ExternalIds ??= new List<MediaExternalId>();
        var added = false;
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
            AddChange(changes, GameScope, $"{FormatProvider(candidateExternalId.Key)} ID", null, candidateExternalId.Value);
            added = true;
        }

        return added;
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

    private static void AddChange(
        List<GameImportFieldChange> changes,
        string scope,
        string field,
        string? previousValue,
        string? newValue)
    {
        changes.Add(new GameImportFieldChange
        {
            Scope = scope,
            Field = field,
            PreviousValue = previousValue,
            NewValue = newValue
        });
    }

    private static bool IsDefaultDate(DateTime value) => value == default || value.Year <= 1;

    private static bool DatesEqual(DateTime? left, DateTime? right)
    {
        var normalizedLeft = left.HasValue && !IsDefaultDate(left.Value) ? UtcDateTime.Normalize(left.Value).Date : (DateTime?)null;
        var normalizedRight = right.HasValue && !IsDefaultDate(right.Value) ? UtcDateTime.Normalize(right.Value).Date : (DateTime?)null;
        return normalizedLeft == normalizedRight;
    }

    private static bool TimestampsEqual(DateTime? left, DateTime? right)
    {
        var normalizedLeft = left.HasValue && !IsDefaultDate(left.Value) ? UtcDateTime.Normalize(left.Value) : (DateTime?)null;
        var normalizedRight = right.HasValue && !IsDefaultDate(right.Value) ? UtcDateTime.Normalize(right.Value) : (DateTime?)null;
        if (normalizedLeft is null && normalizedRight is null) return true;
        if (normalizedLeft is null || normalizedRight is null) return false;
        return Math.Abs((normalizedLeft.Value - normalizedRight.Value).TotalSeconds) < 1;
    }

    private static bool DoublesEqual(double? left, double? right)
    {
        if (left is null && right is null) return true;
        if (left is null || right is null) return false;
        return Math.Abs(left.Value - right.Value) < 0.0001;
    }

    private static bool GenresEqual(List<string>? left, List<string> right)
    {
        if (left is null || left.Count != right.Count) return false;
        return left.SequenceEqual(right, StringComparer.Ordinal);
    }

    private static string? FormatDate(DateTime? value)
        => value.HasValue && !IsDefaultDate(value.Value)
            ? UtcDateTime.Normalize(value.Value).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
            : null;

    private static string? FormatTimestamp(DateTime? value)
        => value.HasValue && !IsDefaultDate(value.Value)
            ? UtcDateTime.Normalize(value.Value).ToString("yyyy-MM-dd HH:mm 'UTC'", CultureInfo.InvariantCulture)
            : null;

    private static string? FormatHours(double? value)
        => value.HasValue ? $"{value.Value.ToString("0.##", CultureInfo.InvariantCulture)} h" : null;

    private static string? FormatPlatforms(Platforms platforms)
    {
        if (platforms == 0) return null;
        var names = new List<string>();
        if (platforms.HasFlag(Platforms.Playstation4)) names.Add("PlayStation 4");
        if (platforms.HasFlag(Platforms.Playstation5)) names.Add("PlayStation 5");
        if (platforms.HasFlag(Platforms.Switch)) names.Add("Switch");
        if (platforms.HasFlag(Platforms.PC)) names.Add("PC");
        if (platforms.HasFlag(Platforms.XBOX)) names.Add("Xbox");
        return names.Count > 0 ? string.Join(", ", names) : platforms.ToString();
    }

    private static string? FormatGenres(List<string>? genres)
        => genres is { Count: > 0 } ? string.Join(", ", genres) : null;

    private static string FormatGameStatus(GameStatus status) => status switch
    {
        GameStatus.OnHold => "On Hold",
        GameStatus.StoryComplete => "Story Complete",
        GameStatus.MainGame => "Main Game",
        _ => status.ToString()
    };

    private static string FormatProvider(ExternalMediaProvider provider) => provider switch
    {
        ExternalMediaProvider.Psn => "PSN",
        ExternalMediaProvider.Steam => "Steam",
        ExternalMediaProvider.Igdb => "IGDB",
        ExternalMediaProvider.Tmdb => "TMDB",
        ExternalMediaProvider.Anilist => "AniList",
        ExternalMediaProvider.Mal => "MAL",
        ExternalMediaProvider.Rawg => "RAWG",
        _ => provider.ToString()
    };

    private static string? NullIfWhiteSpace(string? value)
        => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static string? Truncate(string? value, int maxLength = 140)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var trimmed = value.Trim();
        return trimmed.Length <= maxLength ? trimmed : $"{trimmed[..(maxLength - 1)]}…";
    }
}
