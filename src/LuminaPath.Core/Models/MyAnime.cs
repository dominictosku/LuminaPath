using LuminaPath.Core.Interfaces;
using LuminaPath.Core.Models.Base;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace LuminaPath.Core.Models
{
    public class MyAnime : MyEpisodicMedia, IMyMedia
    {
        [NotMapped]
        public int MediaId => AnimeId;

        [Required(ErrorMessage = "No {0} was choosen")]
        [Display(Name = "Anime Id")]
        public int AnimeId { get; set; }

        public Anime? Anime { get; set; }

        public void RecalculateWatchTime(Anime? anime = null)
        {
            RecalculateWatchTimeCore(anime ?? Anime);
        }
    }
}
