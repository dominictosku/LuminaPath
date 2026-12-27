using LuminaPath.Components.Dialogs;
using LuminaPath.Extensions;
using LuminaPath.Core.Entities.Results;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Interfaces;
using LuminaPath.Core.Mapping;
using LuminaPath.Core.Models;
using LuminaPath.Features.Auth;
using LuminaPath.Features.Media.Models;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.Application;
using LuminaPath.Infrastructure.Services.ModelServices;
using Microsoft.AspNetCore.Components.Forms;
using MudBlazor;

namespace LuminaPath.Features.Media.Services;

internal sealed class MediaLibraryActions(
    MyGameService MyGameService,
    MyMovieService MyMovieService,
    MySeriesService MySeriesService,
    MyAnimeService MyAnimeService,
    LuminaUser? User,
    string? UserId,
    Action<bool> SetBusy,
    Action CloseDetail,
    Func<string, Task<bool>> ConfirmActionAsync,
    Func<Task> OnMediaDataMutatedAsync,
    ISnackbar Snackbar)
{
    public async Task HandleAddToLibraryAsync(UnifiedMediaItem item)
    {
        if (User is null || string.IsNullOrWhiteSpace(UserId))
        {
            Snackbar.Add("Please sign in to add items to your library.", Severity.Info);
            return;
        }

        SetBusy(true);
        try
        {
            switch (item.Kind)
            {
                case "game":
                {
                    var myGame = new MyGame
                    {
                        GameId = item.MediaId,
                        LuminaUserId = UserId,
                        Status = GameStatus.Planned,
                        StartDate = DateTime.UtcNow
                    };
                    var res = await MyGameService.PostAsync(myGame, User);
                    res.Match(
                        saved =>
                        {
                            item.UserMediaId = saved.Id;
                            item.GameStatus = saved.Status;
                            item.MyGameEntity = saved;
                            Snackbar.Add($"Added \"{item.Title}\" to your library", Severity.Success);
                            return 0;
                        },
                        err =>
                        {
                            Snackbar.Add(string.Join(", ", err.errorMessage), Severity.Error);
                            return 0;
                        });
                    break;
                }
                case "movie":
                {
                    var myMovie = new MyMovie
                    {
                        MovieId = item.MediaId,
                        LuminaUserId = UserId,
                        Status = MediaStatus.Planned,
                        StartDate = DateTime.UtcNow
                    };
                    var res = await MyMovieService.PostAsync(myMovie, User);
                    res.Match(
                        saved =>
                        {
                            item.UserMediaId = saved.Id;
                            item.MediaStatus = saved.Status;
                            item.MyMovieEntity = saved;
                            Snackbar.Add($"Added \"{item.Title}\" to your library", Severity.Success);
                            return 0;
                        },
                        err =>
                        {
                            Snackbar.Add(string.Join(", ", err.errorMessage), Severity.Error);
                            return 0;
                        });
                    break;
                }
                case "series":
                {
                    var mySeries = new Core.Models.MySeries
                    {
                        SeriesId = item.MediaId,
                        LuminaUserId = UserId,
                        Status = MediaStatus.Planned,
                        CurrentEpisode = 0,
                        StartDate = DateTime.UtcNow
                    };
                    var res = await MySeriesService.PostAsync(mySeries, User);
                    res.Match(
                        saved =>
                        {
                            item.UserMediaId = saved.Id;
                            item.MediaStatus = saved.Status;
                            item.MySeriesEntity = saved;
                            Snackbar.Add($"Added \"{item.Title}\" to your library", Severity.Success);
                            return 0;
                        },
                        err =>
                        {
                            Snackbar.Add(string.Join(", ", err.errorMessage), Severity.Error);
                            return 0;
                        });
                    break;
                }
                case "anime":
                {
                    var myAnime = new MyAnime
                    {
                        AnimeId = item.MediaId,
                        LuminaUserId = UserId,
                        Status = MediaStatus.Planned,
                        CurrentEpisode = 0,
                        StartDate = DateTime.UtcNow
                    };
                    var res = await MyAnimeService.PostAsync(myAnime, User);
                    res.Match(
                        saved =>
                        {
                            item.UserMediaId = saved.Id;
                            item.MediaStatus = saved.Status;
                            item.MyAnimeEntity = saved;
                            Snackbar.Add($"Added \"{item.Title}\" to your library", Severity.Success);
                            return 0;
                        },
                        err =>
                        {
                            Snackbar.Add(string.Join(", ", err.errorMessage), Severity.Error);
                            return 0;
                        });
                    break;
                }
            }

            await OnMediaDataMutatedAsync();
        }
        finally
        {
            SetBusy(false);
        }
    }

    public async Task HandleRemoveFromLibraryAsync(UnifiedMediaItem item)
    {
        if (User is null || item.UserMediaId is null)
        {
            return;
        }

        if (!await ConfirmActionAsync($"Remove \"{item.Title}\" from your personal library?"))
        {
            return;
        }

        SetBusy(true);
        try
        {
            if (!MutationSucceeded(await DeleteLibraryEntryAsync(item.Kind, item.UserMediaId.Value)))
            {
                return;
            }
            item.UserMediaId = null;
            CloseDetail();
            Snackbar.Add($"Removed \"{item.Title}\" from your library", Severity.Info);
            await OnMediaDataMutatedAsync();
        }
        finally
        {
            SetBusy(false);
        }
    }

    public async Task HandleUpdateGameStatusAsync((UnifiedMediaItem Item, GameStatus Status) args)
    {
        if (User is null || args.Item.UserMediaId is null || string.IsNullOrWhiteSpace(UserId))
        {
            return;
        }

        SetBusy(true);
        try
        {
            var entity = await MyGameService.GetById(args.Item.UserMediaId.Value, UserId, MyGameService.Includes);
            entity.Status = args.Status;
            entity.Game = null;
            if (!MutationSucceeded(await MyGameService.PutAsync(entity, User)))
            {
                return;
            }

            args.Item.GameStatus = args.Status;
            Snackbar.Add("Status updated", Severity.Success);
            await OnMediaDataMutatedAsync();
        }
        catch (KeyNotFoundException)
        {
            ShowMissingLibraryEntry();
        }
        finally
        {
            SetBusy(false);
        }
    }

    public async Task HandleUpdateMediaStatusAsync((UnifiedMediaItem Item, MediaStatus Status) args)
    {
        if (User is null || args.Item.UserMediaId is null || string.IsNullOrWhiteSpace(UserId))
        {
            return;
        }

        SetBusy(true);
        try
        {
            if (!await UpdateLibraryMediaStatusAsync(args.Item.Kind, args.Item.UserMediaId.Value, args.Status))
            {
                return;
            }
            args.Item.MediaStatus = args.Status;
            Snackbar.Add("Status updated", Severity.Success);
            await OnMediaDataMutatedAsync();
        }
        catch (KeyNotFoundException)
        {
            ShowMissingLibraryEntry();
        }
        finally
        {
            SetBusy(false);
        }
    }

    public async Task HandleUpdateRatingAsync((UnifiedMediaItem Item, short? Rating) args)
    {
        if (User is null || args.Item.UserMediaId is null || string.IsNullOrWhiteSpace(UserId))
        {
            return;
        }

        SetBusy(true);
        try
        {
            if (!await UpdateLibraryRatingAsync(args.Item.Kind, args.Item.UserMediaId.Value, args.Rating))
            {
                return;
            }
            args.Item.Rating = args.Rating;
            Snackbar.Add("Rating saved", Severity.Success);
            await OnMediaDataMutatedAsync();
        }
        catch (KeyNotFoundException)
        {
            ShowMissingLibraryEntry();
        }
        finally
        {
            SetBusy(false);
        }
    }

    public async Task HandleUpdatePriorityAsync((UnifiedMediaItem Item, int Priority) args)
    {
        if (User is null || args.Item.UserMediaId is not int id || !MediaPriority.Options.Contains(args.Priority))
        {
            return;
        }

        SetBusy(true);
        try
        {
            Result<int, FailedResult> result = args.Item.Kind switch
            {
                "game" => await MyGameService.UpdatePriorityAsync(id, args.Priority, User),
                "movie" => await MyMovieService.UpdatePriorityAsync(id, args.Priority, User),
                "series" => await MySeriesService.UpdatePriorityAsync(id, args.Priority, User),
                "anime" => await MyAnimeService.UpdatePriorityAsync(id, args.Priority, User),
                _ => new FailedResult("Unsupported media type.")
            };
            if (!MutationSucceeded(result)) return;

            args.Item.Priority = args.Priority;
            Snackbar.Add("Priority saved", Severity.Success);
            await OnMediaDataMutatedAsync();
        }
        finally
        {
            SetBusy(false);
        }
    }

    public async Task HandleLogSessionAsync((UnifiedMediaItem Item, double Amount) args)
    {
        if (User is null || args.Item.UserMediaId is null || string.IsNullOrWhiteSpace(UserId)
            || !double.IsFinite(args.Amount) || args.Amount <= 0)
        {
            return;
        }

        SetBusy(true);
        try
        {
            var id = args.Item.UserMediaId.Value;
            switch (args.Item.Kind)
            {
                case "game":
                {
                    // Strictly preserve separation between manual playtime (TimeSpend) and imported third-party playtime (MyGameInfo.TrackedHours)
                    var entity = await MyGameService.GetById(id, UserId, MyGameService.Includes);
                    entity.TimeSpend = Math.Round(Math.Max(0, entity.TimeSpend ?? 0) + args.Amount, 2);
                    if (entity.Status is GameStatus.Planned or GameStatus.OnHold)
                    {
                        entity.Status = GameStatus.Playing;
                    }
                    entity.Game = null;
                    if (!MutationSucceeded(await MyGameService.PutAsync(entity, User)))
                    {
                        return;
                    }
                    args.Item.GameStatus = entity.Status;
                    args.Item.ManualHours = entity.TimeSpend ?? 0;
                    Snackbar.Add($"Logged +{args.Amount:0.#}h manual playtime", Severity.Success);
                    break;
                }
                case "movie":
                {
                    var entity = await MyMovieService.GetById(id, UserId, MyMovieService.Includes);
                    entity.TimeSpend = Math.Round(Math.Max(0, entity.TimeSpend ?? 0) + args.Amount, 2);
                    entity.CurrentWatchTimeMinutes = (int)Math.Round((entity.TimeSpend ?? 0) * 60);
                    entity.Movie = null;
                    if (!MutationSucceeded(await MyMovieService.PutAsync(entity, User)))
                    {
                        return;
                    }
                    args.Item.ManualHours = entity.TimeSpend ?? 0;
                    args.Item.CurrentWatchTimeMinutes = entity.CurrentWatchTimeMinutes;
                    Snackbar.Add($"Logged +{args.Amount:0.#}h watch time", Severity.Success);
                    break;
                }
                case "series":
                {
                    var entity = await MySeriesService.GetById(id, UserId, MySeriesService.Includes);
                    var series = entity.Series;
                    ApplyEpisodicProgress(entity, series, args.Amount);
                    entity.Series = null;
                    if (!MutationSucceeded(await MySeriesService.PutAsync(entity, User)))
                    {
                        return;
                    }
                    UpdateEpisodeDisplay(args.Item, entity.Status, entity.CurrentEpisode, entity.TimeSpend);
                    Snackbar.Add($"Updated to episode {entity.CurrentEpisode}", Severity.Success);
                    break;
                }
                case "anime":
                {
                    var entity = await MyAnimeService.GetById(id, UserId, MyAnimeService.Includes);
                    var anime = entity.Anime;
                    ApplyEpisodicProgress(entity, anime, args.Amount);
                    entity.Anime = null;
                    if (!MutationSucceeded(await MyAnimeService.PutAsync(entity, User)))
                    {
                        return;
                    }
                    UpdateEpisodeDisplay(args.Item, entity.Status, entity.CurrentEpisode, entity.TimeSpend);
                    Snackbar.Add($"Updated to episode {entity.CurrentEpisode}", Severity.Success);
                    break;
                }
                default:
                    return;
            }

            await OnMediaDataMutatedAsync();
        }
        catch (KeyNotFoundException)
        {
            ShowMissingLibraryEntry();
        }
        finally
        {
            SetBusy(false);
        }
    }

    private Task<Result<int, FailedResult>> DeleteLibraryEntryAsync(string kind, int id) => kind switch
    {
        "game" => MyGameService.DeleteAsync(id, User!),
        "movie" => MyMovieService.DeleteAsync(id, User!),
        "series" => MySeriesService.DeleteAsync(id, User!),
        "anime" => MyAnimeService.DeleteAsync(id, User!),
        _ => Task.FromResult<Result<int, FailedResult>>(new FailedResult("Unsupported media type."))
    };

    private async Task<bool> UpdateLibraryMediaStatusAsync(string kind, int id, MediaStatus status)
    {
        switch (kind)
        {
            case "movie":
            {
                var entity = await MyMovieService.GetById(id, UserId!, MyMovieService.Includes);
                entity.Status = status;
                entity.Movie = null;
                return MutationSucceeded(await MyMovieService.PutAsync(entity, User));
            }
            case "series":
            {
                var entity = await MySeriesService.GetById(id, UserId!, MySeriesService.Includes);
                entity.Status = status;
                return MutationSucceeded(await MySeriesService.PutAsync(entity, User));
            }
            case "anime":
            {
                var entity = await MyAnimeService.GetById(id, UserId!, MyAnimeService.Includes);
                entity.Status = status;
                return MutationSucceeded(await MyAnimeService.PutAsync(entity, User));
            }
            default:
                return false;
        }
    }

    private async Task<bool> UpdateLibraryRatingAsync(string kind, int id, short? rating)
    {
        switch (kind)
        {
            case "game":
            {
                var entity = await MyGameService.GetById(id, UserId!, MyGameService.Includes);
                entity.Rating = rating;
                entity.Game = null;
                return MutationSucceeded(await MyGameService.PutAsync(entity, User));
            }
            case "movie":
            {
                var entity = await MyMovieService.GetById(id, UserId!, MyMovieService.Includes);
                entity.Rating = rating;
                entity.Movie = null;
                return MutationSucceeded(await MyMovieService.PutAsync(entity, User));
            }
            case "series":
            {
                var entity = await MySeriesService.GetById(id, UserId!, MySeriesService.Includes);
                entity.Rating = rating;
                return MutationSucceeded(await MySeriesService.PutAsync(entity, User));
            }
            case "anime":
            {
                var entity = await MyAnimeService.GetById(id, UserId!, MyAnimeService.Includes);
                entity.Rating = rating;
                return MutationSucceeded(await MyAnimeService.PutAsync(entity, User));
            }
            default:
                return false;
        }
    }

    private bool MutationSucceeded<T>(Result<T, FailedResult> result) => result.Match(
        _ => true,
        error =>
        {
            Snackbar.Add(string.Join(", ", error.errorMessage), Severity.Error);
            return false;
        });

    private void ShowMissingLibraryEntry() =>
        Snackbar.Add("This library entry no longer exists. Refresh your library and try again.", Severity.Warning);

    private static void ApplyEpisodicProgress(Core.Models.MySeries entity, Core.Models.Series? series, double amount)
    {
        var (nextEpisode, nextStatus) = EpisodeProgress.Advance(entity.CurrentEpisode, entity.Status, series?.EpisodeCount, amount);
        entity.CurrentEpisode = nextEpisode;
        entity.Status = nextStatus;
        entity.RecalculateWatchTime(series);
    }

    private static void ApplyEpisodicProgress(MyAnime entity, Anime? anime, double amount)
    {
        var (nextEpisode, nextStatus) = EpisodeProgress.Advance(entity.CurrentEpisode, entity.Status, anime?.EpisodeCount, amount);
        entity.CurrentEpisode = nextEpisode;
        entity.Status = nextStatus;
        entity.RecalculateWatchTime(anime);
    }

    private static void UpdateEpisodeDisplay(UnifiedMediaItem item, MediaStatus status, int? episode, double? hours)
    {
        item.MediaStatus = status;
        item.CurrentEpisode = episode;
        item.ManualHours = Math.Round(hours ?? 0, 1);
    }
}
