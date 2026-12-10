using LuminaPath.Core.Entities.Results;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Models;
using LuminaPath.Infrastructure.Helper;
using LuminaPath.Infrastructure.Services.Auditing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace LuminaPath.Infrastructure.Services.Application.BackgroundJobs;

public sealed partial class BackgroundJobService
{
    private readonly IDbContextFactory<LuminaPathDbContext> _dbContextFactory;
    private readonly IBackgroundJobQueue _queue;
    private readonly IBackgroundJobCancellationRegistry _cancellationRegistry;
    private readonly TimeProvider _timeProvider;
    private readonly AuditLogService? _auditLog;

    private DateTime UtcNow => _timeProvider.GetUtcNow().UtcDateTime;

    public BackgroundJobService(IDbContextFactory<LuminaPathDbContext> dbContextFactory, IBackgroundJobQueue queue)
        : this(dbContextFactory, queue, new BackgroundJobCancellationRegistry(), TimeProvider.System, null)
    {
    }

    public BackgroundJobService(
        IDbContextFactory<LuminaPathDbContext> dbContextFactory,
        IBackgroundJobQueue queue,
        IBackgroundJobCancellationRegistry cancellationRegistry)
        : this(dbContextFactory, queue, cancellationRegistry, TimeProvider.System, null)
    {
    }

    [ActivatorUtilitiesConstructor]
    public BackgroundJobService(
        IDbContextFactory<LuminaPathDbContext> dbContextFactory,
        IBackgroundJobQueue queue,
        IBackgroundJobCancellationRegistry cancellationRegistry,
        TimeProvider timeProvider,
        AuditLogService? auditLog = null)
    {
        _dbContextFactory = dbContextFactory;
        _queue = queue;
        _cancellationRegistry = cancellationRegistry;
        _timeProvider = timeProvider;
        _auditLog = auditLog;
    }

    public BackgroundJobService(
        IDbContextFactory<LuminaPathDbContext> dbContextFactory,
        IBackgroundJobQueue queue,
        IBackgroundJobCancellationRegistry cancellationRegistry,
        AuditLogService auditLog)
        : this(dbContextFactory, queue, cancellationRegistry, TimeProvider.System, auditLog)
    {
    }

    public BackgroundJobService(
        IDbContextFactory<LuminaPathDbContext> dbContextFactory,
        IBackgroundJobQueue queue,
        IBackgroundJobCancellationRegistry cancellationRegistry,
        Func<DateTime> now)
        : this(dbContextFactory, queue, cancellationRegistry, new DelegateTimeProvider(now), null)
    {
    }

    public BackgroundJobService(
        IDbContextFactory<LuminaPathDbContext> dbContextFactory,
        IBackgroundJobQueue queue,
        Func<DateTime> now)
        : this(dbContextFactory, queue, new BackgroundJobCancellationRegistry(), new DelegateTimeProvider(now), null)
    {
    }

    public async Task<BackgroundJobRecord> EnqueueAsync(
        string jobType,
        string displayName,
        string? payload = null,
        CancellationToken cancellationToken = default)
    {
        await using var context = await _dbContextFactory.CreateDbContextAsync(cancellationToken);
        var job = new BackgroundJobRecord
        {
            JobType = jobType.Trim(),
            DisplayName = displayName.Trim(),
            Payload = payload,
            Status = BackgroundJobStatus.Pending,
            CreatedAt = UtcNow
        };

        context.BackgroundJobs.Add(job);
        await context.SaveChangesAsync(cancellationToken);
        await _queue.QueueAsync(job.Id, cancellationToken);
        await AuditJobAsync(AuditActions.BackgroundJobQueued, AuditOutcomes.Success, job, cancellationToken: cancellationToken);

        return job;
    }

    public async Task<BackgroundJobRecord> EnqueueDatabaseBackupAsync(CancellationToken cancellationToken = default)
    {
        return await EnqueueSingletonAsync(
            BackgroundJobTypes.DatabaseBackup,
            "Database backup",
            cancellationToken);
    }

