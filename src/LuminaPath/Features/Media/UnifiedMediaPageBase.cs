using Microsoft.AspNetCore.Components;
using LuminaPath.Features.Media.Services;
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

namespace LuminaPath.Features.Media;

public abstract class UnifiedMediaPageBase : BaseAuth
{
    [Inject] protected GameService GameService { get; set; } = default!;
    [Inject] protected MyGameService MyGameService { get; set; } = default!;
    [Inject] protected MovieService MovieService { get; set; } = default!;
    [Inject] protected MyMovieService MyMovieService { get; set; } = default!;
    [Inject] protected SeriesService SeriesService { get; set; } = default!;
    [Inject] protected MySeriesService MySeriesService { get; set; } = default!;
    [Inject] protected AnimeService AnimeService { get; set; } = default!;
    [Inject] protected MyAnimeService MyAnimeService { get; set; } = default!;
    [Inject] protected DocumentService DocumentService { get; set; } = default!;
    [Inject] protected GameMetadataRefreshService GameMetadataRefreshService { get; set; } = default!;
    [Inject] protected IObjectMapper Mapper { get; set; } = default!;
    [Inject] protected IDialogService DialogService { get; set; } = default!;
    [Inject] protected ISnackbar Snackbar { get; set; } = default!;
    [Inject] private PrivilegedActionAuthorization PrivilegedActions { get; set; } = default!;

    protected UnifiedMediaItem? ActiveDetailItem { get; set; }
    protected bool IsDetailBusy { get; set; }

    protected abstract Task OnMediaDataMutatedAsync();

    protected void OpenDetail(UnifiedMediaItem item)
    {
        ActiveDetailItem = item;
    }

    protected async Task OpenRelatedGameAsync(int id)
    {
        var previous = ActiveDetailItem;
        if (previous is null || IsDetailBusy) return;
        SetBusy(true);
        try
        {
            var game = await GameService.GetByIdAndMap<Game>(id, [nameof(Game.ParentGame)], UserId);
            if (ActiveDetailItem == previous) OpenDetail(UnifiedMediaItem.FromGame(game));
        }
        catch (KeyNotFoundException)
        {
            Snackbar.Add("This game is no longer in the catalog.", Severity.Warning);
        }
        finally
        {
            SetBusy(false);
        }
    }

    protected async Task CreateDlcAsync(UnifiedMediaItem parent)
    {
        if (!CanUserEdit || parent.Kind != "game" || parent.IsDlc || IsDetailBusy) return;
        CloseDetail();
        await CatalogDialogs.OpenCreateCatalogEntryDialogAsync("dlc", parent.MediaId);
    }

    protected void CloseDetail()
    {
        ActiveDetailItem = null;
    }

    private void SetBusy(bool busy) => IsDetailBusy = busy;
    private Task RefreshAsync() => InvokeAsync(OnMediaDataMutatedAsync);

    private MediaLibraryActions LibraryActions => new(
        MyGameService, MyMovieService, MySeriesService, MyAnimeService,
        User, UserId, SetBusy, CloseDetail,
        ConfirmActionAsync, RefreshAsync, Snackbar);

    protected Task HandleAddToLibraryAsync(UnifiedMediaItem item)
        => LibraryActions.HandleAddToLibraryAsync(item);

    protected Task HandleRemoveFromLibraryAsync(UnifiedMediaItem item)
        => LibraryActions.HandleRemoveFromLibraryAsync(item);

    protected Task HandleUpdateGameStatusAsync((UnifiedMediaItem Item, GameStatus Status) args)
        => LibraryActions.HandleUpdateGameStatusAsync(args);

    protected Task HandleUpdateMediaStatusAsync((UnifiedMediaItem Item, MediaStatus Status) args)
        => LibraryActions.HandleUpdateMediaStatusAsync(args);

    protected Task HandleUpdateRatingAsync((UnifiedMediaItem Item, short? Rating) args)
        => LibraryActions.HandleUpdateRatingAsync(args);

    protected Task HandleUpdatePriorityAsync((UnifiedMediaItem Item, int Priority) args)
        => LibraryActions.HandleUpdatePriorityAsync(args);

    protected Task HandleLogSessionAsync((UnifiedMediaItem Item, double Amount) args)
        => LibraryActions.HandleLogSessionAsync(args);

    private MediaCatalogActions CatalogActions => new(
        GameService, MovieService, SeriesService, AnimeService,
        PrivilegedActions, GameMetadataRefreshService, CanUserEdit, SetBusy,
        CloseDetail, ConfirmActionAsync, RefreshAsync, Snackbar);

    protected Task HandleDeleteCatalogEntryAsync(UnifiedMediaItem item)
        => CatalogActions.HandleDeleteCatalogEntryAsync(item);

    protected Task HandleRefreshGameMetadataAsync(UnifiedMediaItem item)
        => CatalogActions.HandleRefreshGameMetadataAsync(item);

    private MediaImageService Images => new(
        DocumentService, PrivilegedActions, Snackbar);

    private LibraryDialogService LibraryDialogs => new(
        GameService, MovieService, SeriesService, AnimeService,
        MyGameService, MyMovieService, MySeriesService, MyAnimeService,
        User, UserId, CloseDetail, DialogService, RefreshAsync,
        Snackbar);

    protected Task OpenCreateLibraryEntryDialogAsync(string kind)
        => LibraryDialogs.OpenCreateLibraryEntryDialogAsync(kind);

    protected Task OpenEditLibraryEntryDialogAsync(UnifiedMediaItem item)
        => LibraryDialogs.OpenEditLibraryEntryDialogAsync(item);

    private CatalogDialogService CatalogDialogs => new(
        GameService, MovieService, SeriesService, AnimeService,
        PrivilegedActions, CanUserEdit, UserId, Mapper,
        Images, CloseDetail, DialogService, RefreshAsync, Snackbar);

    protected Task OpenCreateCatalogEntryDialogAsync(string kind)
        => CatalogDialogs.OpenCreateCatalogEntryDialogAsync(kind);

    protected Task OpenEditCatalogEntryDialogAsync(UnifiedMediaItem item)
        => CatalogDialogs.OpenEditCatalogEntryDialogAsync(item);

    protected async Task<bool> ConfirmActionAsync(string message)
    {
        var parameters = new DialogParameters<ConfirmationDialog>
        {
            { x => x.ContentText, message }
        };
        var options = new DialogOptions
        {
            CloseButton = true,
            CloseOnEscapeKey = true,
            MaxWidth = MaxWidth.ExtraSmall,
            FullWidth = true
        };
        var dialog = await DialogService.ShowAsync<ConfirmationDialog>("Confirm", parameters, options);
        var result = await dialog.Result;
        return result is { Canceled: false };
    }

}
