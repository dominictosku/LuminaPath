using LuminaPath.Core.Dtos;
using LuminaPath.Infrastructure.Controllers.Base;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.ModelServices;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;

namespace LuminaPath.Infrastructure.Controllers
{
    [ApiController]
    [Authorize]
    [Route("api/[controller]")]
    public class QuestsController : AuthorizedControllerBase
    {
        private readonly QuestService _service;

        public QuestsController(QuestService service, UserManager<LuminaUser> userManager)
            : base(userManager)
        {
            _service = service;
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
                    failed => BadRequest(failed)));

        [HttpPatch("{id:int}")]
        public Task<ActionResult<QuestMutationResultDto>> Update(int id, QuestUpdateDto dto)
            => WithUserAsync(async userId =>
                (await _service.UpdateAsync(userId, id, dto)).Match<ActionResult<QuestMutationResultDto>>(
                    mutation => Ok(mutation),
                    failed => NotFound(failed)));

        [HttpPost("{id:int}/occurrences")]
        public Task<ActionResult<QuestMutationResultDto>> MaterializeOccurrence(int id, QuestOccurrenceCreateDto dto)
            => WithUserAsync(async userId =>
                (await _service.MaterializeOccurrenceAsync(userId, id, dto)).Match<ActionResult<QuestMutationResultDto>>(
                    mutation => Ok(mutation),
                    failed => BadRequest(failed)));

        [HttpDelete("{id:int}")]
        public Task<IActionResult> Delete(int id)
            => WithUserAsync(async userId =>
                (await _service.DeleteAsync(userId, id)).Match<IActionResult>(_ => NoContent(), f => NotFound(f)));

        [HttpPut("reorder")]
        public Task<IActionResult> Reorder(List<QuestReorderItemDto> items)
            => WithUserAsync(async userId =>
                (await _service.ReorderAsync(userId, items)).Match<IActionResult>(_ => NoContent(), f => BadRequest(f)));

        [HttpPost("{questId:int}/subtasks")]
        public Task<ActionResult<QuestMutationResultDto>> AddSubtask(int questId, QuestSubtaskCreateDto dto)
            => WithUserAsync(async userId =>
                (await _service.AddSubtaskAsync(userId, questId, dto)).Match<ActionResult<QuestMutationResultDto>>(
                    mutation => Ok(mutation),
                    failed => NotFound(failed)));

        [HttpPatch("{questId:int}/subtasks/{subtaskId:int}")]
        public Task<ActionResult<QuestMutationResultDto>> UpdateSubtask(int questId, int subtaskId, QuestSubtaskUpdateDto dto)
            => WithUserAsync(async userId =>
                (await _service.UpdateSubtaskAsync(userId, questId, subtaskId, dto)).Match<ActionResult<QuestMutationResultDto>>(
                    mutation => Ok(mutation),
                    failed => NotFound(failed)));

        [HttpDelete("{questId:int}/subtasks/{subtaskId:int}")]
        public Task<IActionResult> DeleteSubtask(int questId, int subtaskId)
            => WithUserAsync(async userId =>
                (await _service.DeleteSubtaskAsync(userId, questId, subtaskId)).Match<IActionResult>(_ => NoContent(), f => NotFound(f)));

        // ===== Folders =================================================
        // Kept under /api/quests/folders rather than a sibling controller
        // so they share the same auth attribute + base policy as the
        // parent quest endpoints.

        [HttpGet("folders")]
        public Task<ActionResult<List<QuestFolderDto>>> GetFolders()
            => WithUserOkAsync(userId => _service.GetFoldersAsync(userId));

        [HttpPost("folders")]
        public Task<ActionResult<QuestFolderDto>> CreateFolder(QuestFolderCreateDto dto)
            => WithUserAsync(async userId =>
                (await _service.CreateFolderAsync(userId, dto)).Match<ActionResult<QuestFolderDto>>(
                    folder => Ok(folder),
                    failed => BadRequest(failed)));

        [HttpPatch("folders/{folderId:int}")]
        public Task<ActionResult<QuestFolderDto>> UpdateFolder(int folderId, QuestFolderUpdateDto dto)
            => WithUserAsync(async userId =>
                (await _service.UpdateFolderAsync(userId, folderId, dto)).Match<ActionResult<QuestFolderDto>>(
                    folder => Ok(folder),
                    failed => NotFound(failed)));

        [HttpDelete("folders/{folderId:int}")]
        public Task<IActionResult> DeleteFolder(int folderId)
            => WithUserAsync(async userId =>
                (await _service.DeleteFolderAsync(userId, folderId)).Match<IActionResult>(_ => NoContent(), f => NotFound(f)));

        [HttpPut("folders/reorder")]
        public Task<IActionResult> ReorderFolders(List<QuestFolderReorderItemDto> items)
            => WithUserAsync(async userId =>
                (await _service.ReorderFoldersAsync(userId, items)).Match<IActionResult>(_ => NoContent(), f => BadRequest(f)));

        private async Task<ActionResult<T>> WithUserOkAsync<T>(Func<string, Task<T>> action)
            => TryGetCurrentUserId(out var userId) ? Ok(await action(userId)) : LoginRequired();

        private async Task<ActionResult<T>> WithUserAsync<T>(Func<string, Task<ActionResult<T>>> action)
            => TryGetCurrentUserId(out var userId) ? await action(userId) : LoginRequired();

        private async Task<IActionResult> WithUserAsync(Func<string, Task<IActionResult>> action)
            => TryGetCurrentUserId(out var userId) ? await action(userId) : LoginRequired();
    }
}