    public async Task<BackgroundJobRecord> EnqueueMetadataRefreshAsync(
        string mediaType,
        CancellationToken cancellationToken = default)
    {
        var (jobType, displayName) = mediaType.Trim().ToLowerInvariant() switch
        {
            "game" or "games" => (BackgroundJobTypes.MetadataRefreshGames, "Refresh missing game metadata"),
            "anime" or "animes" => (BackgroundJobTypes.MetadataRefreshAnimes, "Refresh missing anime metadata"),
            "movie" or "movies" => (BackgroundJobTypes.MetadataRefreshMovies, "Refresh missing movie metadata"),
            "series" => (BackgroundJobTypes.MetadataRefreshSeries, "Refresh missing series metadata"),
            _ => throw new ArgumentOutOfRangeException(nameof(mediaType), mediaType, "Unsupported metadata refresh media type.")
        };

        return await EnqueueSingletonAsync(jobType, displayName, cancellationToken);
    }

    public async Task<BackgroundJobRecord?> GetByIdAsync(int jobId, CancellationToken cancellationToken = default)
    {
        await using var context = await _dbContextFactory.CreateDbContextAsync(cancellationToken);
        return await context.BackgroundJobs
            .AsNoTracking()
            .FirstOrDefaultAsync(job => job.Id == jobId, cancellationToken);
    }

    public async Task<List<BackgroundJobRecord>> GetHistoryAsync(int take = 50, CancellationToken cancellationToken = default)
    {
        await using var context = await _dbContextFactory.CreateDbContextAsync(cancellationToken);
        return await context.BackgroundJobs
            .AsNoTracking()
            .OrderByDescending(job => job.CreatedAt)
            .Take(Math.Clamp(take, 1, 200))
            .ToListAsync(cancellationToken);
    }

    public async Task<BackgroundJobRecord?> GetLastSuccessfulJobAsync(string jobType, CancellationToken cancellationToken = default)
    {
        await using var context = await _dbContextFactory.CreateDbContextAsync(cancellationToken);
        return await context.BackgroundJobs
            .AsNoTracking()
            .Where(job => job.JobType == jobType && job.Status == BackgroundJobStatus.Succeeded)
            .OrderByDescending(job => job.CompletedAt ?? job.CreatedAt)
            .FirstOrDefaultAsync(cancellationToken);
    }

    public async Task<int> CleanupHistoryAsync(int retentionDays, CancellationToken cancellationToken = default)
    {
        var cutoff = UtcNow.AddDays(-Math.Max(retentionDays, 1));
        await using var context = await _dbContextFactory.CreateDbContextAsync(cancellationToken);
        var query = context.BackgroundJobs
            .Where(job => job.Status != BackgroundJobStatus.Pending
                && job.Status != BackgroundJobStatus.Running
                && (job.CompletedAt ?? job.CreatedAt) < cutoff);

        if (context.Database.IsRelational())
        {
            return await query.ExecuteDeleteAsync(cancellationToken);
        }

        var oldJobs = await query.ToListAsync(cancellationToken);
        context.BackgroundJobs.RemoveRange(oldJobs);
        await context.SaveChangesAsync(cancellationToken);
        return oldJobs.Count;
    }

    public async Task<int> CountHistoryCleanupCandidatesAsync(int retentionDays, CancellationToken cancellationToken = default)
    {
        var cutoff = UtcNow.AddDays(-Math.Max(retentionDays, 1));
        await using var context = await _dbContextFactory.CreateDbContextAsync(cancellationToken);
        return await context.BackgroundJobs
            .CountAsync(job => job.Status != BackgroundJobStatus.Pending
                && job.Status != BackgroundJobStatus.Running
                && (job.CompletedAt ?? job.CreatedAt) < cutoff, cancellationToken);
    }

