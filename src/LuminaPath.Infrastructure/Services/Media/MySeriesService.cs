using System.Linq.Expressions;
using LuminaPath.Core.Interfaces;
using LuminaPath.Core.Mapping;
using LuminaPath.Core.Models;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.Media.Base;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.Media
{
    public class MySeriesService : UserMediaModelService<MySeries, Series>
    {
        public override string[] Includes { get; set; } =
        [
            nameof(MySeries.Series),
            $"{nameof(MySeries.Series)}.{nameof(Series.Image)}"
        ];

        protected override Func<IQueryable<MySeries>, IOrderedQueryable<MySeries>> DefaultOrderBy
            => mySeries => mySeries.OrderByDescending(item => item.Series!.ReleaseDate);

        public MySeriesService(IDbContextFactory<LuminaPathDbContext> dbContextFactory, IObjectMapper mapper)
            : base(dbContextFactory, mapper)
        {
        }

        protected override Expression<Func<MySeries, bool>> HasMediaId(int mediaId)
        {
            return mySeries => mySeries.SeriesId == mediaId;
        }

        protected override async Task PrepareForSaveAsync(LuminaPathDbContext dbContext, MySeries viewModel, ILuminaUser user)
        {
            var series = viewModel.Series ?? await dbContext.Series
                .AsNoTracking()
                .FirstOrDefaultAsync(x => x.Id == viewModel.SeriesId);

            viewModel.RecalculateWatchTime(series);
            viewModel.Series = null;
        }
    }
}
