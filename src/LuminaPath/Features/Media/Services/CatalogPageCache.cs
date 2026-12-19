using LuminaPath.Features.Media.Models;

namespace LuminaPath.Features.Media.Services;

public interface ICatalogReader
{
    Task<MediaResults> ReadAsync(string? owner, MediaBrowseFilter filter, int page,
        CancellationToken token = default, IReadOnlyDictionary<string, int>? counts = null, int? total = null);
}

// One instance per interactive browser, accessed on the Blazor dispatcher. Never
// share a user's library entries or pending reads between components.
public sealed class CatalogPageCache(ICatalogReader reader, string? owner, ILogger logger, TimeProvider clock) : IDisposable
{
    private const int Capacity = 5;
    private readonly Dictionary<int, Task<MediaResults>> _pages = [];
    private readonly LinkedList<int> _recent = [];
    private CancellationTokenSource _lifetime = new();
    private DateTimeOffset _expires = clock.GetUtcNow().AddMinutes(1);
    private MediaBrowseFilter? _filter;
    private IReadOnlyDictionary<string, int>? _counts;
    private int? _total;

    public void ChangeFilter(MediaBrowseFilter filter)
    {
        if (filter == _filter) return;
        if (_filter is not null) ClearPages();
        _filter = filter;
    }

    public async Task<MediaResults> ReadAsync(MediaBrowseFilter filter, int page)
    {
        ChangeFilter(filter);
        if (clock.GetUtcNow() >= _expires) Invalidate();

        var token = _lifetime.Token;
        var result = await GetPageAsync(filter, page);
        token.ThrowIfCancellationRequested();
        _counts = result.Counts;
        _total = result.Pagination.Total;
        return result;
    }

    // Called after interactive rendering only. A click during prefetch awaits
    // the same task, and an unsuccessful read is evicted so it can be retried.
    public async Task PrefetchAsync(MediaPage current)
    {
        if (_filter is not { } filter || _lifetime.IsCancellationRequested) return;
        var token = _lifetime.Token;
        foreach (var page in new[] { current.Number + 1, current.Number - 1 })
        {
            if (token.IsCancellationRequested || clock.GetUtcNow() >= _expires) return;
            if (page < 1 || page > current.Count || _pages.ContainsKey(page)) continue;
            try
            {
                await GetPageAsync(filter, page);
            }
            catch (OperationCanceledException) when (token.IsCancellationRequested) { return; }
            catch (Exception ex)
            {
                logger.LogDebug(ex, "Could not prefetch catalog page {Page}", page);
            }
        }
    }

    private async Task<MediaResults> GetPageAsync(MediaBrowseFilter filter, int page)
    {
        if (!_pages.TryGetValue(page, out var read))
        {
            if (_pages.Count == Capacity)
            {
                _pages.Remove(_recent.First!.Value);
                _recent.RemoveFirst();
            }
            read = reader.ReadAsync(owner, filter, page, _lifetime.Token, _counts, _total);
            _pages.Add(page, read);
        }
        _recent.Remove(page);
        _recent.AddLast(page);
        try
        {
            return await read;
        }
        catch
        {
            if (_pages.GetValueOrDefault(page) == read)
            {
                _pages.Remove(page);
                _recent.Remove(page);
            }
            throw;
        }
    }

    public void Invalidate()
    {
        ClearPages();
        _counts = null;
        _expires = clock.GetUtcNow().AddMinutes(1);
    }

    private void ClearPages()
    {
        var previous = _lifetime;
        _lifetime = new();
        _pages.Clear();
        _recent.Clear();
        _total = null;
        previous.Cancel();
        previous.Dispose();
    }

    public void Dispose()
    {
        _lifetime.Cancel();
        _lifetime.Dispose();
    }
}
