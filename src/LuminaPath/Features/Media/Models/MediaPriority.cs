namespace LuminaPath.Features.Media.Models;

public static class MediaPriority
{
    public static IReadOnlyList<int> Options { get; } = [1, 2, 3, 4, 0];

    public static string Label(int value) => value switch
    {
        1 => "1 · Critical",
        2 => "2 · High",
        3 => "3 · Normal",
        4 => "4 · Low",
        _ => "Unset"
    };
}
