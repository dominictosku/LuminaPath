using LuminaPath.Core.Dtos;
using LuminaPath.Core.Entities.Results;

namespace LuminaPath.Infrastructure.Services.ModelServices;

public partial class QuestService
{
    private QuestFolderService Folders => new(_dbContextFactory, _timeProvider);

    public Task<List<QuestFolderDto>> GetFoldersAsync(string userId)
        => Folders.GetFoldersAsync(userId);

    public Task<Result<QuestFolderDto, FailedResult>> CreateFolderAsync(string userId, QuestFolderCreateDto dto)
        => Folders.CreateFolderAsync(userId, dto);

    public Task<Result<QuestFolderDto, FailedResult>> UpdateFolderAsync(string userId, int folderId, QuestFolderUpdateDto dto)
        => Folders.UpdateFolderAsync(userId, folderId, dto);

    public Task<Result<int, FailedResult>> ReorderFoldersAsync(string userId, List<QuestFolderReorderItemDto> items)
        => Folders.ReorderFoldersAsync(userId, items);

    public Task<Result<int, FailedResult>> DeleteFolderAsync(string userId, int folderId)
        => Folders.DeleteFolderAsync(userId, folderId);

    private static Task<List<QuestFolderDto>> LoadFolderDtos(LuminaPathDbContext dbContext, string userId)
        => QuestFolderService.LoadFolderDtosAsync(dbContext, userId);
}
