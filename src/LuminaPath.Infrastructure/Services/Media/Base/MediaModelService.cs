using System.Linq.Expressions;
using LuminaPath.Core.Entities.Results;
using LuminaPath.Core.Interfaces;
using LuminaPath.Core.Mapping;
using LuminaPath.Core.Models.Base;
using LuminaPath.Infrastructure.Services.Auditing;
using LuminaPath.Infrastructure.Services.Documents;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.Media.Base;

public abstract partial class MediaModelService<TMedia, TUserMedia> : GenericModelService<TMedia>
    where TMedia : Core.Models.Base.Media
    where TUserMedia : MyMedia, IMyMedia
{
    private readonly DocumentService _documentService;
    private readonly AuditLogService? _auditLog;

    protected MediaModelService(
        IDbContextFactory<LuminaPathDbContext> dbContextFactory,
        DocumentService documentService,
        IObjectMapper mapper,
        AuditLogService? auditLog = null)
        : base(dbContextFactory, mapper)
    {
        _documentService = documentService;
        _auditLog = auditLog;
    }

    protected virtual Func<IQueryable<TMedia>, IOrderedQueryable<TMedia>> DefaultOrderBy
        => media => media
            .OrderByDescending(item => item.ReleaseDate)
            .ThenBy(item => item.Name);

    protected abstract IQueryable<TMedia> IncludeUserLibrary(IQueryable<TMedia> query, string userId);

    protected abstract Expression<Func<TMedia, bool>> IsInUserLibrary(string userId);

    protected abstract string UserLibraryNavigationName { get; }

    public override async Task<Result<TMedia, FailedResult>> PostAsync(TMedia entity)
    {
        await using var dbContext = await GetDbContextAsync();
        var conflict = await ValidateCatalogEntryAsync(dbContext, entity);
        if (conflict is not null)
        {
            await AuditMediaAsync(AuditActions.MediaCreated, AuditOutcomes.Failure, entity, errorMessage: FailureMessage(conflict));
            return conflict;
        }

        await dbContext.Set<TMedia>().AddAsync(entity);
        await dbContext.SaveChangesAsync();
        await AuditMediaAsync(AuditActions.MediaCreated, AuditOutcomes.Success, entity);
        return entity;
    }

    public override async Task<Result<TMedia, FailedResult>> PutAsync(TMedia entity)
    {
        await using var dbContext = await GetDbContextAsync();
        var conflict = await ValidateCatalogEntryAsync(dbContext, entity);
        if (conflict is not null)
        {
            await AuditMediaAsync(AuditActions.MediaUpdated, AuditOutcomes.Failure, entity, errorMessage: FailureMessage(conflict));
            return conflict;
        }

        var existing = await PrepareTrackedEntityForUpdate(dbContext.Set<TMedia>())
            .FirstOrDefaultAsync(media => media.Id == entity.Id);
        if (existing is null)
        {
            var notFound = FailedResult.NotFound("Entity not found");
            await AuditMediaAsync(AuditActions.MediaUpdated, AuditOutcomes.Failure, entity, errorMessage: FailureMessage(notFound));
            return notFound;
        }

        var before = CaptureAuditSnapshot(existing);
        dbContext.Entry(existing).CurrentValues.SetValues(entity);
        await ApplyTrackedUpdatesAsync(dbContext, existing, entity);

        try
        {
            await dbContext.SaveChangesAsync();
        }
        catch (DbUpdateConcurrencyException)
        {
            var failure = !await EntityExistsAsync(entity.Id, dbContext)
                ? FailedResult.NotFound("Entity not found")
                : FailedResult.Conflict("The record was modified by another request. Please reload and try again.");
            await AuditMediaAsync(AuditActions.MediaUpdated, AuditOutcomes.Failure, entity, errorMessage: FailureMessage(failure));
            return failure;
        }

        await AuditMediaAsync(
            AuditActions.MediaUpdated,
            AuditOutcomes.Success,
            existing,
            changes: MediaChanges(before, existing));
        return existing;
    }

    protected override IQueryable<TMedia> PrepareTrackedEntityForUpdate(IQueryable<TMedia> entities)
    {
        return entities.Include(media => media.Image);
    }

    protected override Task ApplyTrackedUpdatesAsync(LuminaPathDbContext dbContext, TMedia existing, TMedia incoming)
    {
        existing.Genres = incoming.Genres is null
            ? new List<string>()
            : new List<string>(incoming.Genres);

        // Attach a freshly uploaded cover image (Id == 0) while preserving any
        // existing linked image when the incoming DTO omits Image.
        if (incoming.Image is { Id: 0 } uploadedImage)
        {
            existing.Image = uploadedImage;
        }

        return Task.CompletedTask;
    }

    protected virtual async Task<ValidationFailed?> ValidateCatalogEntryAsync(LuminaPathDbContext context, TMedia entity)
    {
        var exists = await context.Set<TMedia>()
            .AsNoTracking()
            .AnyAsync(media => media.Id != entity.Id && media.Name == entity.Name);

        return exists
            ? new ValidationFailed(new ValidationFailure(nameof(Core.Models.Base.Media.Name), "Title is already registered"))
            : null;
    }

    public override async Task<Result<int, FailedResult>> DeleteAsync(int? id)
    {
        if (id is null)
        {
            await AuditMediaAsync(
                AuditActions.MediaDeleted,
                AuditOutcomes.Failure,
                targetId: null,
                targetName: null,
                errorMessage: "Entry not found");
            return FailedResult.NotFound("Entry not found");
        }

        await using var context = await GetDbContextAsync();
        var existing = await context.Set<TMedia>()
            .Include(media => media.Image)
            .FirstOrDefaultAsync(media => media.Id == id.Value);

        if (existing is null)
        {
            await AuditMediaAsync(
                AuditActions.MediaDeleted,
                AuditOutcomes.Failure,
                targetId: id.Value.ToString(),
                targetName: null,
                errorMessage: "Entry not found");
            return FailedResult.NotFound("Entry not found");
        }

        var detachedImage = existing.Image;
        if (detachedImage is not null)
        {
            existing.Image = null;
            context.MediaDocuments.Remove(detachedImage);
        }

        context.Set<TMedia>().Remove(existing);

        try
        {
            await context.SaveChangesAsync();
        }
        catch (DbUpdateConcurrencyException)
        {
            var failure = !await EntityExistsAsync(id.Value, context)
                ? FailedResult.NotFound("Entry not found")
                : FailedResult.Conflict("The record was modified by another request. Please reload and try again.");
            await AuditMediaAsync(AuditActions.MediaDeleted, AuditOutcomes.Failure, existing, errorMessage: FailureMessage(failure));
            return failure;
        }

        // Only remove the stored file after the database deletion commits so a
        // failed or rolled-back delete never leaves a dangling MediaDocument pointer.
        if (detachedImage is not null)
        {
            await _documentService.DeleteStoredFileAfterCommitAsync(detachedImage);
        }

        await AuditMediaAsync(AuditActions.MediaDeleted, AuditOutcomes.Success, existing);
        return id.Value;
    }

}
