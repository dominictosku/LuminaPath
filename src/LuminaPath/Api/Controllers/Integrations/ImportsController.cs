using System.Net;
using LuminaPath.Api.Controllers.Base;
using LuminaPath.Api.RateLimiting;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.Accounts;
using LuminaPath.Infrastructure.Services.Imports;
using LuminaPath.Infrastructure.Services.Integrations;
using LuminaPath.Infrastructure.Services.Settings;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace LuminaPath.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/imports")]
public sealed class ImportsController : AuthorizedControllerBase
{
    private readonly IExcelImportService _excelImportService;
    private readonly PSNService _psnService;
    private readonly ApplicationSettingsService _settingsService;
    private readonly LuminaUserService _userService;

    public ImportsController(
        IExcelImportService excelImportService,
        PSNService psnService,
        ApplicationSettingsService settingsService,
        LuminaUserService userService,
        UserManager<LuminaUser> userManager)
        : base(userManager)
    {
        _excelImportService = excelImportService;
        _psnService = psnService;
        _settingsService = settingsService;
        _userService = userService;
    }

    [HttpPost("excel/preview")]
    [EnableRateLimiting(RateLimitPolicies.Imports)]
    [RequestSizeLimit(ExcelService.MaxWorkbookBytes + 64 * 1024)]
    [ProducesResponseType(typeof(ExcelService.LibraryExcelPreviewResult), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult<ExcelService.LibraryExcelPreviewResult>> PreviewExcel(IFormFile? file)
    {
        var validationError = ValidateExcelFile(file);
        if (validationError is not null)
        {
            return BadRequest(new { message = validationError });
        }

        var user = await GetCurrentUserAsync();
        if (user is null)
        {
            return LoginRequired();
        }

        await using var stream = file!.OpenReadStream();
        try
        {
            return Ok(await _excelImportService.PreviewLibraryWorkbookAsync(stream, user));
        }
        catch (WorkbookValidationException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
    }

    [HttpPost("excel/import")]
    [EnableRateLimiting(RateLimitPolicies.Imports)]
    [RequestSizeLimit(ExcelService.MaxWorkbookBytes + 64 * 1024)]
    [ProducesResponseType(typeof(ExcelService.LibraryExcelImportResult), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult<ExcelService.LibraryExcelImportResult>> ImportExcel(IFormFile? file)
    {
        var validationError = ValidateExcelFile(file);
        if (validationError is not null)
        {
            return BadRequest(new { message = validationError });
        }

        var user = await GetCurrentUserAsync();
        if (user is null)
        {
            return LoginRequired();
        }

        await using var stream = file!.OpenReadStream();
        try
        {
            return Ok(await _excelImportService.ImportLibraryWorkbookAsync(stream, user));
        }
        catch (WorkbookValidationException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
    }

    [HttpGet("psn/status")]
    [EnableRateLimiting(RateLimitPolicies.BroadReads)]
    [ProducesResponseType(typeof(PsnStatusResponse), StatusCodes.Status200OK)]
    public async Task<ActionResult<PsnStatusResponse>> GetPsnStatus(CancellationToken cancellationToken)
    {
        var user = await GetCurrentUserAsync();
        if (user is null)
        {
            return LoginRequired();
        }

        var bearer = await _settingsService.GetPsnBearerTokenAsync(cancellationToken);
        var info = (await _userService.GetUser(user.Id))?.LuminaUserInfo;
        return Ok(new PsnStatusResponse(
            Configured: !string.IsNullOrWhiteSpace(bearer),
            PsnOnlineId: info?.PSNOnlineId,
            PsnAccountId: info?.PSNAccountId));
    }

    [HttpPost("psn/sync-profile")]
    [EnableRateLimiting(RateLimitPolicies.Imports)]
    [ProducesResponseType(typeof(PsnProfileSyncResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status503ServiceUnavailable)]
    public async Task<ActionResult<PsnProfileSyncResponse>> SyncPsnProfile(
        [FromBody] PsnOnlineIdRequest request,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request?.OnlineId))
        {
            return BadRequest(new { message = "PSN Online ID is required." });
        }

        var user = await GetCurrentUserAsync();
        if (user is null)
        {
            return LoginRequired();
        }

        var bearer = await _settingsService.GetPsnBearerTokenAsync(cancellationToken);
        if (string.IsNullOrWhiteSpace(bearer))
        {
            return Problem("PlayStation Network bearer token is not configured on the server.", statusCode: StatusCodes.Status503ServiceUnavailable);
        }

        try
        {
            var existing = (await _userService.GetUser(user.Id))?.LuminaUserInfo;
            var info = await _psnService.LoadProfileAsync(user.Id, request.OnlineId, bearer, existing, cancellationToken);
            if (!(await _userService.UpdateThirdParty(user.Id, info)).Succeeded)
                return Problem("Could not save the PlayStation profile.", statusCode: StatusCodes.Status503ServiceUnavailable);

            return Ok(new PsnProfileSyncResponse(
                info.PSNOnlineId, info.PSNAccountId, info.PSNTrophyLevel,
                info.PSNPlatinum, info.PSNGold, info.PSNSilver, info.PSNBronze));
        }
        catch (PsnRequestException ex)
        {
            return PsnError(ex);
        }
    }

    [HttpPost("psn/preview")]
    [EnableRateLimiting(RateLimitPolicies.Imports)]
    [ProducesResponseType(typeof(GameImportPreviewResult), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status503ServiceUnavailable)]
    public async Task<ActionResult<GameImportPreviewResult>> PreviewPsn(CancellationToken cancellationToken)
    {
        var (user, accountId, bearer, errorResult) = await ResolvePsnImportContextAsync(cancellationToken);
        if (errorResult is not null)
        {
            return errorResult;
        }

        try
        {
            var games = await _psnService.LoadGamesAsync(accountId!, bearer!, cancellationToken);
            return Ok(await _psnService.PreviewGames(user!, games, cancellationToken));
        }
        catch (PsnRequestException ex)
        {
            return PsnError(ex);
        }
    }

    [HttpPost("psn/import")]
    [EnableRateLimiting(RateLimitPolicies.Imports)]
    [ProducesResponseType(typeof(PsnImportSummaryResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status503ServiceUnavailable)]
    public async Task<ActionResult<PsnImportSummaryResponse>> ImportPsn(CancellationToken cancellationToken)
    {
        var (user, accountId, bearer, errorResult) = await ResolvePsnImportContextAsync(cancellationToken);
        if (errorResult is not null)
        {
            return errorResult;
        }

        try
        {
            var games = await _psnService.LoadGamesAsync(accountId!, bearer!, cancellationToken);
            var result = await _psnService.ImportGames(user!, games, cancellationToken);
            if (result.RowsImported == 0 && result.Errors.Count > 0)
                return Problem(result.Errors[0], statusCode: result.SaveFailed
                    ? StatusCodes.Status503ServiceUnavailable : StatusCodes.Status400BadRequest);

            return Ok(new PsnImportSummaryResponse(result.RowsImported) { Errors = result.Errors });
        }
        catch (PsnRequestException ex)
        {
            return PsnError(ex);
        }
    }

    private ActionResult PsnError(PsnRequestException ex) =>
        ex.StatusCode == HttpStatusCode.NotFound
            ? NotFound(new { message = ex.Message })
            : Problem(ex.Message, statusCode: StatusCodes.Status503ServiceUnavailable);

    private async Task<(LuminaUser? User, string? AccountId, string? Bearer, ActionResult? Error)> ResolvePsnImportContextAsync(
        CancellationToken cancellationToken)
    {
        var user = await GetCurrentUserAsync();
        if (user is null)
        {
            return (null, null, null, LoginRequired());
        }

        var bearer = await _settingsService.GetPsnBearerTokenAsync(cancellationToken);
        if (string.IsNullOrWhiteSpace(bearer))
        {
            return (null, null, null, Problem("PlayStation Network bearer token is not configured on the server.", statusCode: StatusCodes.Status503ServiceUnavailable));
        }

        var info = (await _userService.GetUser(user.Id))?.LuminaUserInfo;
        if (string.IsNullOrWhiteSpace(info?.PSNAccountId))
        {
            return (null, null, null, BadRequest(new { message = "Sync your PlayStation Network profile first." }));
        }

        return (user, info.PSNAccountId, bearer, null);
    }

    private static string? ValidateExcelFile(IFormFile? file)
    {
        if (file is null || file.Length == 0)
        {
            return "Please choose an Excel (.xlsx) workbook to upload.";
        }

        if (file.Length > ExcelService.MaxWorkbookBytes)
        {
            return $"Workbook exceeds maximum size of {ExcelService.MaxWorkbookBytes / (1024 * 1024)} MB.";
        }

        if (!Path.GetExtension(file.FileName).Equals(".xlsx", StringComparison.OrdinalIgnoreCase))
        {
            return "Only .xlsx Excel workbooks are supported.";
        }

        return null;
    }
}

public sealed record PsnOnlineIdRequest(string OnlineId);

public sealed record PsnStatusResponse(bool Configured, string? PsnOnlineId, string? PsnAccountId);

public sealed record PsnProfileSyncResponse(
    string OnlineId,
    string AccountId,
    int TrophyLevel,
    int Platinum,
    int Gold,
    int Silver,
    int Bronze);

public sealed record PsnImportSummaryResponse(int ImportedCount)
{
    public IReadOnlyList<string> Errors { get; init; } = [];
}
