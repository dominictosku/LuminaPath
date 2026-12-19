using LuminaPath.Features.Media.Models;
using LuminaPath.Infrastructure.Services.ModelServices;

namespace LuminaPath.Features.Media.Services;

// Scoped to a single browser component. Paging only slices the last filtered list.
public sealed class LibraryReader(List<UnifiedMediaItem> items)
{
    private readonly Dictionary<string, int> _counts = new()
    {
        ["all"] = items.Count,
        ["game"] = items.Count(i => i.Kind == "game"),
        ["movie"] = items.Count(i => i.Kind == "movie"),
        ["series"] = items.Count(i => i.Kind == "series"),
        ["anime"] = items.Count(i => i.Kind == "anime")
    };

    private MediaBrowseFilter? _filter;
    private List<UnifiedMediaItem> _matches = [];
    public int Active { get; private set; }
    public int Completed { get; private set; }
    public double ManualHours { get; private set; }
    public double TrackedHours { get; private set; }

    public static async Task<LibraryReader> LoadAsync(string? owner, MyGameService games, MyMovieService movies,
        MySeriesService series, MyAnimeService anime, CancellationToken token)
    {
        if (string.IsNullOrWhiteSpace(owner)) return new LibraryReader([]);
        var gameTask = games.GetMyMedia(owner, cancellationToken: token);
        var movieTask = movies.GetMyMedia(owner, cancellationToken: token);
        var seriesTask = series.GetMyMedia(owner, cancellationToken: token);
        var animeTask = anime.GetMyMedia(owner, cancellationToken: token);
        await Task.WhenAll(gameTask, movieTask, seriesTask, animeTask);
        token.ThrowIfCancellationRequested();
        return new LibraryReader([
            .. (await gameTask).Select(UnifiedMediaItem.FromMyGame),
            .. (await movieTask).Select(UnifiedMediaItem.FromMyMovie),
            .. (await seriesTask).Select(UnifiedMediaItem.FromMySeries),
            .. (await animeTask).Select(UnifiedMediaItem.FromMyAnime)
        ]);
    }

    public UnifiedMediaItem? Find(int mediaId) => items.Find(i => i.MediaId == mediaId);

    public MediaResults Read(MediaBrowseFilter filter, int page)
    {
        if (_filter != filter)
        {
            var query = items.Where(i =>
                (filter.Kind == "all" || i.Kind == filter.Kind)
                && (filter.Priorities.Length == 0 || filter.Priorities.Contains(i.Priority))
                && (filter.Status == "all" || i.NormalizedStatus == filter.Status)
                && (!filter.FromYear.HasValue || i.Year >= filter.FromYear)
                && (!filter.ToYear.HasValue || i.Year <= filter.ToYear));
            if (filter.HasText) query = filter.MatchText(query, includeDescription: false);
            var sorted = filter.Sort switch
            {
                "title" => query.OrderBy(i => i.Title),
                "priority-asc" => query.OrderBy(i => i.Priority == 0).ThenBy(i => i.Priority).ThenBy(i => i.Title),
                "priority-desc" => query.OrderBy(i => i.Priority == 0).ThenByDescending(i => i.Priority).ThenBy(i => i.Title),
                "rating" => query.OrderByDescending(i => i.Rating ?? 0).ThenBy(i => i.Title),
                "hours" => query.OrderByDescending(i => i.TotalHours).ThenBy(i => i.Title),
                "release" => query.OrderByDescending(i => i.ReleaseDate).ThenBy(i => i.Title),
                _ => query.OrderByDescending(i => i.UserMediaId ?? 0)
            };
            _matches = sorted.ThenBy(i => i.MediaId).ToList();
            Active = _matches.Count(i => i.IsActiveJourney);
            Completed = _matches.Count(i => i.IsCompleted);
            ManualHours = Math.Round(_matches.Sum(i => i.ManualHours), 1);
            TrackedHours = Math.Round(_matches.Sum(i => i.TrackedHours), 1);
            _filter = filter;
        }

        var pagination = new MediaPage(page, _matches.Count);
        return new MediaResults(_matches.GetRange(pagination.Offset, pagination.Length), pagination, _counts);
    }
}
