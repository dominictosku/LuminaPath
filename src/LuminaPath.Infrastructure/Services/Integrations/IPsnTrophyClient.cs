using static LuminaPath.Core.Entities.PSN.PSNTrophy;

namespace LuminaPath.Infrastructure.Services.Integrations;

public interface IPsnTrophyClient
{
    Task<TrophyData> GetUserTrophyTitles(string accountId, string bearerToken, CancellationToken token = default);

    Task<TitleTrophyData> GetTitleTrophies(string npCommunicationId, string bearerToken, string? npServiceName = null, CancellationToken token = default);

    Task<UserTrophyData> GetUserTrophiesEarnedForTitle(string accountId, string npCommunicationId, string bearerToken, string? npServiceName = null, CancellationToken token = default);
}
