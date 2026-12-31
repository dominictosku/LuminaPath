using LuminaPath.Components.Dialogs;
using LuminaPath.Core.Entities.Results;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Interfaces;
using LuminaPath.Core.Mapping;
using LuminaPath.Core.Models;
using LuminaPath.Extensions;
using LuminaPath.Features.Auth;
using LuminaPath.Features.Media.Models;
using LuminaPath.Features.Media.Services;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.Documents;
using LuminaPath.Infrastructure.Services.Integrations;
using LuminaPath.Infrastructure.Services.Media;
using Microsoft.AspNetCore.Components;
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
    [Inject] private ILogger<UnifiedMediaPageBase> ActionLogger { get; set; } = default!;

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
        if (previous is null) return;
        await RunActionAsync(null, async () =>
        {
            try
            {
                var game = await GameService.GetByIdAndMap<Game>(id, [nameof(Game.ParentGame)], UserId);
                if (ActiveDetailItem == previous) OpenDetail(UnifiedMediaItem.FromGame(game));
            }
            catch (KeyNotFoundException)
            {
                Snackbar.Add("This game is no longer in the catalog.", Severity.Warning);
            }
        });
    }

    protected async Task CreateDlcAsync(UnifiedMediaItem parent)
    {
        if (!CanUserEdit || parent.Kind != "game" || parent.IsDlc || IsDetailBusy) return;
        CloseDetail();
        await RunActionAsync(parent, () => CatalogDialogs.OpenCreateCatalogEntryDialogAsync("dlc", parent.MediaId));
    }

    protected void CloseDetail()
    {
        ActiveDetailItem = null;
    }

    private void CloseIfCurrent(UnifiedMediaItem item)
    {
        if (ActiveDetailItem?.MediaId == item.MediaId && ActiveDetailItem.Kind == item.Kind)
            CloseDetail();
    }

    // Blazor can dispatch another click while a confirmation or service call is awaited.
    private async Task RunActionAsync(UnifiedMediaItem? item, Func<Task> action)
    {
        if (IsDetailBusy) return;
        IsDetailBusy = true;
        try
        {
            await action();
        }
        catch (KeyNotFoundException) when (item is not null)
        {
            CloseIfCurrent(item);
            Snackbar.Add("This entry is no longer available.", Severity.Warning);
            await OnMediaDataMutatedAsync();
        }
        catch (Exception ex)
        {
            ActionLogger.LogError(ex, "Media action failed for {Kind} {MediaId}", item?.Kind, item?.MediaId);
            Snackbar.Add("Couldn’t complete this action. Please try again.", Severity.Error);
        }
        finally
        {
            IsDetailBusy = false;
        }
    }

    private MediaLibraryActions LibraryActions(UnifiedMediaItem item) => new(
        MyGameService, MyMovieService, MySeriesService, MyAnimeService,
        User, UserId, () => CloseIfCurrent(item),
        message => ConfirmActionAsync(message, fromLibrary: true), OnMediaDataMutatedAsync, Snackbar);

    protected Task HandleAddToLibraryAsync(UnifiedMediaItem item)
        => RunActionAsync(item, () => LibraryActions(item).HandleAddToLibraryAsync(item));

    protected Task HandleRemoveFromLibraryAsync(UnifiedMediaItem item)
        => RunActionAsync(item, () => LibraryActions(item).HandleRemoveFromLibraryAsync(item));

    protected Task HandleUpdateGameStatusAsync((UnifiedMediaItem Item, GameStatus Status) args)
        => RunActionAsync(args.Item, () => LibraryActions(args.Item).HandleUpdateGameStatusAsync(args));

    protected Task HandleUpdateMediaStatusAsync((UnifiedMediaItem Item, MediaStatus Status) args)
        => RunActionAsync(args.Item, () => LibraryActions(args.Item).HandleUpdateMediaStatusAsync(args));

    protected Task HandleUpdateRatingAsync((UnifiedMediaItem Item, short? Rating) args)
        => RunActionAsync(args.Item, () => LibraryActions(args.Item).HandleUpdateRatingAsync(args));

    protected Task HandleUpdatePriorityAsync((UnifiedMediaItem Item, int Priority) args)
        => RunActionAsync(args.Item, () => LibraryActions(args.Item).HandleUpdatePriorityAsync(args));

    protected Task HandleLogSessionAsync((UnifiedMediaItem Item, double Amount) args)
        => RunActionAsync(args.Item, () => LibraryActions(args.Item).HandleLogSessionAsync(args));

    private MediaCatalogActions CatalogActions(UnifiedMediaItem item) => new(
        GameService, MovieService, SeriesService, AnimeService,
        PrivilegedActions, GameMetadataRefreshService, CanUserEdit,
        () => CloseIfCurrent(item), message => ConfirmActionAsync(message, fromLibrary: false), OnMediaDataMutatedAsync, Snackbar);

    protected Task HandleDeleteCatalogEntryAsync(UnifiedMediaItem item)
        => RunActionAsync(item, () => CatalogActions(item).HandleDeleteCatalogEntryAsync(item));

    protected Task HandleRefreshGameMetadataAsync(UnifiedMediaItem item)
        => RunActionAsync(item, () => CatalogActions(item).HandleRefreshGameMetadataAsync(item));

    private MediaImageService Images => new(
        DocumentService, PrivilegedActions, Snackbar);

    private LibraryDialogService LibraryDialogs => new(
        GameService, MovieService, SeriesService, AnimeService,
        MyGameService, MyMovieService, MySeriesService, MyAnimeService,
        User, UserId, CloseDetail, DialogService, OnMediaDataMutatedAsync,
        Snackbar);

    protected Task OpenCreateLibraryEntryDialogAsync(string kind)
        => RunActionAsync(null, () => LibraryDialogs.OpenCreateLibraryEntryDialogAsync(kind));

    protected Task OpenEditLibraryEntryDialogAsync(UnifiedMediaItem item)
        => RunActionAsync(item, () => LibraryDialogs.OpenEditLibraryEntryDialogAsync(item));

    private CatalogDialogService CatalogDialogs => new(
        GameService, MovieService, SeriesService, AnimeService,
        PrivilegedActions, CanUserEdit, UserId, Mapper,
        Images, CloseDetail, DialogService, OnMediaDataMutatedAsync, Snackbar);

    protected Task OpenCreateCatalogEntryDialogAsync(string kind)
        => RunActionAsync(null, () => CatalogDialogs.OpenCreateCatalogEntryDialogAsync(kind));

    protected Task OpenEditCatalogEntryDialogAsync(UnifiedMediaItem item)
        => RunActionAsync(item, () => CatalogDialogs.OpenEditCatalogEntryDialogAsync(item));

    private async Task<bool> ConfirmActionAsync(string message, bool fromLibrary)
    {
        var parameters = new DialogParameters<ConfirmationDialog>
        {
            { x => x.ContentText, message },
            { x => x.TitleText, fromLibrary ? "Remove from library" : "Delete from catalog" },
            { x => x.ConfirmText, fromLibrary ? "Remove" : "Delete" },
            { x => x.ConfirmIcon, fromLibrary ? Icons.Material.Filled.RemoveCircleOutline : Icons.Material.Filled.Delete }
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
