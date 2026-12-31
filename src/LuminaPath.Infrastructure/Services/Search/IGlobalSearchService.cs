using LuminaPath.Core.Dtos;

namespace LuminaPath.Infrastructure.Services.Search;

public interface IGlobalSearchService
{
    Task<IReadOnlyList<GlobalSearchResultDto>> SearchAsync(string userId, string? query, int limit = 12, CancellationToken cancellationToken = default);
}
