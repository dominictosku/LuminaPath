using LuminaPath.Api.Controllers.Base;
using LuminaPath.Api.RateLimiting;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services;
using LuminaPath.Infrastructure.Services.Imports;
using LuminaPath.Infrastructure.Services.ModelServices;
using LuminaPath.Infrastructure.Services.ThirdParty;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using static LuminaPath.Core.Entities.PSN.PSNTitles;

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

        var onlineId = request.OnlineId.Trim();
        var profile = await _psnService.GetProfile(onlineId, bearer);
        if (string.IsNullOrWhiteSpace(profile.Profile?.AccountId))
        {
            return NotFound(new { message = "PlayStation Network profile could not be found." });
        }

        var trophies = await _psnService.GetUserProfileTrophy(profile.Profile.AccountId, bearer);
        var info = (await _userService.GetUser(user.Id))?.LuminaUserInfo ?? new LuminaPath.Core.Models.ThirdParty.LuminaUserInfo { UserId = user.Id };
        info.UserId = user.Id;
        info.PSNOnlineId = onlineId;
        info.PSNAccountId = profile.Profile.AccountId;
        info.PSNTrophyLevel = trophies.TrophyLevel;
        info.PSNPlatinum = trophies.EarnedTrophies?.Platinum ?? 0;
        info.PSNGold = trophies.EarnedTrophies?.Gold ?? 0;
        info.PSNSilver = trophies.EarnedTrophies?.Silver ?? 0;
        info.PSNBronze = trophies.EarnedTrophies?.Bronze ?? 0;

        await _userService.UpdateThirdParty(user.Id, info);
        return Ok(new PsnProfileSyncResponse(
            OnlineId: onlineId,
            AccountId: info.PSNAccountId,
            TrophyLevel: info.PSNTrophyLevel,
            Platinum: info.PSNPlatinum,
            Gold: info.PSNGold,
            Silver: info.PSNSilver,
            Bronze: info.PSNBronze));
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

        var titles = await FetchAllPsnTitlesAsync(accountId!, bearer!);
        var dtos = _psnService.ConvertPSNTitles(titles);
        var preview = await _psnService.PreviewGames(user!, dtos);
        return Ok(preview);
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

        var titles = await FetchAllPsnTitlesAsync(accountId!, bearer!);
        var dtos = _psnService.ConvertPSNTitles(titles);
        await _psnService.ImportGames(user!, dtos);
        return Ok(new PsnImportSummaryResponse(ImportedCount: dtos.Count));
    }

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

    private async Task<GameData> FetchAllPsnTitlesAsync(string accountId, string bearer)
    {
        var combined = new GameData { Titles = [] };
        var offset = 0;
        const int maxPages = 10;

        for (var page = 0; page < maxPages; page++)
        {
            var chunk = await _psnService.GetTitles(offset, accountId, bearer);
            if (chunk.Titles is null || chunk.Titles.Count == 0)
            {
                break;
            }

            combined.Titles.AddRange(chunk.Titles);
            if (chunk.NextOffset is null || chunk.NextOffset <= offset)
            {
                break;
            }

            offset = chunk.NextOffset.Value;
        }

        return combined;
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

public sealed record PsnImportSummaryResponse(int ImportedCount);
