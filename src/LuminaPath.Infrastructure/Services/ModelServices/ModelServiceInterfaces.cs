using LuminaPath.Core.Dtos;
using LuminaPath.Core.Dtos.Statistics;
using LuminaPath.Core.Entities.Results;

namespace LuminaPath.Infrastructure.Services.ModelServices;

public interface IGamingSessionService
{
    Task<List<GamingSessionDto>> GetForUserAsync(string userId, int? myGameId = null, DateTime? from = null, DateTime? to = null);
    Task<Result<GamingSessionDto, FailedResult>> CreateAsync(string userId, GamingSessionDto dto);
    Task<Result<GamingSessionDto, FailedResult>> UpdateAsync(string userId, int id, GamingSessionDto dto);
    Task<Result<int, FailedResult>> DeleteAsync(string userId, int id);
    Task<GameForecastDto?> GetForecastAsync(string userId, int myGameId);
}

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

public interface IDirectMessageService
{
    Task<Result<List<DirectMessageDto>, FailedResult>> GetConversationAsync(string userId, string otherUserId, int take = 100, DateTime? before = null);
    Task<Result<DirectMessageDto, FailedResult>> SendAsync(string senderId, string recipientId, string body);
    Task<int> MarkConversationReadAsync(string userId, string otherUserId);
}

public interface IGlobalSearchService
{
    Task<IReadOnlyList<GlobalSearchResultDto>> SearchAsync(string userId, string? query, int limit = 12, CancellationToken cancellationToken = default);
}

public interface IUserDataExportService
{
    Task<UserDataExportFile> ExportAsync(string userId, CancellationToken cancellationToken = default);
}

public interface IStatisticsService
{
    Task<PsnTrophyTotalsDto> GetPsnTrophyTotalsAsync(string userId, CancellationToken cancellationToken = default);
}
