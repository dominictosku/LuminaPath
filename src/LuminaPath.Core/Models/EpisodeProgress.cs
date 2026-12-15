using LuminaPath.Core.Enums;

namespace LuminaPath.Core.Models;

public static class EpisodeProgress
{
    public static (int NextEpisode, MediaStatus NextStatus) Advance(
        int? currentEpisode,
        MediaStatus currentStatus,
        int? totalEpisodes,
        double amount)
    {
        var addEp = Math.Max(1, (int)Math.Round(amount));
        var nextEpisode = (currentEpisode ?? 0) + addEp;
        var nextStatus = currentStatus;

        if (totalEpisodes is > 0 && nextEpisode >= totalEpisodes.Value)
        {
            nextEpisode = totalEpisodes.Value;
            nextStatus = MediaStatus.Completed;
        }
        else if (nextStatus == MediaStatus.Planned)
        {
            nextStatus = MediaStatus.Watching;
        }

        return (nextEpisode, nextStatus);
    }
}
