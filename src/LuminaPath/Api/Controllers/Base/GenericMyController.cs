using LuminaPath.Api.RateLimiting;
using LuminaPath.Core.Entities;
using LuminaPath.Core.Entities.Results;
using LuminaPath.Core.Dtos;
using LuminaPath.Core.Interfaces;
using LuminaPath.Core.Mapping;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.ModelServices.Base;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.AspNetCore.RateLimiting;
using System.Linq.Expressions;

namespace LuminaPath.Api.Controllers.Base
{
    public abstract class GenericMyController<TEntity, TEntityDto>(GenericMyModelService<TEntity> service,
            UserManager<LuminaUser> userManager,
            IObjectMapper mapper) : AuthorizedControllerBase(userManager)
        where TEntity : class, IMyMedia
        where TEntityDto : UserMediaDto
    {
        protected readonly GenericMyModelService<TEntity> _service = service;
        protected IEnumerable<string> Includes { get; set; } = new List<string>();
        public IObjectMapper Mapper { get; } = mapper;

        [HttpGet]
        [EnableRateLimiting(RateLimitPolicies.BroadReads)]
        public virtual async Task<ActionResult<PaginatedResult<TEntityDto>>> Get([FromQuery] MediaFilter mediaFilter)
        {
            var userId = CurrentUserId;
            if (string.IsNullOrWhiteSpace(userId))
            {
                return LoginRequired();
            }

            Expression<Func<TEntity, bool>> userFilter = entity => entity.LuminaUserId == userId;
            var result = await _service.GetAllPaginated<TEntityDto>(mediaFilter, Includes, userFilter);
            return Ok(new PaginatedResult<TEntityDto>(result));
        }

        [HttpGet("{id}")]
        public virtual async Task<ActionResult<TEntityDto>> GetById(int? id)
        {
            var userId = CurrentUserId;
            if (string.IsNullOrWhiteSpace(userId))
            {
                return LoginRequired();
            }

            TEntity result;
            try
            {
                result = await _service.GetById(id, userId, Includes);
            }
            catch (KeyNotFoundException)
            {
                return NotFound();
            }
            catch (ArgumentNullException)
            {
                return NotFound();
            }

            return Ok(Mapper.Map<TEntityDto>(result));
        }

        [HttpPost]
        [ProducesResponseType(StatusCodes.Status201Created)]
        [ProducesResponseType(typeof(ValidationProblemDetails), StatusCodes.Status400BadRequest)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
        public virtual async Task<ActionResult> PostAsync(TEntityDto viewModel)
        {
            if (!ModelState.IsValid)
            {
                return BadRequest(ModelState);
            }

            var user = CurrentLuminaUser;
            if (user is null)
            {
                return LoginRequired();
            }

            var entity = Mapper.Map<TEntity>(viewModel);
            var result = await _service.PostAsync(entity, user);
            return result.Match<ActionResult>(
                m => CreatedAtAction("GetById", new { id = m.Id }, Mapper.Map<TEntityDto>(m)),
                FailureToActionResult);
        }

        [HttpPut("{id}")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        [ProducesResponseType(typeof(ValidationProblemDetails), StatusCodes.Status400BadRequest)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
        public virtual async Task<IActionResult> PutAsync(int id, TEntityDto viewModel)
        {
            if (id != viewModel.Id)
            {
                return BadRequest("Id does not match entity");
            }

            var user = CurrentLuminaUser;
            if (user is null)
            {
                return LoginRequired();
            }

            var entity = Mapper.Map<TEntity>(viewModel);
            var result = await _service.PutAsync(entity, user, preservePriority: viewModel.Priority is null);
            return result.Match<IActionResult>(
                m => Ok(Mapper.Map<TEntityDto>(m)),
                FailureToActionResult);
        }

        [HttpDelete("{id}")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
        public virtual async Task<IActionResult> DeleteAsync(int? id)
        {
            var user = CurrentLuminaUser;
            if (user is null)
            {
                return LoginRequired();
            }

            var result = await _service.DeleteAsync(id, user);
            return result.Match<IActionResult>(
                m => Ok(),
                FailureToActionResult);
        }

        protected ActionResult FailureToActionResult(FailedResult failure)
        {
            if (failure is ValidationFailed validation)
            {
                var modelState = new ModelStateDictionary();
                foreach (var error in validation.Errors)
                {
                    modelState.AddModelError(error.PropertyName, error.ErrorMessage);
                }
                return ValidationProblem(modelState);
            }

            return failure.Kind switch
            {
                FailureKind.NotFound => NotFound(failure),
                FailureKind.Conflict => Conflict(failure),
                FailureKind.Forbidden => Forbid(),
                _ => BadRequest(failure)
            };
        }
    }
}
