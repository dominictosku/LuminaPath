using LuminaPath.Core.Enums;
using System.ComponentModel.DataAnnotations;

namespace LuminaPath.Core.Dtos
{
    public class MyAnimeDto : UserMediaDto
    {
        [Range(1, 10)]
        public byte? Rating { get; set; }

        public DateTime? StartDate { get; set; }

        public DateTime? EndDate { get; set; }

        public MediaStatus Status { get; set; }

        public double? TimeSpend { get; set; }

        public int AnimeId { get; set; }

        public AnimesNoIncludeDto? Anime { get; set; }

        public int? CurrentWatchTimeMinutes { get; set; }

        public int? CurrentEpisode { get; set; }
    }
}
