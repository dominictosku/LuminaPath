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

internal sealed class MediaImageService(
    DocumentService DocumentService,
    PrivilegedActionAuthorization PrivilegedActions,
    ISnackbar Snackbar)
{
    public async Task HandleSubmitFileAsync<TViewModel>(IBrowserFile file, TViewModel model)
        where TViewModel : class, IMedia<MediaDocument>
    {
        if (!await PrivilegedActions.CheckAsync(AuthorizationPolicies.CatalogEditors))
        {
            return;
        }

        try
        {
            var result = await DocumentService.CreateDocument(file, model);
            result.Match(
                doc =>
                {
                    model.Image = doc;
                    Snackbar.Add("Cover uploaded", Severity.Success);
                    return 0;
                },
                err =>
                {
                    Snackbar.Add(string.Join(", ", err.errorMessage), Severity.Error);
                    return 0;
                });
        }
        catch (Exception ex)
        {
            Snackbar.Add($"Failed to upload cover: {ex.Message}", Severity.Error);
        }
    }

    public async Task HandleDeleteImageAsync<TViewModel>(TViewModel model)
        where TViewModel : class, IMedia<MediaDocument>
    {
        if (!await PrivilegedActions.CheckAsync(AuthorizationPolicies.CatalogEditors))
        {
            return;
        }

        if (model.Image == null)
        {
            return;
        }

        try
        {
            await DocumentService.DeleteMediaDocument(model);
            Snackbar.Add("Image deleted", Severity.Info);
        }
        catch (Exception ex)
        {
            Snackbar.Add($"Failed to delete image: {ex.Message}", Severity.Error);
        }
    }
}
