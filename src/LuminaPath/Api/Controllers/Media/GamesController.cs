using LuminaPath.Core.Dtos;
using LuminaPath.Core.Mapping;
using LuminaPath.Core.Models;
using LuminaPath.Api.Controllers.Base;
using LuminaPath.Infrastructure.Services.Application;
using LuminaPath.Infrastructure.Services.ModelServices;
using LuminaPath.Infrastructure.Identity;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using System.Security.Claims;

namespace LuminaPath.Api.Controllers
{
    public class GamesController : MediaController<Game, GamesDto, GameService, MyGame>
    {
        private readonly NewsAggregationService _newsAggregationService;

        public GamesController(GameService service, IObjectMapper mapper, NewsAggregationService newsAggregationService) : base(service, mapper)
        {
            _newsAggregationService = newsAggregationService;
            Includes = new List<string>() { nameof(Game.Image), nameof(Game.MyGames) };
        }

        public override async Task<ActionResult<GamesDto>> GetById(int? id)
        {
            if (id is null) return NotFound();
            var userId = User?.FindFirstValue(ClaimTypes.NameIdentifier);
            try
            {
                var game = await MediaService.GetByIdAndMap<GamesDto>(id, Includes.Append(nameof(Game.ParentGame)), userId);
                game.Dlcs = await MediaService.GetDlcsAsync(id.Value, userId, HttpContext?.RequestAborted ?? default);
                return Ok(game);
            }
            catch (KeyNotFoundException)
            {
                return NotFound();
            }
        }

        public record ParentChange(int? ExpectedParentId, int? ParentGameId);

        [HttpPut("{id:int}/parent")]
        [Authorize(Policy = AuthorizationPolicies.CatalogEditors)]
        [ProducesResponseType(StatusCodes.Status204NoContent)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        [ProducesResponseType(StatusCodes.Status409Conflict)]
        public async Task<IActionResult> SetParent(int id, ParentChange change)
        {
            var result = await MediaService.SetParentAsync(id, change.ExpectedParentId, change.ParentGameId);
            return result.Match<IActionResult>(_ => NoContent(), FailureToActionResult);
        }

        [HttpGet("{id:int}/news")]
        public async Task<ActionResult<IReadOnlyList<GameNewsItemDto>>> GetNews(int id, [FromQuery] bool refresh = false, CancellationToken cancellationToken = default)
        {
            var result = await _newsAggregationService.GetGameNewsAsync(id, refresh, cancellationToken);
            return result is null ? NotFound() : Ok(result);
        }

        [HttpGet("{id:int}/dlcs")]
        public async Task<ActionResult<IReadOnlyList<GamesNoIncludeDto>>> GetDlcs(int id, CancellationToken cancellationToken = default)
        {
            return Ok(await MediaService.GetDlcsAsync(id, User?.FindFirstValue(ClaimTypes.NameIdentifier), cancellationToken));
        }
    }
}
