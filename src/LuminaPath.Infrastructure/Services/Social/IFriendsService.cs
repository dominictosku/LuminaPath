using LuminaPath.Core.Dtos;
using LuminaPath.Core.Entities.Results;

namespace LuminaPath.Infrastructure.Services.ModelServices;

public interface IFriendsService
{
    Task<List<FriendshipDto>> GetForUserAsync(string userId);
    Task<List<FriendUserDto>> SearchUsersAsync(string currentUserId, string query);
    Task<Result<FriendshipDto, FailedResult>> SendRequestAsync(string requesterId, string addresseeId);
    Task<Result<FriendshipDto, FailedResult>> RespondAsync(string userId, int friendshipId, bool accept);
    Task<Result<int, FailedResult>> RemoveAsync(string userId, int friendshipId);
    Task<Result<FriendProfileDto, FailedResult>> GetFriendProfileAsync(string viewerId, string friendUserId, int recentLimit = 6);
    Task<bool> AreFriendsAsync(string userA, string userB);
}
