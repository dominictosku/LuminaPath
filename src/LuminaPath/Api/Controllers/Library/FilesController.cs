using LuminaPath.Infrastructure;
using LuminaPath.Api.RateLimiting;
using System.Security.Claims;
using System.Security.Cryptography;
using LuminaPath.Core.Interfaces;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.Auditing;
using LuminaPath.Infrastructure.Services.Storage;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Api.Controllers
{
    [ApiController]
    [Authorize]
    [Route("api/[controller]")]
    public class FilesController : ControllerBase
    {
        /// <summary>
        /// 3 MB hard cap on uploaded covers — matches DocumentService's
        /// MaxAllowedSize for IBrowserFile uploads. Anything larger gets
        /// rejected before we touch the storage backend.
        /// </summary>
        private const long MaxUploadBytes = 3 * 1024 * 1024;
        private const int MaxUploadRequestBytes = (3 * 1024 * 1024) + (64 * 1024);

        private readonly IStorageService Storage;
        private readonly AuditLogService? _auditLog;
        private readonly IDbContextFactory<LuminaPathDbContext>? _dbContextFactory;
        private readonly IAuthorizationService? _authorization;

        public FilesController(
            IStorageService azureStorage,
            AuditLogService? auditLog = null,
            IDbContextFactory<LuminaPathDbContext>? dbContextFactory = null,
            IAuthorizationService? authorization = null)
        {
            Storage = azureStorage;
            _auditLog = auditLog;
            _dbContextFactory = dbContextFactory;
            _authorization = authorization;
        }

        /// <summary>
        /// Uploads a single cover image. Gated by the CatalogEditors
        /// policy because the only legitimate caller is the catalog
        /// create/edit dialog. We additionally check that the file is
        /// non-empty, fits the size cap, and is one of the raster image
        /// formats we can identify by file signature. SVG is deliberately
        /// excluded because serving it from the app origin can become
        /// stored XSS.
        /// </summary>
        [HttpPost]
        [Authorize(Policy = AuthorizationPolicies.CatalogEditors)]
        [EnableRateLimiting(RateLimitPolicies.Uploads)]
        [RequestSizeLimit(MaxUploadRequestBytes)]
        public async Task<IActionResult> PostImage(IFormFile? file, CancellationToken cancellationToken = default)
        {
            if (file is null || file.Length == 0)
            {
                await AuditFileAsync(
                    AuditActions.DocumentUploaded,
                    AuditOutcomes.Failure,
                    file?.FileName,
                    file?.ContentType,
                    "Empty upload.");
                return BadRequest("No file was uploaded.");
            }

            if (file.Length > MaxUploadBytes)
            {
                await AuditFileAsync(
                    AuditActions.DocumentUploaded,
                    AuditOutcomes.Failure,
                    file.FileName,
                    file.ContentType,
                    $"File exceeds the {MaxUploadBytes / 1024} KiB limit.");
                return new ObjectResult($"File is too large. Maximum allowed size is {MaxUploadBytes / 1024} KiB.")
                {
                    StatusCode = StatusCodes.Status413PayloadTooLarge,
                };
            }

            await using var sourceStream = file.OpenReadStream();
            await using var bufferedStream = new MemoryStream();
            await sourceStream.CopyToAsync(bufferedStream, cancellationToken);
            bufferedStream.Position = 0;

            var imageType = FileUploadSecurity.DetectAllowedRasterImage(bufferedStream);
            if (imageType is null)
            {
                await AuditFileAsync(
                    AuditActions.DocumentUploaded,
                    AuditOutcomes.Failure,
                    file.FileName,
                    file.ContentType,
                    "Unsupported or unrecognized image signature.");
                return new ObjectResult("Only raster image uploads are allowed (png, jpg, webp, gif, bmp).")
                {
                    StatusCode = StatusCodes.Status415UnsupportedMediaType,
                };
            }

            bufferedStream.Position = 0;
            var storageName = $"{Guid.NewGuid():N}{imageType.Extension}";
            var result = await Storage.UploadAsync(bufferedStream, storageName, imageType.ContentType);
            if (result.Error)
            {
                await AuditFileAsync(
                    AuditActions.DocumentUploaded,
                    AuditOutcomes.Failure,
                    file.FileName,
                    imageType.ContentType,
                    result.Status);
                return BadRequest(result.Status);
            }

            var storedName = result.Blob.Name ?? storageName;
            var contentType = result.Blob.ContentType ?? imageType.ContentType;

            await AuditFileAsync(
                AuditActions.DocumentUploaded,
                AuditOutcomes.Success,
                storedName,
                contentType);

            bufferedStream.Position = 0;
            var checksumBytes = await SHA256.HashDataAsync(bufferedStream, cancellationToken);
            var checksumHex = Convert.ToHexStringLower(checksumBytes);

            // Return enough metadata for callers to wire the file into a
            // freshly-created entity (e.g. Game.Image) without needing a
            // follow-up lookup. `Url` matches Document.Url so the mobile
            // app can render the cover immediately.
            return Ok(new
            {
                Message = "File uploaded successfully.",
                Name = file.FileName,
                StorageName = storedName,
                ContentType = contentType,
                Size = bufferedStream.Length,
                ChecksumSha256 = checksumHex,
                Url = $"api/files/{storedName}"
            });
        }

        // Inherits the class-level [Authorize] — no AllowAnonymous on
        // file downloads. Cover images are still served to any signed-in
        // user (it's a shared catalog), but anonymous callers can't
        // enumerate or scrape blob storage by guessing names.
        [HttpGet("{url}")]
        public async Task<IActionResult> GetImage(string url)
        {
            if (!FileUploadSecurity.IsValidStorageFileName(url))
            {
                return BadRequest("Invalid file name.");
            }

            if (_dbContextFactory is not null)
            {
                await using var dbContext = await _dbContextFactory.CreateDbContextAsync();
                var userDocumentOwnerId = await dbContext.UserDocuments
                    .AsNoTracking()
                    .Where(document => document.StorageName == url || (document.StorageName == null && document.Name == url))
                    .Select(document => document.UserId)
                    .FirstOrDefaultAsync();

                if (!string.IsNullOrEmpty(userDocumentOwnerId))
                {
                    var callerUserId = User?.FindFirstValue(ClaimTypes.NameIdentifier);
                    if (!string.Equals(callerUserId, userDocumentOwnerId, StringComparison.Ordinal)
                        && (_authorization is null || User is null
                            || !(await _authorization.AuthorizeAsync(User, AuthorizationPolicies.Administrators)).Succeeded))
                    {
                        await AuditFileAsync(
                            AuditActions.DocumentDownloaded,
                            AuditOutcomes.Failure,
                            url,
                            errorMessage: "Access denied to private user document.");
                        return Forbid();
                    }
                }
            }

            var eTag = $"\"{url}\"";
            if (Request.Headers.IfNoneMatch.ToString() == eTag)
            {
                Response.Headers.CacheControl = "private, max-age=31536000, immutable";
                Response.Headers.XContentTypeOptions = "nosniff";
                return StatusCode(StatusCodes.Status304NotModified);
            }

            var result = await Storage.DownloadAsync(url);
            if (result is null || result.Content is null)
            {
                if (ShouldAuditDownload(null))
                {
                    await AuditFileAsync(
                        AuditActions.DocumentDownloaded,
                        AuditOutcomes.Failure,
                        url,
                        errorMessage: "File was not found.");
                }

                Response.Headers.CacheControl = "no-cache, no-store";
                Response.Headers.XContentTypeOptions = "nosniff";
                return File("/Images/Placeholder.png", "image/png");
            }

            if (ShouldAuditDownload(result.ContentType))
            {
                await AuditFileAsync(
                    AuditActions.DocumentDownloaded,
                    AuditOutcomes.Success,
                    url,
                    result.ContentType);
            }

            var contentType = result.ContentType ?? "image/png";
            Response.Headers.ETag = eTag;
            Response.Headers.CacheControl = "private, max-age=31536000, immutable";
            Response.Headers.XContentTypeOptions = "nosniff";

            // Never serve active web content (e.g. legacy SVG/HTML) inline from the app origin.
            if (FileUploadSecurity.IsActiveWebContent(url, contentType))
            {
                contentType = "application/octet-stream";
                Response.Headers.ContentDisposition = $"attachment; filename=\"{url}\"";
            }

            return new FileStreamResult(result.Content, contentType);
        }

        private bool ShouldAuditDownload(string? contentType)
        {
            if (Request.Query.ContainsKey("audit") || Request.Query.ContainsKey("download"))
            {
                return true;
            }

            return !string.IsNullOrWhiteSpace(contentType)
                && !contentType.StartsWith("image/", StringComparison.OrdinalIgnoreCase);
        }

        private Task AuditFileAsync(
            string action,
            string outcome,
            string? fileName,
            string? contentType = null,
            string? errorMessage = null)
        {
            if (_auditLog is null)
            {
                return Task.CompletedTask;
            }

            return _auditLog.RecordAsync(new AuditLogEntry
            {
                Category = AuditCategories.Document,
                Action = action,
                Outcome = outcome,
                TargetType = "File",
                TargetId = fileName,
                TargetName = fileName,
                Metadata = new
                {
                    source = "FilesController",
                    contentType
                },
                ErrorMessage = errorMessage
            });
        }
    }
}
