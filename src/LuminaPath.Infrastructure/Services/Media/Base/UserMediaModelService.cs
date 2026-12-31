using LuminaPath.Core.Entities.Results;
using LuminaPath.Core.Interfaces;
using LuminaPath.Core.Mapping;
using LuminaPath.Core.Models.Base;
using Microsoft.EntityFrameworkCore;
using System.Linq.Expressions;

namespace LuminaPath.Infrastructure.Services.Media.Base;

public abstract class UserMediaModelService<TUserMedia, TMedia> : GenericMyModelService<TUserMedia>
    where TUserMedia : MyMedia, IMyMedia
    where TMedia : Core.Models.Base.Media
{
    protected UserMediaModelService(IDbContextFactory<LuminaPathDbContext> dbContextFactory, IObjectMapper mapper)
        : base(dbContextFactory, mapper)
    {
    }

    protected virtual string MediaDisplayName => typeof(TMedia).Name.ToLowerInvariant();

    protected override string DuplicateMediaMessage => $"This {MediaDisplayName} is already added";

    protected abstract Expression<Func<TUserMedia, bool>> HasMediaId(int mediaId);

    public async Task<Result<int, FailedResult>> UpdatePriorityAsync(int id, int priority, ILuminaUser user)
    {
        if (priority is < 0 or > 4) return new FailedResult("Invalid priority.");

        await using var db = await GetDbContextAsync();
        var entry = await GetEntities(db).SingleOrDefaultAsync(e => e.Id == id && e.LuminaUserId == user.Id);
        if (entry is null) return FailedResult.NotFound("Library entry not found.");

        entry.Priority = priority;
        try
        {
            await db.SaveChangesAsync();
            return entry.Priority;
        }
        catch (DbUpdateConcurrencyException)
        {
            return FailedResult.Conflict("This library entry has changed. Refresh and try again.");
        }
    }

    protected override Task<bool> IsMediaAlreadyAddedAsync(LuminaPathDbContext context, int mediaId, int userMediaId, string userId)
    {
        return GetEntities(context)
            .AsNoTracking()
            .Where(item => item.Id != userMediaId && item.LuminaUserId == userId)
            .AnyAsync(HasMediaId(mediaId));
    }
}
