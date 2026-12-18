namespace LuminaPath.Features.Media.Models;

public sealed record MediaPage
{
    public const int Size = 48;

    public int Total { get; }
    public int Count { get; }
    public int Number { get; }
    public int Offset => (Number - 1) * Size;
    public int Length => Math.Min(Size, Total - Offset);

    public MediaPage(int requested, int total)
    {
        Total = total;
        Count = total == 0 ? 1 : 1 + (total - 1) / Size;
        Number = Math.Clamp(requested, 1, Count);
    }

    // Always show both ends. Null marks a gap in the numbered buttons.
    public IEnumerable<int?> Buttons()
    {
        if (Count <= 7)
        {
            for (var i = 1; i <= Count; i++) yield return i;
            yield break;
        }

        yield return 1;
        var first = Number <= 4 ? 2 : Math.Min(Number - 1, Count - 4);
        var last = Number >= Count - 3 ? Count - 1 : Math.Max(Number + 1, 5);
        if (first > 2) yield return null;
        for (var i = first; i <= last; i++) yield return i;
        if (last < Count - 1) yield return null;
        yield return Count;
    }
}
