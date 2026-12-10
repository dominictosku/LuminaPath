using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace LuminaPath.Core.Models.Base
{
    public abstract class EpisodicMedia : Media
    {
        [Display(Name = "Expected watch time per episode")]
        public int? ExpectedWatchTimePerEpisodeMinutes { get; set; }

        public int? EpisodeCount { get; set; }

        [NotMapped]
        public int? ExpectedWatchTimeMinutes =>
            EpisodeCount is null || ExpectedWatchTimePerEpisodeMinutes is null
                ? null
                : EpisodeCount.Value * ExpectedWatchTimePerEpisodeMinutes.Value;
    }
}
