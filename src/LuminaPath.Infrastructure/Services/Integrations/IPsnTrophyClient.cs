using static LuminaPath.Core.Entities.PSN.PSNTrophy;

namespace LuminaPath.Infrastructure.Services.ThirdParty;

public interface IPsnTrophyClient
{
    Task<TrophyData> GetUserTrophyTitles(string accountId, string bearerToken);

    Task<TitleTrophyData> GetTitleTrophies(string npCommunicationId, string bearerToken, string? npServiceName = null);

    Task<UserTrophyData> GetUserTrophiesEarnedForTitle(string accountId, string npCommunicationId, string bearerToken, string? npServiceName = null);
}
