using LuminaPath.Api.Controllers.Base;
using LuminaPath.Api.RateLimiting;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.ModelServices;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace LuminaPath.Api.Controllers.Library;

[ApiController, Authorize, Route("api/library"), EnableRateLimiting(RateLimitPolicies.BroadReads)]
public sealed class LibraryQueriesController(LibraryQueryService queries, UserManager<LuminaUser> users)
    : AuthorizedControllerBase(users)
{
    [HttpGet("summary")]
    public async Task<ActionResult<LibrarySummary>> Summary(CancellationToken token)
    {
        if (!TryGetCurrentUserId(out var id)) return LoginRequired();
        return Ok(await queries.SummaryAsync(id, token));
    }

    [HttpGet("game-options")]
    public async Task<ActionResult<List<LibraryGameOption>>> GameOptions(string? search, CancellationToken token)
    {
        if (!TryGetCurrentUserId(out var id)) return LoginRequired();
        return Ok(await queries.OptionsAsync(id, search, token));
    }

    [HttpGet("releases")]
    public async Task<ActionResult<List<CalendarRelease>>> Releases(DateTimeOffset from, DateTimeOffset to, CancellationToken token)
    {
        if (to <= from || to - from > TimeSpan.FromDays(150)) return BadRequest("Choose a range of up to 150 days.");
        return Ok(await queries.ReleasesAsync(from.UtcDateTime, to.UtcDateTime, token));
    }
}
