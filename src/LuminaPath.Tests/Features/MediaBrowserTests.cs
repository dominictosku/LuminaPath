using LuminaPath.Core.Enums;
using LuminaPath.Features.Media.Models;
using LuminaPath.Features.Media.Services;
using Microsoft.Extensions.Logging.Abstractions;

namespace LuminaPath.Tests.Features;

public sealed class MediaBrowserTests
{
    private readonly RecordingReader _reader = new();
    private readonly Clock _clock = new();
    private readonly MediaBrowseFilter _filter = new();

    private CatalogPageCache Cache(string owner = "owner") => new(_reader, owner, NullLogger.Instance, _clock);

    [Fact]
    public async Task AdjacentPagesReuseCountsAndAnInFlightRead()
    {
        using var cache = Cache();
        var first = await cache.ReadAsync(_filter, 1);
        var pending = _reader.PauseNextRead();
        var prefetch = cache.PrefetchAsync(first.Pagination);
        var next = cache.ReadAsync(_filter, 2);
        Assert.False(next.IsCompleted);
        Assert.Equal([1, 2], _reader.Calls.Select(c => c.Page));
        Assert.Same(first.Counts, _reader.Calls[1].Counts);
        Assert.Equal(first.Pagination.Total, _reader.Calls[1].Total);
        pending.SetResult();
        await prefetch;
        Assert.Equal(2, (await next).Pagination.Number);
        Assert.Same(first, await cache.ReadAsync(_filter, 1));

        var jump = await cache.ReadAsync(_filter, 8);
        await cache.PrefetchAsync(jump.Pagination);
        await cache.ReadAsync(_filter, 7);
        await cache.ReadAsync(_filter, 9);
        Assert.Equal([1, 2, 8, 9, 7], _reader.Calls.Select(c => c.Page));
    }

    [Fact]
    public async Task CacheEvictsLeastRecentlyUsedAndExpiresCounts()
    {
        using var cache = Cache();
        for (var i = 1; i <= 5; i++) await cache.ReadAsync(_filter, i);
        await cache.ReadAsync(_filter, 1);
        await cache.ReadAsync(_filter, 6);
        await cache.ReadAsync(_filter, 1);
        await cache.ReadAsync(_filter, 2);
        Assert.Equal([1, 2, 3, 4, 5, 6, 2], _reader.Calls.Select(c => c.Page));

        _clock.Advance();
        await cache.ReadAsync(_filter, 2);
        Assert.Equal(8, _reader.Calls.Count);
        Assert.Null(_reader.Calls[^1].Counts);
        Assert.Null(_reader.Calls[^1].Total);
    }

    [Fact]
    public async Task FiltersCancelOldReadsAndMutationsInvalidatePagesAndCounts()
    {
        using var cache = Cache();
        var first = await cache.ReadAsync(_filter, 1);
        var pending = _reader.PauseNextRead();
        var stale = cache.ReadAsync(_filter, 2);
        var games = _filter with { Kind = "game" };
        var updated = await cache.ReadAsync(games, 1);
        Assert.True(_reader.Calls[1].Token.IsCancellationRequested);
        Assert.Same(first.Counts, _reader.Calls[^1].Counts);
        Assert.Null(_reader.Calls[^1].Total);
        pending.SetResult();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => stale);
        Assert.Same(updated, await cache.ReadAsync(games, 1));

        cache.Invalidate();
        Assert.NotSame(updated, await cache.ReadAsync(games, 1));
        Assert.Null(_reader.Calls[^1].Counts);
        Assert.Null(_reader.Calls[^1].Total);
        using var other = Cache("other");
        await other.ReadAsync(games, 1);
        Assert.Equal("other", _reader.Calls[^1].Owner);
        Assert.Null(_reader.Calls[^1].Counts);
    }

    [Fact]
    public async Task FailedPrefetchCanBeRetriedAndDisposalCancelsPendingWork()
    {
        var cache = Cache();
        var first = await cache.ReadAsync(_filter, 1);
        var failed = _reader.PauseNextRead();
        var prefetch = cache.PrefetchAsync(first.Pagination);
        failed.SetException(new InvalidOperationException("Read failed"));
        await prefetch;
        var next = await cache.ReadAsync(_filter, 2);
        Assert.Equal([1, 2, 2], _reader.Calls.Select(c => c.Page));
        var pending = _reader.PauseNextRead();
        var work = cache.PrefetchAsync(next.Pagination);
        cache.Dispose();
        Assert.True(_reader.Calls[^1].Token.IsCancellationRequested);
        pending.SetCanceled();
        await work;
    }

    [Fact]
    public void PlayingAndMainGameAreSeparateLibraryFilters()
    {
        var library = new LibraryReader([
            new() { MediaId = 1, UserMediaId = 1, GameStatus = GameStatus.Playing },
            new() { MediaId = 2, UserMediaId = 2, GameStatus = GameStatus.MainGame }
        ]);

        Assert.Equal(1, Assert.Single(library.Read(_filter with { Status = "playing" }, 1).Items).MediaId);
        Assert.Equal(2, Assert.Single(library.Read(_filter with { Status = "main-game" }, 1).Items).MediaId);
        Assert.Equal(2, library.Read(_filter, 1).Pagination.Total);
    }

    [Fact]
    public void LibraryFiltersAndSummarizesAllMatchesBeforeSlicing()
    {
        var items = Enumerable.Range(1, 101).Select(i => new UnifiedMediaItem
        {
            MediaId = i, UserMediaId = i, Title = $"Title {i}", Genres = ["Action RPG"], Platform = "PC",
            ReleaseDate = new DateTime(2024, 1, 1), GameStatus = GameStatus.Playing,
            ManualHours = 1, TrackedHours = 2, Priority = i % 2 + 1
        }).ToList();
        var library = new LibraryReader(items);
        var filter = _filter with
        {
            Search = "title", Genre = "rpg", Source = "pc", FromYear = 2024, ToYear = 2024,
            Status = "playing", Priorities = [2]
        };
        var last = library.Read(filter, 2);
        Assert.Equal(101, last.Counts["all"]);
        Assert.Equal(51, last.Pagination.Total);
        Assert.Equal([5, 3, 1], last.Items.Select(i => i.MediaId));
        Assert.Equal(51, library.Active);
        Assert.Equal(51, library.ManualHours);
        Assert.Equal(102, library.TrackedHours);
        Assert.Equal(48, library.Read(filter, 1).Items.Count);
        Assert.Empty(library.Read(filter with { Kind = "movie" }, 1).Items);
        Assert.Equal(0, library.Active);
    }

    private sealed class Clock : TimeProvider
    {
        private DateTimeOffset _now = DateTimeOffset.UnixEpoch;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance() => _now = _now.AddMinutes(1);
    }

    private sealed class RecordingReader : ICatalogReader
    {
        public List<(string? Owner, int Page, CancellationToken Token, IReadOnlyDictionary<string, int>? Counts, int? Total)> Calls { get; } = [];
        private TaskCompletionSource? _pending;
        public TaskCompletionSource PauseNextRead() => _pending = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public async Task<MediaResults> ReadAsync(string? owner, MediaBrowseFilter filter, int page,
            CancellationToken token, IReadOnlyDictionary<string, int>? counts, int? total)
        {
            Calls.Add((owner, page, token, counts, total));
            if (_pending is { } pending)
            {
                _pending = null;
                await pending.Task;
            }
            return new MediaResults([], new MediaPage(page, 480), new Dictionary<string, int> { ["all"] = 480 });
        }
    }
}
