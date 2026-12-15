using LuminaPath.Core.Enums;
using LuminaPath.Core.Models.Base;

namespace LuminaPath.Infrastructure.Services.Imports;

// Match in the caller's provider order, then fall back to the title.
// Registration keeps later rows aware of titles and IDs added during import.
internal sealed class MediaImportIndex<T> where T : Media
{
    private readonly Dictionary<(ExternalMediaProvider Provider, string ExternalId), T> _byExternalId = new(ExternalIdKeyComparer.Instance);
    private readonly Dictionary<string, T> _byName = new(StringComparer.OrdinalIgnoreCase);

    public MediaImportIndex(IEnumerable<T> items)
    {
        foreach (var media in items)
        {
            Register(media);
        }
    }

    public void Register(T media)
    {
        if (!string.IsNullOrWhiteSpace(media.Name))
        {
            _byName.TryAdd(media.Name, media);
        }

        RegisterExternalIds(media);
    }

    public void RegisterExternalIds(T media)
    {
        if (media.ExternalIds is null)
        {
            return;
        }

        foreach (var ext in media.ExternalIds)
        {
            if (!string.IsNullOrWhiteSpace(ext.ExternalId))
            {
                _byExternalId.TryAdd((ext.Provider, ext.ExternalId), media);
            }
        }
    }

    public T? Find(string name, IEnumerable<KeyValuePair<ExternalMediaProvider, string>> externalIds)
    {
        foreach (var candidateExternalId in externalIds)
        {
            if (_byExternalId.TryGetValue((candidateExternalId.Key, candidateExternalId.Value), out var byExternalId))
            {
                return byExternalId;
            }
        }

        return !string.IsNullOrWhiteSpace(name) && _byName.TryGetValue(name, out var byName)
            ? byName
            : null;
    }

    private sealed class ExternalIdKeyComparer : IEqualityComparer<(ExternalMediaProvider Provider, string ExternalId)>
    {
        public static readonly ExternalIdKeyComparer Instance = new();

        public bool Equals((ExternalMediaProvider Provider, string ExternalId) x, (ExternalMediaProvider Provider, string ExternalId) y)
            => x.Provider == y.Provider && string.Equals(x.ExternalId, y.ExternalId, StringComparison.OrdinalIgnoreCase);

        public int GetHashCode((ExternalMediaProvider Provider, string ExternalId) obj)
            => HashCode.Combine(obj.Provider, StringComparer.OrdinalIgnoreCase.GetHashCode(obj.ExternalId));
    }
}
