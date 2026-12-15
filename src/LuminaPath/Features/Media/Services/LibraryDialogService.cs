using LuminaPath.Components.Dialogs;
using LuminaPath.Extensions;
using LuminaPath.Core.Entities.Results;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Interfaces;
using LuminaPath.Core.Mapping;
using LuminaPath.Core.Models;
using LuminaPath.Features.Auth;
using LuminaPath.Features.Media.Animes.Components;
using LuminaPath.Features.Media.Animes.ViewModel;
using LuminaPath.Features.Media.Games.Components;
using LuminaPath.Features.Media.Games.ViewModel;
using LuminaPath.Features.Media.Models;
using LuminaPath.Features.Media.Movies.Components;
using LuminaPath.Features.Media.Movies.ViewModel;
using LuminaPath.Features.Media.MyAnimes.Components;
using LuminaPath.Features.Media.MyGames.Components;
using LuminaPath.Features.Media.MyMovies.Components;
using LuminaPath.Features.Media.MySeries.Components;
using LuminaPath.Features.Media.Series.Components;
using LuminaPath.Features.Media.Series.ViewModel;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.Application;
using LuminaPath.Infrastructure.Services.ModelServices;
using Microsoft.AspNetCore.Components.Forms;
using MudBlazor;

namespace LuminaPath.Features.Media.Services;

