using LuminaPath.Core.Models.Base;

namespace LuminaPath.Core.Models
{
    public class Anime : EpisodicMedia
    {
        public int? ParentAnimeId { get; set; }
        public Anime? ParentAnime { get; set; }
        public List<Anime>? Seasons { get; set; }

        public List<MyAnime>? MyAnimes { get; set; }
    }
}
