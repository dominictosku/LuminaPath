using LuminaPath.Api.RateLimiting;
using LuminaPath.Core.Dtos;
using LuminaPath.Core.Entities.Results;
using LuminaPath.Api.Controllers.Base;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.ModelServices;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace LuminaPath.Api.Controllers
{
    [ApiController]
    [Authorize]
    [Route("api/[controller]")]
    public class GamingSessionsController : AuthorizedControllerBase
    {
        private readonly IGamingSessionService _service;

        public GamingSessionsController(IGamingSessionService service, UserManager<LuminaUser> userManager)
            : base(userManager)
        {
            _service = service;
        }

        [HttpGet]
        [EnableRateLimiting(RateLimitPolicies.BroadReads)]
        public async Task<ActionResult<List<GamingSessionDto>>> Get(
            [FromQuery] int? myGameId,
            [FromQuery] DateTime? from,
            [FromQuery] DateTime? to)
        {
            var userId = CurrentUserId;
            return string.IsNullOrWhiteSpace(userId)
                ? LoginRequired()
                : Ok(await _service.GetForUserAsync(userId, myGameId, from, to));
        }

        [HttpPost]
        public async Task<ActionResult<GamingSessionDto>> Post(GamingSessionDto dto)
        {
            var userId = CurrentUserId;
            if (string.IsNullOrWhiteSpace(userId)) return LoginRequired();

            var result = await _service.CreateAsync(userId, dto);
            return result.Match<ActionResult>(
                created => CreatedAtAction(nameof(Get), new { id = created.Id }, created),
                failed => BadRequest(failed));
        }

        [HttpPut("{id:int}")]
        public async Task<ActionResult<GamingSessionDto>> Put(int id, GamingSessionDto dto)
        {
            var userId = CurrentUserId;
            if (string.IsNullOrWhiteSpace(userId)) return LoginRequired();

            var result = await _service.UpdateAsync(userId, id, dto);
            return result.Match<ActionResult>(
                updated => Ok(updated),
                ToFailureActionResult);
        }

        [HttpDelete("{id:int}")]
        public async Task<ActionResult> Delete(int id)
        {
            var userId = CurrentUserId;
            if (string.IsNullOrWhiteSpace(userId)) return LoginRequired();

            var result = await _service.DeleteAsync(userId, id);
            return result.Match<ActionResult>(
                _ => Ok(),
                ToFailureActionResult);
        }

        private ActionResult ToFailureActionResult(FailedResult failed)
            => failed.Kind == FailureKind.NotFound ? NotFound(failed) : BadRequest(failed);

        [HttpGet("forecast/{myGameId:int}")]
        [EnableRateLimiting(RateLimitPolicies.BroadReads)]
        public async Task<ActionResult<GameForecastDto>> Forecast(int myGameId)
        {
            var userId = CurrentUserId;
            if (string.IsNullOrWhiteSpace(userId)) return LoginRequired();

            var forecast = await _service.GetForecastAsync(userId, myGameId);
            return forecast == null ? NotFound("Game not found in your library.") : Ok(forecast);
        }
    }
}
