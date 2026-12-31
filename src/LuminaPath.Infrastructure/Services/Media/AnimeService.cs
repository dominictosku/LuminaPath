using System.Linq.Expressions;
using LuminaPath.Core.Mapping;
using LuminaPath.Core.Models;
using LuminaPath.Infrastructure.Services.Auditing;
using LuminaPath.Infrastructure.Services.Documents;
using LuminaPath.Infrastructure.Services.Media.Base;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.Media
{
    public class AnimeService : EpisodicMediaService<Anime, MyAnime>
    {
        public override string[] Includes { get; set; } =
        [
            nameof(Anime.MyAnimes),
            nameof(Anime.Image)
        ];

        protected override string UserLibraryNavigationName => nameof(Anime.MyAnimes);

        protected override Expression<Func<Anime, bool>> IsTopLevelMedia => anime => anime.ParentAnimeId == null;

        public AnimeService(
            IDbContextFactory<LuminaPathDbContext> dbContextFactory,
            DocumentService documentService,
            IObjectMapper mapper,
            AuditLogService? auditLog = null)
            : base(dbContextFactory, documentService, mapper, auditLog)
        {
        }

        protected override IQueryable<Anime> IncludeUserLibrary(IQueryable<Anime> query, string userId)
        {
            return query.Include(anime => anime.MyAnimes!.Where(myAnime => myAnime.LuminaUserId == userId));
        }

        protected override Expression<Func<Anime, bool>> IsInUserLibrary(string userId)
        {
            return anime => anime.MyAnimes != null && anime.MyAnimes.Any(myAnime => myAnime.LuminaUserId == userId);
        }

        protected override Expression<Func<Anime, bool>> HasParentMedia(int parentId)
        {
            return anime => anime.ParentAnimeId == parentId;
        }

        protected override IEnumerable<MyAnime>? GetUserEntries(Anime entity) => entity.MyAnimes;

        public Task<List<Anime>> GetDropdownAnimes(string? searchName = null)
        {
            return GetDropdownMedia(searchName);
        }

        public Task<List<Anime>> GetDropdownParentAnimes(string? searchName = null, int? excludeId = null)
        {
            return GetDropdownTopLevelMediaAsync(searchName, excludeId);
        }
    }
}
