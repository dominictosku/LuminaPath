using LuminaPath.Core.Dtos;
using LuminaPath.Core.Entities.Results;

namespace LuminaPath.Infrastructure.Services.ModelServices;

public interface IDirectMessageService
{
    Task<Result<List<DirectMessageDto>, FailedResult>> GetConversationAsync(string userId, string otherUserId, int take = 100, DateTime? before = null);
    Task<Result<DirectMessageDto, FailedResult>> SendAsync(string senderId, string recipientId, string body);
    Task<int> MarkConversationReadAsync(string userId, string otherUserId);
}