internal sealed class LibraryDialogService(
    GameService GameService,
    MovieService MovieService,
    SeriesService SeriesService,
    AnimeService AnimeService,
    MyGameService MyGameService,
    MyMovieService MyMovieService,
    MySeriesService MySeriesService,
    MyAnimeService MyAnimeService,
    LuminaUser? User,
    string? UserId,
    Action CloseDetail,
    IDialogService DialogService,
    Func<Task> OnMediaDataMutatedAsync,
    ISnackbar Snackbar)
{
    public async Task OpenCreateLibraryEntryDialogAsync(string kind)
    {
        if (User is null || string.IsNullOrWhiteSpace(UserId))
        {
            Snackbar.Add("Please sign in first.", Severity.Info);
            return;
        }

        var normalizedKind = kind is "all" or "" ? "game" : kind;
        var options = new DialogOptions { CloseButton = true, MaxWidth = MaxWidth.Medium, FullWidth = true };

        switch (normalizedKind)
        {
            case "game":
            {
                var games = await GameService.GetDropdownMedia();
                var model = new MyGame { Priority = 3, Status = GameStatus.Planned, StartDate = DateTime.Today };
                var parameters = new DialogParameters<MyGameFormDialog>
                {
                    { x => x.Model, model },
                    { x => x.GameSelect, games },
                    { x => x.Refresh, new Action(() => _ = OnMediaDataMutatedAsync()) },
                    { x => x.EventCallBack, new Func<MyGame, Task>(async entity =>
                    {
                        entity.Game = null;
                        var res = await MyGameService.PostAsync(entity, User);
                        res.Match(
                            _ => { Snackbar.Add("Added game to library", Severity.Success); return 0; },
                            err => { Snackbar.Add(string.Join(", ", err.errorMessage), Severity.Error); return 0; });
                    }) }
                };
                var dialog = await DialogService.ShowAsync<MyGameFormDialog>("Add Game to Library", parameters, options);
                var result = await dialog.Result;
                if (result is { Canceled: false }) await OnMediaDataMutatedAsync();
                break;
            }
            case "movie":
            {
                var movies = await MovieService.GetDropdownMedia();
                var model = new MyMovie { Priority = 2, Status = MediaStatus.Planned, StartDate = DateTime.Today };
                var parameters = new DialogParameters<MyMovieFormDialog>
                {
                    { x => x.Model, model },
                    { x => x.MovieSelect, movies },
                    { x => x.Refresh, new Action(() => _ = OnMediaDataMutatedAsync()) },
                    { x => x.EventCallBack, new Func<MyMovie, Task>(async entity =>
                    {
                        entity.Movie = null;
                        var res = await MyMovieService.PostAsync(entity, User);
                        res.Match(
                            _ => { Snackbar.Add("Added movie to library", Severity.Success); return 0; },
                            err => { Snackbar.Add(string.Join(", ", err.errorMessage), Severity.Error); return 0; });
                    }) }
                };
                var dialog = await DialogService.ShowAsync<MyMovieFormDialog>("Add Movie to Library", parameters, options);
                var result = await dialog.Result;
                if (result is { Canceled: false }) await OnMediaDataMutatedAsync();
                break;
            }
            case "series":
            {
                var seriesList = await SeriesService.GetDropdownMedia();
                var model = new Core.Models.MySeries { Priority = 2, Status = MediaStatus.Planned, StartDate = DateTime.Today };
                var parameters = new DialogParameters<MySeriesFormDialog>
                {
                    { x => x.Model, model },
                    { x => x.SeriesSelect, seriesList },
                    { x => x.Refresh, new Action(() => _ = OnMediaDataMutatedAsync()) },
                    { x => x.EventCallBack, new Func<Core.Models.MySeries, Task>(async entity =>
                    {
                        entity.Series = null;
                        var res = await MySeriesService.PostAsync(entity, User);
                        ShowMutationResult(res, "Added series to library");
                    }) }
                };
                var dialog = await DialogService.ShowAsync<MySeriesFormDialog>("Add Series to Library", parameters, options);
                var result = await dialog.Result;
                if (result is { Canceled: false }) await OnMediaDataMutatedAsync();
                break;
            }
            case "anime":
            {
                var animes = await AnimeService.GetDropdownMedia();
                var model = new MyAnime { Priority = 2, Status = MediaStatus.Planned, StartDate = DateTime.Today };
                var parameters = new DialogParameters<MyAnimeFormDialog>
                {
                    { x => x.Model, model },
                    { x => x.AnimeSelect, animes },
                    { x => x.Refresh, new Action(() => _ = OnMediaDataMutatedAsync()) },
                    { x => x.EventCallBack, new Func<MyAnime, Task>(async entity =>
                    {
                        entity.Anime = null;
                        var res = await MyAnimeService.PostAsync(entity, User);
                        ShowMutationResult(res, "Added anime to library");
                    }) }
                };
                var dialog = await DialogService.ShowAsync<MyAnimeFormDialog>("Add Anime to Library", parameters, options);
                var result = await dialog.Result;
                if (result is { Canceled: false }) await OnMediaDataMutatedAsync();
                break;
            }
        }
    }

    public async Task OpenEditLibraryEntryDialogAsync(UnifiedMediaItem item)
    {
        if (User is null || string.IsNullOrWhiteSpace(UserId) || item.UserMediaId is null)
        {
            return;
        }

        CloseDetail();
        var id = item.UserMediaId.Value;
        var options = new DialogOptions { CloseButton = true, MaxWidth = MaxWidth.Medium, FullWidth = true };

        switch (item.Kind)
        {
            case "game":
            {
                var games = await GameService.GetDropdownMedia();
                var model = await MyGameService.GetById(id, UserId, MyGameService.Includes);
                var parameters = new DialogParameters<MyGameFormDialog>
                {
                    { x => x.Model, model },
                    { x => x.GameSelect, games },
                    { x => x.Refresh, new Action(() => _ = OnMediaDataMutatedAsync()) },
                    { x => x.EventCallBack, new Func<MyGame, Task>(async entity =>
                    {
                        entity.Game = null;
                        var res = await MyGameService.PutAsync(entity, User);
                        res.Match(
                            _ => { Snackbar.Add("Updated library entry", Severity.Success); return 0; },
                            err => { Snackbar.Add(string.Join(", ", err.errorMessage), Severity.Error); return 0; });
                    }) }
                };
                var dialog = await DialogService.ShowAsync<MyGameFormDialog>("Edit Game in Library", parameters, options);
                var result = await dialog.Result;
                if (result is { Canceled: false }) await OnMediaDataMutatedAsync();
                break;
            }
            case "movie":
            {
                var movies = await MovieService.GetDropdownMedia();
                var model = await MyMovieService.GetById(id, UserId, MyMovieService.Includes);
                var parameters = new DialogParameters<MyMovieFormDialog>
                {
                    { x => x.Model, model },
                    { x => x.MovieSelect, movies },
                    { x => x.Refresh, new Action(() => _ = OnMediaDataMutatedAsync()) },
                    { x => x.EventCallBack, new Func<MyMovie, Task>(async entity =>
                    {
                        entity.Movie = null;
                        var res = await MyMovieService.PutAsync(entity, User);
                        res.Match(
                            _ => { Snackbar.Add("Updated library entry", Severity.Success); return 0; },
                            err => { Snackbar.Add(string.Join(", ", err.errorMessage), Severity.Error); return 0; });
                    }) }
                };
                var dialog = await DialogService.ShowAsync<MyMovieFormDialog>("Edit Movie in Library", parameters, options);
                var result = await dialog.Result;
                if (result is { Canceled: false }) await OnMediaDataMutatedAsync();
                break;
            }
            case "series":
            {
                var seriesList = await SeriesService.GetDropdownMedia();
                var model = await MySeriesService.GetById(id, UserId, MySeriesService.Includes);
                var parameters = new DialogParameters<MySeriesFormDialog>
                {
                    { x => x.Model, model },
                    { x => x.SeriesSelect, seriesList },
                    { x => x.Refresh, new Action(() => _ = OnMediaDataMutatedAsync()) },
                    { x => x.EventCallBack, new Func<Core.Models.MySeries, Task>(async entity =>
                    {
                        entity.Series = null;
                        var res = await MySeriesService.PutAsync(entity, User);
                        ShowMutationResult(res, "Updated library entry");
                    }) }
                };
                var dialog = await DialogService.ShowAsync<MySeriesFormDialog>("Edit Series in Library", parameters, options);
                var result = await dialog.Result;
                if (result is { Canceled: false }) await OnMediaDataMutatedAsync();
                break;
            }
            case "anime":
            {
                var animes = await AnimeService.GetDropdownMedia();
                var model = await MyAnimeService.GetById(id, UserId, MyAnimeService.Includes);
                var parameters = new DialogParameters<MyAnimeFormDialog>
                {
                    { x => x.Model, model },
                    { x => x.AnimeSelect, animes },
                    { x => x.Refresh, new Action(() => _ = OnMediaDataMutatedAsync()) },
                    { x => x.EventCallBack, new Func<MyAnime, Task>(async entity =>
                    {
                        entity.Anime = null;
                        var res = await MyAnimeService.PutAsync(entity, User);
                        ShowMutationResult(res, "Updated library entry");
                    }) }
                };
                var dialog = await DialogService.ShowAsync<MyAnimeFormDialog>("Edit Anime in Library", parameters, options);
                var result = await dialog.Result;
                if (result is { Canceled: false }) await OnMediaDataMutatedAsync();
                break;
            }
        }
    }

    private void ShowMutationResult<T>(Result<T, FailedResult> result, string successMessage)
    {
        if (MutationSucceeded(result))
        {
            Snackbar.Add(successMessage, Severity.Success);
        }
    }

    private bool MutationSucceeded<T>(Result<T, FailedResult> result) => result.Match(
        _ => true,
        error =>
        {
            Snackbar.Add(string.Join(", ", error.errorMessage), Severity.Error);
            return false;
        });
}
