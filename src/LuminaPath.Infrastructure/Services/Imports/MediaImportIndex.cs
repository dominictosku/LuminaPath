using LuminaPath.Core.Enums;
using LuminaPath.Core.Models.Base;

namespace LuminaPath.Infrastructure.Services.Imports;

// Reject conflicting identifiers before updating a shared catalog entry.
// Registration keeps later rows aware of titles and IDs added during import.
internal sealed class MediaImportIndex<T> where T : Core.Models.Base.Media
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

    private void RegisterExternalIds(T media)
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
        _byName.TryGetValue(name, out var byName);
        T? match = null;
        foreach (var id in externalIds)
        {
            if (!_byExternalId.TryGetValue((id.Key, id.Value), out var candidate)) continue;
            if (match is not null && match != candidate)
                throw new FormatException("External IDs refer to different titles.");
            match = candidate;
        }

        if (match is not null && byName is not null && match != byName)
            throw new FormatException("Name and external ID refer to different titles.");

        var media = match ?? byName;
        if (media is not null)
        {
            foreach (var id in externalIds)
            {
                if (media.ExternalIds.Any(e => e.Provider == id.Key)
                    && !media.ExternalIds.Any(e => e.Provider == id.Key && string.Equals(e.ExternalId, id.Value, StringComparison.OrdinalIgnoreCase)))
                    throw new FormatException($"The title already has a different {id.Key} ID.");
            }
        }
        return media;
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
