using System.Linq.Expressions;
using LuminaPath.Core.Mapping;
using LuminaPath.Core.Models;
using LuminaPath.Infrastructure.Services.Auditing;
using LuminaPath.Infrastructure.Services.Documents;
using LuminaPath.Infrastructure.Services.Media.Base;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.Media
{
    public class SeriesService : EpisodicMediaService<Series, MySeries>
    {
        public override string[] Includes { get; set; } =
        [
            nameof(Series.MySeries),
            nameof(Series.Image)
        ];

        protected override string UserLibraryNavigationName => nameof(Series.MySeries);

        protected override Expression<Func<Series, bool>> IsTopLevelMedia => series => series.ParentSeriesId == null;

        public SeriesService(
            IDbContextFactory<LuminaPathDbContext> dbContextFactory,
            DocumentService documentService,
            IObjectMapper mapper,
            AuditLogService? auditLog = null)
            : base(dbContextFactory, documentService, mapper, auditLog)
        {
        }

        protected override IQueryable<Series> IncludeUserLibrary(IQueryable<Series> query, string userId)
        {
            return query.Include(series => series.MySeries!.Where(mySeries => mySeries.LuminaUserId == userId));
        }

        protected override Expression<Func<Series, bool>> IsInUserLibrary(string userId)
        {
            return series => series.MySeries != null && series.MySeries.Any(mySeries => mySeries.LuminaUserId == userId);
        }

        protected override Expression<Func<Series, bool>> HasParentMedia(int parentId)
        {
            return series => series.ParentSeriesId == parentId;
        }

        protected override IEnumerable<MySeries>? GetUserEntries(Series entity) => entity.MySeries;

        public Task<List<Series>> GetDropdownSeries(string? searchName = null)
        {
            return GetDropdownMedia(searchName);
        }

        public Task<List<Series>> GetDropdownParentSeries(string? searchName = null, int? excludeId = null)
        {
            return GetDropdownTopLevelMediaAsync(searchName, excludeId);
        }
    }
}
