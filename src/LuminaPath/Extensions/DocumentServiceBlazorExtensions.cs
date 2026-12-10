using LuminaPath.Core.Entities.Results;
using LuminaPath.Core.Interfaces;
using LuminaPath.Core.Models;
using LuminaPath.Infrastructure.Services.ModelServices;
using Microsoft.AspNetCore.Components.Forms;

namespace LuminaPath.Extensions;

/// <summary>
/// Keeps Blazor's <see cref="IBrowserFile"/> type confined to the web host layer
/// instead of leaking <c>Microsoft.AspNetCore.Components.Forms</c> into
/// <c>LuminaPath.Infrastructure</c>.
/// </summary>
public static class DocumentServiceBlazorExtensions
{
    public static async Task<Result<MediaDocument, FailedResult>> CreateDocument(
        this DocumentService documentService,
        IBrowserFile file,
        IMedia<MediaDocument>? media = null)
    {
        try
        {
            await using var stream = file.OpenReadStream(DocumentService.MaxAllowedUploadSizeBytes);
            return await documentService.CreateDocument(stream, file.Name, file.ContentType, media);
        }
        catch (IOException)
        {
            return new FailedResult("Could not upload file");
        }
    }
}
