using LuminaPath.Core.Dtos;
using LuminaPath.Core.Entities.Results;

namespace LuminaPath.Infrastructure.Services.ModelServices;

public interface IQuestService
{
    Task<QuestBoardDto> GetBoardAsync(string userId);
    Task<List<QuestDto>> GetQuestsForMyGameAsync(string userId, int myGameId);
    Task<Result<QuestMutationResultDto, FailedResult>> CreateAsync(string userId, QuestCreateDto dto);
    Task<Result<QuestMutationResultDto, FailedResult>> MaterializeOccurrenceAsync(string userId, int id, QuestOccurrenceCreateDto dto);
    Task<Result<QuestMutationResultDto, FailedResult>> UpdateAsync(string userId, int id, QuestUpdateDto dto);
    Task<Result<int, FailedResult>> DeleteAsync(string userId, int id);
    Task<Result<int, FailedResult>> ReorderAsync(string userId, List<QuestReorderItemDto> items);
    Task<QuestBoardDto> SaveSkillsAsync(string userId, QuestBoardDto board);
}

public interface IQuestFolderService
{
    Task<List<QuestFolderDto>> GetFoldersAsync(string userId);
    Task<Result<QuestFolderDto, FailedResult>> CreateFolderAsync(string userId, QuestFolderCreateDto dto);
    Task<Result<QuestFolderDto, FailedResult>> UpdateFolderAsync(string userId, int folderId, QuestFolderUpdateDto dto);
    Task<Result<int, FailedResult>> ReorderFoldersAsync(string userId, List<QuestFolderReorderItemDto> items);
    Task<Result<int, FailedResult>> DeleteFolderAsync(string userId, int folderId);
}

public interface IQuestSubtaskService
{
    Task<Result<QuestMutationResultDto, FailedResult>> AddSubtaskAsync(string userId, int questId, QuestSubtaskCreateDto dto);
    Task<Result<QuestMutationResultDto, FailedResult>> UpdateSubtaskAsync(string userId, int questId, int subtaskId, QuestSubtaskUpdateDto dto);
    Task<Result<int, FailedResult>> DeleteSubtaskAsync(string userId, int questId, int subtaskId);
}
