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

internal sealed class CatalogDialogService(
    GameService GameService,
    MovieService MovieService,
    SeriesService SeriesService,
    AnimeService AnimeService,
    PrivilegedActionAuthorization PrivilegedActions,
    bool CanUserEdit,
    string? UserId,
    IObjectMapper Mapper,
    MediaImageService Images,
    Action CloseDetail,
    IDialogService DialogService,
    Func<Task> OnMediaDataMutatedAsync,
    ISnackbar Snackbar)
{
    public async Task OpenCreateCatalogEntryDialogAsync(string kind, int? parentGameId = null)
    {
        if (!CanUserEdit)
        {
            return;
        }

        var normalizedKind = kind is "all" or "" ? "game" : kind;
        var options = new DialogOptions { CloseButton = true, MaxWidth = MaxWidth.Medium, FullWidth = true };

        switch (normalizedKind)
        {
            case "dlc":
            case "game":
            {
                var vm = new GameViewModel { ReleaseDate = DateTime.Today, ParentGameId = parentGameId };
                var parameters = new DialogParameters<GameFormDialog>
                {
                    { x => x.Model, vm },
                    { x => x.Refresh, new Action(() => _ = OnMediaDataMutatedAsync()) },
                    { x => x.OnSubmitFile, new Func<IBrowserFile, Task>(file => Images.HandleSubmitFileAsync(file, vm)) },
                    { x => x.RequireParent, kind == "dlc" },
                    { x => x.OnDeleteImage, new Func<GameViewModel, Task>(model => Images.HandleDeleteImageAsync(model)) },
                    { x => x.EventCallBack, new Func<GameViewModel, Task>(async entity =>
                    {
                        if (!await PrivilegedActions.CheckAsync(AuthorizationPolicies.CatalogEditors))
                        {
                            return;
                        }

                        var mapped = Mapper.Map<Game>(entity);
                        var res = await GameService.PostAsync(mapped);
                        res.Match(
                            _ => { Snackbar.Add(entity.ParentGameId.HasValue ? "Created DLC in catalog" : "Created game in catalog", Severity.Success); return 0; },
                            err => { Snackbar.Add(string.Join(", ", err.errorMessage), Severity.Error); return 0; });
                    }) }
                };
                var dialog = await DialogService.ShowAsync<GameFormDialog>(kind == "dlc" ? "Create DLC" : "Create Game", parameters, options);
                var result = await dialog.Result;
                if (result is { Canceled: false }) await OnMediaDataMutatedAsync();
                break;
            }
            case "movie":
            {
                var vm = new MovieViewModel { ReleaseDate = DateTime.Today };
                var parameters = new DialogParameters<MovieFormDialog>
                {
                    { x => x.Model, vm },
                    { x => x.Refresh, new Action(() => _ = OnMediaDataMutatedAsync()) },
                    { x => x.OnSubmitFile, new Func<IBrowserFile, Task>(file => Images.HandleSubmitFileAsync(file, vm)) },
                    { x => x.OnDeleteImage, new Func<MovieViewModel, Task>(model => Images.HandleDeleteImageAsync(model)) },
                    { x => x.EventCallBack, new Func<MovieViewModel, Task>(async entity =>
                    {
                        if (!await PrivilegedActions.CheckAsync(AuthorizationPolicies.CatalogEditors))
                        {
                            return;
                        }

                        var mapped = Mapper.Map<Movie>(entity);
                        var res = await MovieService.PostAsync(mapped);
                        res.Match(
                            _ => { Snackbar.Add("Created movie in catalog", Severity.Success); return 0; },
                            err => { Snackbar.Add(string.Join(", ", err.errorMessage), Severity.Error); return 0; });
                    }) }
                };
                var dialog = await DialogService.ShowAsync<MovieFormDialog>("Create Movie", parameters, options);
                var result = await dialog.Result;
                if (result is { Canceled: false }) await OnMediaDataMutatedAsync();
                break;
            }
            case "series":
            {
                var vm = new SeriesViewModel { ReleaseDate = DateTime.Today };
                var parameters = new DialogParameters<SeriesFormDialog>
                {
                    { x => x.Model, vm },
                    { x => x.Refresh, new Action(() => _ = OnMediaDataMutatedAsync()) },
                    { x => x.OnSubmitFile, new Func<IBrowserFile, Task>(file => Images.HandleSubmitFileAsync(file, vm)) },
                    { x => x.OnDeleteImage, new Func<SeriesViewModel, Task>(model => Images.HandleDeleteImageAsync(model)) },
                    { x => x.EventCallBack, new Func<SeriesViewModel, Task>(async entity =>
                    {
                        if (!await PrivilegedActions.CheckAsync(AuthorizationPolicies.CatalogEditors))
                        {
                            return;
                        }

                        var mapped = Mapper.Map<LuminaPath.Core.Models.Series>(entity);
                        var res = await SeriesService.PostAsync(mapped);
                        res.Match(
                            _ => { Snackbar.Add("Created series in catalog", Severity.Success); return 0; },
                            err => { Snackbar.Add(string.Join(", ", err.errorMessage), Severity.Error); return 0; });
                    }) }
                };
                var dialog = await DialogService.ShowAsync<SeriesFormDialog>("Create Series", parameters, options);
                var result = await dialog.Result;
                if (result is { Canceled: false }) await OnMediaDataMutatedAsync();
                break;
            }
            case "anime":
            {
                var vm = new AnimeViewModel { ReleaseDate = DateTime.Today };
                var parameters = new DialogParameters<AnimeFormDialog>
                {
                    { x => x.Model, vm },
                    { x => x.Refresh, new Action(() => _ = OnMediaDataMutatedAsync()) },
                    { x => x.OnSubmitFile, new Func<IBrowserFile, Task>(file => Images.HandleSubmitFileAsync(file, vm)) },
                    { x => x.OnDeleteImage, new Func<AnimeViewModel, Task>(model => Images.HandleDeleteImageAsync(model)) },
                    { x => x.EventCallBack, new Func<AnimeViewModel, Task>(async entity =>
                    {
                        if (!await PrivilegedActions.CheckAsync(AuthorizationPolicies.CatalogEditors))
                        {
                            return;
                        }

                        var mapped = Mapper.Map<Anime>(entity);
                        var res = await AnimeService.PostAsync(mapped);
                        res.Match(
                            _ => { Snackbar.Add("Created anime in catalog", Severity.Success); return 0; },
                            err => { Snackbar.Add(string.Join(", ", err.errorMessage), Severity.Error); return 0; });
                    }) }
                };
                var dialog = await DialogService.ShowAsync<AnimeFormDialog>("Create Anime", parameters, options);
                var result = await dialog.Result;
                if (result is { Canceled: false }) await OnMediaDataMutatedAsync();
                break;
            }
        }
    }

    public async Task OpenEditCatalogEntryDialogAsync(UnifiedMediaItem item)
    {
        if (!CanUserEdit)
        {
            return;
        }

        CloseDetail();
        var options = new DialogOptions { CloseButton = true, MaxWidth = MaxWidth.Medium, FullWidth = true };

        switch (item.Kind)
        {
            case "game":
            {
                var vm = await GameService.GetByIdAndMap<GameViewModel>(item.MediaId, GameService.Includes, UserId);
                var parameters = new DialogParameters<GameFormDialog>
                {
                    { x => x.Model, vm },
                    { x => x.Refresh, new Action(() => _ = OnMediaDataMutatedAsync()) },
                    { x => x.OnSubmitFile, new Func<IBrowserFile, Task>(file => Images.HandleSubmitFileAsync(file, vm)) },
                    { x => x.OnDeleteImage, new Func<GameViewModel, Task>(model => Images.HandleDeleteImageAsync(model)) },
                    { x => x.EventCallBack, new Func<GameViewModel, Task>(async entity =>
                    {
                        if (!await PrivilegedActions.CheckAsync(AuthorizationPolicies.CatalogEditors))
                        {
                            return;
                        }

                        var mapped = Mapper.Map<Game>(entity);
                        var res = await GameService.PutAsync(mapped);
                        res.Match(
                            _ => { Snackbar.Add("Updated game in catalog", Severity.Success); return 0; },
                            err => { Snackbar.Add(string.Join(", ", err.errorMessage), Severity.Error); return 0; });
                    }) }
                };
                var dialog = await DialogService.ShowAsync<GameFormDialog>("Edit Game", parameters, options);
                var result = await dialog.Result;
                if (result is { Canceled: false }) await OnMediaDataMutatedAsync();
                break;
            }
            case "movie":
            {
                var vm = await MovieService.GetByIdAndMap<MovieViewModel>(item.MediaId, MovieService.Includes, UserId);
                var parameters = new DialogParameters<MovieFormDialog>
                {
                    { x => x.Model, vm },
                    { x => x.Refresh, new Action(() => _ = OnMediaDataMutatedAsync()) },
                    { x => x.OnSubmitFile, new Func<IBrowserFile, Task>(file => Images.HandleSubmitFileAsync(file, vm)) },
                    { x => x.OnDeleteImage, new Func<MovieViewModel, Task>(model => Images.HandleDeleteImageAsync(model)) },
                    { x => x.EventCallBack, new Func<MovieViewModel, Task>(async entity =>
                    {
                        if (!await PrivilegedActions.CheckAsync(AuthorizationPolicies.CatalogEditors))
                        {
                            return;
                        }

                        var mapped = Mapper.Map<Movie>(entity);
                        var res = await MovieService.PutAsync(mapped);
                        res.Match(
                            _ => { Snackbar.Add("Updated movie in catalog", Severity.Success); return 0; },
                            err => { Snackbar.Add(string.Join(", ", err.errorMessage), Severity.Error); return 0; });
                    }) }
                };
                var dialog = await DialogService.ShowAsync<MovieFormDialog>("Edit Movie", parameters, options);
                var result = await dialog.Result;
                if (result is { Canceled: false }) await OnMediaDataMutatedAsync();
                break;
            }
            case "series":
            {
                var vm = await SeriesService.GetByIdAndMap<SeriesViewModel>(item.MediaId, SeriesService.Includes, UserId);
                var parameters = new DialogParameters<SeriesFormDialog>
                {
                    { x => x.Model, vm },
                    { x => x.Refresh, new Action(() => _ = OnMediaDataMutatedAsync()) },
                    { x => x.OnSubmitFile, new Func<IBrowserFile, Task>(file => Images.HandleSubmitFileAsync(file, vm)) },
                    { x => x.OnDeleteImage, new Func<SeriesViewModel, Task>(model => Images.HandleDeleteImageAsync(model)) },
                    { x => x.EventCallBack, new Func<SeriesViewModel, Task>(async entity =>
                    {
                        if (!await PrivilegedActions.CheckAsync(AuthorizationPolicies.CatalogEditors))
                        {
                            return;
                        }

                        var mapped = Mapper.Map<LuminaPath.Core.Models.Series>(entity);
                        var res = await SeriesService.PutAsync(mapped);
                        res.Match(
                            _ => { Snackbar.Add("Updated series in catalog", Severity.Success); return 0; },
                            err => { Snackbar.Add(string.Join(", ", err.errorMessage), Severity.Error); return 0; });
                    }) }
                };
                var dialog = await DialogService.ShowAsync<SeriesFormDialog>("Edit Series", parameters, options);
                var result = await dialog.Result;
                if (result is { Canceled: false }) await OnMediaDataMutatedAsync();
                break;
            }
            case "anime":
            {
                var vm = await AnimeService.GetByIdAndMap<AnimeViewModel>(item.MediaId, AnimeService.Includes, UserId);
                var parameters = new DialogParameters<AnimeFormDialog>
                {
                    { x => x.Model, vm },
                    { x => x.Refresh, new Action(() => _ = OnMediaDataMutatedAsync()) },
                    { x => x.OnSubmitFile, new Func<IBrowserFile, Task>(file => Images.HandleSubmitFileAsync(file, vm)) },
                    { x => x.OnDeleteImage, new Func<AnimeViewModel, Task>(model => Images.HandleDeleteImageAsync(model)) },
                    { x => x.EventCallBack, new Func<AnimeViewModel, Task>(async entity =>
                    {
                        if (!await PrivilegedActions.CheckAsync(AuthorizationPolicies.CatalogEditors))
                        {
                            return;
                        }

                        var mapped = Mapper.Map<Anime>(entity);
                        var res = await AnimeService.PutAsync(mapped);
                        res.Match(
                            _ => { Snackbar.Add("Updated anime in catalog", Severity.Success); return 0; },
                            err => { Snackbar.Add(string.Join(", ", err.errorMessage), Severity.Error); return 0; });
                    }) }
                };
                var dialog = await DialogService.ShowAsync<AnimeFormDialog>("Edit Anime", parameters, options);
                var result = await dialog.Result;
                if (result is { Canceled: false }) await OnMediaDataMutatedAsync();
                break;
            }
        }
    }
}
