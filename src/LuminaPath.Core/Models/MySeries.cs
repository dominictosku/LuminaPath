using LuminaPath.Core.Interfaces;
using LuminaPath.Core.Models.Base;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace LuminaPath.Core.Models
{
    public class MySeries : MyEpisodicMedia, IMyMedia
    {
        [NotMapped]
        public int MediaId => SeriesId;

        [Required(ErrorMessage = "No {0} was choosen")]
        [Display(Name = "Series Id")]
        public int SeriesId { get; set; }

        public Series? Series { get; set; }

        public void RecalculateWatchTime(Series? series = null)
        {
            RecalculateWatchTimeCore(series ?? Series);
        }
    }
}
