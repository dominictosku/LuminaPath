namespace LuminaPath.Features.Media.Models;

public sealed record MediaBrowseFilter
{
    public static IReadOnlyDictionary<string, int> TabCounts(Dictionary<string, int> counts)
    {
        foreach (var kind in new[] { "game", "dlc", "movie", "series", "anime" }) counts.TryAdd(kind, 0);
        counts["all"] = counts["game"] + counts["movie"] + counts["series"] + counts["anime"];
        return counts;
    }

    public string Kind { get; init; } = "all";
    public string Search { get; init; } = "";
    public string Sort { get; init; } = "recent";
    public string Genre { get; init; } = "";
    public string Source { get; init; } = "";
    public int? FromYear { get; init; }
    public int? ToYear { get; init; }
    public string Ownership { get; init; } = "all";
    public string Status { get; init; } = "all";
    public int[] Priorities { get; init; } = [];

    public bool HasText => !string.IsNullOrWhiteSpace(Search)
        || !string.IsNullOrWhiteSpace(Genre) || !string.IsNullOrWhiteSpace(Source);

    public IEnumerable<UnifiedMediaItem> MatchText(IEnumerable<UnifiedMediaItem> items, bool includeDescription)
    {
        var search = Search.Trim();
        var genre = Genre.Trim();
        var source = Source.Trim();
        return items.Where(item =>
            (search.Length == 0 || Contains(item.Title, search) || Contains(item.ParentTitle, search)
                || (includeDescription && Contains(item.Description, search))
                || MatchesSource(item, search) || item.Genres.Any(g => Contains(g, search)))
            && (genre.Length == 0 || item.Genres.Any(g => Contains(g, genre)))
            && (source.Length == 0 || MatchesSource(item, source)));

        static bool Contains(string? text, string value) => text?.Contains(value, StringComparison.OrdinalIgnoreCase) == true;
        static bool MatchesSource(UnifiedMediaItem item, string value) =>
            Contains(item.Platform, value) || Contains(item.Source, value);
    }
}

public sealed record MediaResults(List<UnifiedMediaItem> Items, MediaPage Pagination,
    IReadOnlyDictionary<string, int> Counts);
