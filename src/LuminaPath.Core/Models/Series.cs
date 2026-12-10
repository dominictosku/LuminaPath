using LuminaPath.Core.Models.Base;

namespace LuminaPath.Core.Models
{
    public class Series : EpisodicMedia
    {
        public int? ParentSeriesId { get; set; }
        public Series? ParentSeries { get; set; }
        public List<Series>? Seasons { get; set; }

        public List<MySeries>? MySeries { get; set; }
    }
}