    public async Task<Result<BackgroundJobRecord, FailedResult>> RetryAsync(int jobId, CancellationToken cancellationToken = default)
    {
        await using var context = await _dbContextFactory.CreateDbContextAsync(cancellationToken);
        var existing = await context.BackgroundJobs
            .AsNoTracking()
            .FirstOrDefaultAsync(job => job.Id == jobId, cancellationToken);

        if (existing is null)
        {
            await AuditJobAsync(
                AuditActions.BackgroundJobRetried,
                AuditOutcomes.Failure,
                jobId: jobId,
                errorMessage: "Background job not found.",
                cancellationToken: cancellationToken);
            return new FailedResult("Background job not found.");
        }

        if (existing.Status is not (BackgroundJobStatus.Failed or BackgroundJobStatus.Canceled))
        {
            await AuditJobAsync(
                AuditActions.BackgroundJobRetried,
                AuditOutcomes.Failure,
                existing,
                errorMessage: "Only failed or canceled jobs can be retried.",
                cancellationToken: cancellationToken);
            return new FailedResult("Only failed or canceled jobs can be retried.");
        }

        if (await HasActiveJobAsync(context, existing.JobType, cancellationToken))
        {
            await AuditJobAsync(
                AuditActions.BackgroundJobRetried,
                AuditOutcomes.Failure,
                existing,
                errorMessage: $"A {existing.DisplayName} job is already pending or running.",
                cancellationToken: cancellationToken);
            return new FailedResult($"A {existing.DisplayName} job is already pending or running.");
        }

        var retry = new BackgroundJobRecord
        {
            JobType = existing.JobType,
            DisplayName = existing.DisplayName,
            Payload = existing.Payload,
            Status = BackgroundJobStatus.Pending,
            CreatedAt = UtcNow,
            ResultMessage = $"Retry of job #{existing.Id}"
        };

        context.BackgroundJobs.Add(retry);
        await context.SaveChangesAsync(cancellationToken);
        await _queue.QueueAsync(retry.Id, cancellationToken);
        await AuditJobAsync(
            AuditActions.BackgroundJobRetried,
            AuditOutcomes.Success,
            retry,
            new { retryOfJobId = existing.Id },
            cancellationToken);

        return retry;
    }

    public async Task<Result<BackgroundJobRecord, FailedResult>> CancelAsync(int jobId, CancellationToken cancellationToken = default)
    {
        await using var context = await _dbContextFactory.CreateDbContextAsync(cancellationToken);
        var job = await context.BackgroundJobs
            .FirstOrDefaultAsync(item => item.Id == jobId, cancellationToken);

        if (job is null)
        {
            await AuditJobAsync(
                AuditActions.BackgroundJobCanceled,
                AuditOutcomes.Failure,
                jobId: jobId,
                errorMessage: "Background job not found.",
                cancellationToken: cancellationToken);
            return new FailedResult("Background job not found.");
        }

        if (job.Status == BackgroundJobStatus.Pending)
        {
            job.Status = BackgroundJobStatus.Canceled;
            job.CompletedAt = UtcNow;
            job.ErrorMessage = "Canceled by administrator.";
            await context.SaveChangesAsync(cancellationToken);
            await AuditJobAsync(AuditActions.BackgroundJobCanceled, AuditOutcomes.Success, job, cancellationToken: cancellationToken);

            return job;
        }

        if (job.Status == BackgroundJobStatus.Running)
        {
            if (!_cancellationRegistry.RequestCancellation(job.Id))
            {
                await AuditJobAsync(
                    AuditActions.BackgroundJobCanceled,
                    AuditOutcomes.Failure,
                    job,
                    errorMessage: "Running job could not be canceled because it is not active on this app instance.",
                    cancellationToken: cancellationToken);
                return new FailedResult("Running job could not be canceled because it is not active on this app instance.");
            }

            job.ErrorMessage = "Cancellation requested by administrator.";
            await context.SaveChangesAsync(cancellationToken);
            await AuditJobAsync(
                AuditActions.BackgroundJobCanceled,
                AuditOutcomes.Success,
                job,
                new { cancellationRequested = true },
                cancellationToken);

            return job;
        }

        await AuditJobAsync(
            AuditActions.BackgroundJobCanceled,
            AuditOutcomes.Failure,
            job,
            errorMessage: "Only pending or running jobs can be canceled.",
            cancellationToken: cancellationToken);
        return new FailedResult("Only pending or running jobs can be canceled.");
    }

    public Task<Result<BackgroundJobRecord, FailedResult>> CancelPendingAsync(int jobId, CancellationToken cancellationToken = default)
    {
        return CancelAsync(jobId, cancellationToken);
    }

    public async Task<BackgroundJobRecord> EnqueueMaintenanceCleanupAsync(CancellationToken cancellationToken = default)
    {
        return await EnqueueAsync(
            BackgroundJobTypes.MaintenanceCleanup,
            "Maintenance cleanup",
            cancellationToken: cancellationToken);
    }

    public async Task<BackgroundJobRecord> EnqueueOrphanedBlobCleanupAsync(CancellationToken cancellationToken = default)
    {
        return await EnqueueSingletonAsync(
            BackgroundJobTypes.OrphanedBlobCleanup,
            "Orphaned blob cleanup",
            cancellationToken);
    }
}
