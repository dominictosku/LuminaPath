using System.Linq.Expressions;
using LuminaPath.Core.Entities;
using LuminaPath.Core.Entities.Results;
using LuminaPath.Core.Extensions;
using LuminaPath.Core.Interfaces;
using LuminaPath.Core.Mapping;
using LuminaPath.Core.Models.Base;
using LuminaPath.Infrastructure.Services.Auditing;
using LuminaPath.Infrastructure.Services.Documents;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.Media.Base;

public abstract class EpisodicMediaService<TMedia, TUserMedia> : MediaModelService<TMedia, TUserMedia>
    where TMedia : EpisodicMedia
    where TUserMedia : MyEpisodicMedia, IMyMedia
{
    protected EpisodicMediaService(
        IDbContextFactory<LuminaPathDbContext> dbContextFactory,
        DocumentService documentService,
        IObjectMapper mapper,
        AuditLogService? auditLog = null)
        : base(dbContextFactory, documentService, mapper, auditLog)
    {
    }

    protected abstract Expression<Func<TMedia, bool>> IsTopLevelMedia { get; }

    protected abstract Expression<Func<TMedia, bool>> HasParentMedia(int parentId);

    protected abstract IEnumerable<TUserMedia>? GetUserEntries(TMedia entity);

    protected override Expression<Func<TMedia, bool>> BuildFilterExpression(MediaFilter mediaFilter, string? userId = null)
    {
        var filter = base.BuildFilterExpression(mediaFilter, userId);

        if (!mediaFilter.IncludeChildren)
        {
            filter = filter.And(IsTopLevelMedia);
        }

        return filter;
    }

    public override Task<Result<TMedia, FailedResult>> PostAsync(TMedia entity)
    {
        RecalculateUserEntries(entity);
        return base.PostAsync(entity);
    }

    protected override async Task ApplyTrackedUpdatesAsync(LuminaPathDbContext dbContext, TMedia existing, TMedia incoming)
    {
        await base.ApplyTrackedUpdatesAsync(dbContext, existing, incoming);

        // Recalculate all persisted user entries for this episodic title inside
        // the same unit of work so episode/duration edits stay consistent across
        // both Blazor and REST API updates.
        var entry = dbContext.Entry(existing);
        var durationChanged = entry.Property(nameof(EpisodicMedia.EpisodeCount)).IsModified
            || entry.Property(nameof(EpisodicMedia.ExpectedWatchTimePerEpisodeMinutes)).IsModified;

        if (!durationChanged)
        {
            return;
        }

        await entry.Collection(UserLibraryNavigationName).LoadAsync();
        RecalculateUserEntries(existing);
    }

    public Task<List<TMedia>> GetSeasonsAsync(int parentId, CancellationToken cancellationToken = default)
    {
        return GetChildMediaAsync(HasParentMedia(parentId), cancellationToken);
    }

    protected Task<List<TMedia>> GetDropdownTopLevelMediaAsync(string? searchName = null, int? excludeId = null)
    {
        return GetDropdownParentMedia(IsTopLevelMedia, searchName, excludeId);
    }

    private void RecalculateUserEntries(TMedia entity)
    {
        var entries = GetUserEntries(entity);
        if (entries is null)
        {
            return;
        }

        foreach (var entry in entries)
        {
            entry.RecalculateWatchTimeFor(entity);
        }
    }
}
