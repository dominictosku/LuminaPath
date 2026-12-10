using LuminaPath.Core.Dtos;
using LuminaPath.Core.Entities.Results;
using LuminaPath.Api.Controllers.Base;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.ModelServices;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;

namespace LuminaPath.Api.Controllers
{
    [ApiController]
    [Authorize]
    [Route("api/[controller]")]
    public class QuestsController : AuthorizedControllerBase
    {
        private readonly IQuestService _service;
        private readonly IQuestFolderService _folders;
        private readonly IQuestSubtaskService _subtasks;

        [ActivatorUtilitiesConstructor]
        public QuestsController(
            IQuestService service,
            IQuestFolderService folders,
            IQuestSubtaskService subtasks,
            UserManager<LuminaUser> userManager)
            : base(userManager)
        {
            _service = service;
            _folders = folders;
            _subtasks = subtasks;
        }

        public QuestsController(QuestService service, UserManager<LuminaUser> userManager)
            : this(service, service, service, userManager)
        {
        }

        [HttpGet("board")]
        public Task<ActionResult<QuestBoardDto>> GetBoard()
            => WithUserOkAsync(userId => _service.GetBoardAsync(userId));

        [HttpPut("skills")]
        public Task<ActionResult<QuestBoardDto>> SaveSkills(QuestBoardDto board)
            => WithUserOkAsync(userId => _service.SaveSkillsAsync(userId, board));

        [HttpGet("for-game/{myGameId:int}")]
        public Task<ActionResult<List<QuestDto>>> GetForGame(int myGameId)
            => WithUserOkAsync(userId => _service.GetQuestsForMyGameAsync(userId, myGameId));

        [HttpPost]
        public Task<ActionResult<QuestMutationResultDto>> Create(QuestCreateDto dto)
            => WithUserAsync(async userId =>
                (await _service.CreateAsync(userId, dto)).Match<ActionResult<QuestMutationResultDto>>(
                    mutation => Ok(mutation),
                    failed => ToFailureActionResult(failed)));

        [HttpPatch("{id:int}")]
        public Task<ActionResult<QuestMutationResultDto>> Update(int id, QuestUpdateDto dto)
            => WithUserAsync(async userId =>
                (await _service.UpdateAsync(userId, id, dto)).Match<ActionResult<QuestMutationResultDto>>(
                    mutation => Ok(mutation),
                    failed => ToFailureActionResult(failed)));

        [HttpPost("{id:int}/occurrences")]
        public Task<ActionResult<QuestMutationResultDto>> MaterializeOccurrence(int id, QuestOccurrenceCreateDto dto)
            => WithUserAsync(async userId =>
                (await _service.MaterializeOccurrenceAsync(userId, id, dto)).Match<ActionResult<QuestMutationResultDto>>(
                    mutation => Ok(mutation),
                    failed => ToFailureActionResult(failed)));

        [HttpDelete("{id:int}")]
        public Task<IActionResult> Delete(int id)
            => WithUserAsync(async userId =>
                (await _service.DeleteAsync(userId, id)).Match<IActionResult>(_ => NoContent(), ToFailureActionResult));

        [HttpPut("reorder")]
        public Task<IActionResult> Reorder(List<QuestReorderItemDto> items)
            => WithUserAsync(async userId =>
                (await _service.ReorderAsync(userId, items)).Match<IActionResult>(_ => NoContent(), ToFailureActionResult));

        [HttpPost("{questId:int}/subtasks")]
        public Task<ActionResult<QuestMutationResultDto>> AddSubtask(int questId, QuestSubtaskCreateDto dto)
            => WithUserAsync(async userId =>
                (await _subtasks.AddSubtaskAsync(userId, questId, dto)).Match<ActionResult<QuestMutationResultDto>>(
                    mutation => Ok(mutation),
                    failed => ToFailureActionResult(failed)));

        [HttpPatch("{questId:int}/subtasks/{subtaskId:int}")]
        public Task<ActionResult<QuestMutationResultDto>> UpdateSubtask(int questId, int subtaskId, QuestSubtaskUpdateDto dto)
            => WithUserAsync(async userId =>
                (await _subtasks.UpdateSubtaskAsync(userId, questId, subtaskId, dto)).Match<ActionResult<QuestMutationResultDto>>(
                    mutation => Ok(mutation),
                    failed => ToFailureActionResult(failed)));

        [HttpDelete("{questId:int}/subtasks/{subtaskId:int}")]
        public Task<IActionResult> DeleteSubtask(int questId, int subtaskId)
            => WithUserAsync(async userId =>
                (await _subtasks.DeleteSubtaskAsync(userId, questId, subtaskId)).Match<IActionResult>(_ => NoContent(), ToFailureActionResult));

        // ===== Folders =================================================
        // Kept under /api/quests/folders rather than a sibling controller
        // so they share the same auth attribute + base policy as the
        // parent quest endpoints.

        [HttpGet("folders")]
        public Task<ActionResult<List<QuestFolderDto>>> GetFolders()
            => WithUserOkAsync(userId => _folders.GetFoldersAsync(userId));

        [HttpPost("folders")]
        public Task<ActionResult<QuestFolderDto>> CreateFolder(QuestFolderCreateDto dto)
            => WithUserAsync(async userId =>
                (await _folders.CreateFolderAsync(userId, dto)).Match<ActionResult<QuestFolderDto>>(
                    folder => Ok(folder),
                    failed => ToFailureActionResult(failed)));

        [HttpPatch("folders/{folderId:int}")]
        public Task<ActionResult<QuestFolderDto>> UpdateFolder(int folderId, QuestFolderUpdateDto dto)
            => WithUserAsync(async userId =>
                (await _folders.UpdateFolderAsync(userId, folderId, dto)).Match<ActionResult<QuestFolderDto>>(
                    folder => Ok(folder),
                    failed => ToFailureActionResult(failed)));

        [HttpDelete("folders/{folderId:int}")]
        public Task<IActionResult> DeleteFolder(int folderId)
            => WithUserAsync(async userId =>
                (await _folders.DeleteFolderAsync(userId, folderId)).Match<IActionResult>(_ => NoContent(), ToFailureActionResult));

        [HttpPut("folders/reorder")]
        public Task<IActionResult> ReorderFolders(List<QuestFolderReorderItemDto> items)
            => WithUserAsync(async userId =>
                (await _folders.ReorderFoldersAsync(userId, items)).Match<IActionResult>(_ => NoContent(), ToFailureActionResult));

        private ActionResult ToFailureActionResult(FailedResult failed)
        {
            return failed.Kind switch
            {
                FailureKind.NotFound => NotFound(failed),
                FailureKind.Conflict => Conflict(failed),
                FailureKind.Forbidden => Forbid(),
                _ => BadRequest(failed)
            };
        }

        private async Task<ActionResult<T>> WithUserOkAsync<T>(Func<string, Task<T>> action)
            => TryGetCurrentUserId(out var userId) ? Ok(await action(userId)) : LoginRequired();

        private async Task<ActionResult<T>> WithUserAsync<T>(Func<string, Task<ActionResult<T>>> action)
            => TryGetCurrentUserId(out var userId) ? await action(userId) : LoginRequired();

        private async Task<IActionResult> WithUserAsync(Func<string, Task<IActionResult>> action)
            => TryGetCurrentUserId(out var userId) ? await action(userId) : LoginRequired();
    }
}
