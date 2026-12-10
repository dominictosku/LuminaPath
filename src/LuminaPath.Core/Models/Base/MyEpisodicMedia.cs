using LuminaPath.Core.Enums;

namespace LuminaPath.Core.Models.Base
{
    public abstract class MyEpisodicMedia : MyMedia
    {
        public MediaStatus Status { get; set; }

        public int? CurrentWatchTimeMinutes { get; set; }

        public int? CurrentEpisode { get; set; }

        public void RecalculateWatchTimeFor(EpisodicMedia? media)
        {
            RecalculateWatchTimeCore(media);
        }

        protected void RecalculateWatchTimeCore(EpisodicMedia? media)
        {
            var currentEpisode = CurrentEpisode ?? 0;

            if (media?.EpisodeCount is > 0)
            {
                currentEpisode = Math.Min(currentEpisode, media.EpisodeCount.Value);
            }

            currentEpisode = Math.Max(0, currentEpisode);
            CurrentEpisode = currentEpisode;

            if (media?.ExpectedWatchTimePerEpisodeMinutes is not int minutesPerEpisode)
            {
                CurrentWatchTimeMinutes = null;
                TimeSpend = null;
                return;
            }

            CurrentWatchTimeMinutes = currentEpisode * minutesPerEpisode;
            TimeSpend = CurrentWatchTimeMinutes / 60d;
        }
    }
}
