using LuminaPath.Core.Dtos;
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
