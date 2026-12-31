using System.Text.Json.Serialization;
using LuminaPath.Api.Controllers.Base;
using LuminaPath.Api.RateLimiting;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.Imports;
using LuminaPath.Infrastructure.Services.Integrations;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace LuminaPath.Api.Controllers;

[ApiController]
[Route("api/steam")]
[Authorize]
public sealed class SteamController : AuthorizedControllerBase
{
    private readonly MediaImportService _mediaImportService;

    public SteamController(MediaImportService mediaImportService, UserManager<LuminaUser> userManager)
        : base(userManager)
    {
        _mediaImportService = mediaImportService;
    }

    [HttpGet("status")]
    [EnableRateLimiting(RateLimitPolicies.BroadReads)]
    public async Task<ActionResult<SteamStatusResponse>> GetStatus(CancellationToken cancellationToken)
    {
        return new SteamStatusResponse(await _mediaImportService.IsSteamConfiguredAsync(cancellationToken));
    }

    [HttpPost("preview")]
    [EnableRateLimiting(RateLimitPolicies.Imports)]
    [RequestSizeLimit(SteamIdentifierRequest.MaxRequestBytes)]
    public async Task<ActionResult<SteamLibraryPreview>> Preview([FromBody] SteamIdentifierRequest request, CancellationToken cancellationToken)
    {
        if (!await _mediaImportService.IsSteamConfiguredAsync(cancellationToken))
        {
            return Problem("Steam Web API key is not configured on the server.", statusCode: 503);
        }
        if (string.IsNullOrWhiteSpace(request?.Identifier))
        {
            return BadRequest(new { message = "Identifier is required." });
        }

        var preview = await _mediaImportService.PreviewSteamLibraryAsync(request.Identifier, cancellationToken);
        if (preview is null)
        {
            return NotFound(new { message = "Could not resolve that Steam ID. Check the spelling or use the steamID64." });
        }

        return Ok(preview);
    }

    [HttpPost("import")]
    [EnableRateLimiting(RateLimitPolicies.Imports)]
    [RequestSizeLimit(SteamIdentifierRequest.MaxRequestBytes)]
    public async Task<ActionResult<SteamImportResponse>> Import([FromBody] SteamIdentifierRequest request, CancellationToken cancellationToken)
    {
        if (!await _mediaImportService.IsSteamConfiguredAsync(cancellationToken))
        {
            return Problem("Steam Web API key is not configured on the server.", statusCode: 503);
        }
        if (string.IsNullOrWhiteSpace(request?.Identifier))
        {
            return BadRequest(new { message = "Identifier is required." });
        }

        var user = await GetCurrentUserAsync();
        if (user is null)
        {
            return Unauthorized();
        }

        var result = await _mediaImportService.ImportSteamLibraryAsync(user, request.Identifier, cancellationToken);
        if (string.IsNullOrEmpty(result.SteamId))
        {
            return NotFound(new { message = "Could not resolve that Steam ID." });
        }

        var message = result.Total == 0
            ? "No games returned. Make sure your Steam profile and game details are public."
            : null;
        return new SteamImportResponse(result, message);
    }
}

public sealed record SteamStatusResponse(bool Configured);

public sealed record SteamImportResponse(
    SteamImportResult Result,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Message = null);

public sealed class SteamIdentifierRequest
{
    public const int MaxIdentifierLength = 128;
    public const int MaxRequestBytes = 4 * 1024;

    public string Identifier { get; set; } = string.Empty;
}
