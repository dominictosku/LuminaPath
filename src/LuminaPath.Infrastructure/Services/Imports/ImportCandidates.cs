using LuminaPath.Core.Models.Base;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.Imports;

internal static class ImportCandidates
{
    // Project only keys for ordinal matching. Load tracked
    // graphs for matching titles or external IDs, never the entire catalog.
    public static async Task<int[]> ForAsync<T>(
        IQueryable<T> media, IEnumerable<string> titles, IEnumerable<string> externalIds,
        CancellationToken token = default) where T : Core.Models.Base.Media
    {
        var requested = titles.ToHashSet(StringComparer.OrdinalIgnoreCase);
        var external = externalIds.ToHashSet(StringComparer.OrdinalIgnoreCase);
        var ids = new HashSet<int>();
        await foreach (var row in media.Select(m => new { m.Id, m.Name }).AsAsyncEnumerable().WithCancellation(token))
        {
            if (requested.Contains(row.Name)) ids.Add(row.Id);
        }
        if (external.Count > 0)
        {
            var keys = media.SelectMany(m => m.ExternalIds.Select(e => new { m.Id, e.ExternalId }));
            await foreach (var key in keys.AsAsyncEnumerable().WithCancellation(token))
                if (external.Contains(key.ExternalId)) ids.Add(key.Id);
        }
        return ids.ToArray();
    }
}
