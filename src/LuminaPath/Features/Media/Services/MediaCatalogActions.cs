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

internal sealed class MediaCatalogActions(
    GameService GameService,
    MovieService MovieService,
    SeriesService SeriesService,
    AnimeService AnimeService,
    PrivilegedActionAuthorization PrivilegedActions,
    GameMetadataRefreshService GameMetadataRefreshService,
    bool CanUserEdit,
    Action<bool> SetBusy,
    Action CloseDetail,
    Func<string, Task<bool>> ConfirmActionAsync,
    Func<Task> OnMediaDataMutatedAsync,
    ISnackbar Snackbar)
{
    public async Task HandleDeleteCatalogEntryAsync(UnifiedMediaItem item)
    {
        if (!CanUserEdit)
        {
            return;
        }

        var warning = item.Kind == "game" && !item.IsDlc
            ? " This also deletes all linked DLCs and their library entries. Unlink any DLCs you want to keep first."
            : "";
        if (!await ConfirmActionAsync($"Permanently delete \"{item.Title}\" from the catalog?{warning}"))
        {
            return;
        }

        if (!await PrivilegedActions.CheckAsync(AuthorizationPolicies.CatalogEditors))
        {
            return;
        }

        SetBusy(true);
        try
        {
            if (!MutationSucceeded(await DeleteCatalogEntryAsync(item.Kind, item.MediaId)))
            {
                return;
            }
            CloseDetail();
            Snackbar.Add($"Deleted \"{item.Title}\" from catalog", Severity.Info);
            await OnMediaDataMutatedAsync();
        }
        finally
        {
            SetBusy(false);
        }
    }

    private Task<Result<int, FailedResult>> DeleteCatalogEntryAsync(string kind, int id) => kind switch
    {
        "game" => GameService.DeleteAsync(id),
        "movie" => MovieService.DeleteAsync(id),
        "series" => SeriesService.DeleteAsync(id),
        "anime" => AnimeService.DeleteAsync(id),
        _ => Task.FromResult<Result<int, FailedResult>>(new FailedResult("Unsupported media type."))
    };

    public async Task HandleRefreshGameMetadataAsync(UnifiedMediaItem item)
    {
        if (item.Kind != "game" || !await PrivilegedActions.CheckAsync(AuthorizationPolicies.CatalogEditors))
        {
            return;
        }

        SetBusy(true);
        try
        {
            var result = await GameMetadataRefreshService.RefreshGameAsync(item.MediaId);
            result.Match(
                refreshed =>
                {
                    if (refreshed.UpdatedReleaseDate || refreshed.UpdatedCover)
                    {
                        Snackbar.Add($"Refreshed metadata for \"{item.Title}\" from {refreshed.Provider}", Severity.Success);
                    }
                    else
                    {
                        Snackbar.Add(refreshed.Message, Severity.Info);
                    }
                    return 0;
                },
                err =>
                {
                    Snackbar.Add(string.Join(", ", err.errorMessage), Severity.Warning);
                    return 0;
                });

            await OnMediaDataMutatedAsync();
        }
        finally
        {
            SetBusy(false);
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
