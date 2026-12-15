using LuminaPath.Core.Dtos.Statistics;

namespace LuminaPath.Infrastructure.Services.ModelServices;

public interface IStatisticsService
{
    Task<PsnTrophyTotalsDto> GetPsnTrophyTotalsAsync(string userId, CancellationToken cancellationToken = default);
}
