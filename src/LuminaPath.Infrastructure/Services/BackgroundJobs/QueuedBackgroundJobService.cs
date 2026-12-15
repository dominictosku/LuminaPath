using System.Diagnostics;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Models;
using LuminaPath.Infrastructure.Diagnostics;
using LuminaPath.Infrastructure.Services.Auditing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace LuminaPath.Infrastructure.Services.Application.BackgroundJobs;

public sealed class QueuedBackgroundJobService : BackgroundService
{
    public const int MaxAttempts = 3;
    public static readonly TimeSpan DefaultLeaseDuration = TimeSpan.FromMinutes(5);
    public static readonly TimeSpan DefaultLeaseRenewalInterval = TimeSpan.FromMinutes(1);

    private readonly IBackgroundJobQueue _queue;
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<QueuedBackgroundJobService> _logger;
    private readonly TimeProvider _timeProvider;
    private readonly TimeSpan _leaseDuration;
    private readonly TimeSpan _leaseRenewalInterval;
    private readonly string _workerId;

    public QueuedBackgroundJobService(
        IBackgroundJobQueue queue,
        IServiceScopeFactory scopeFactory,
        ILogger<QueuedBackgroundJobService> logger,
        TimeProvider? timeProvider = null)
        : this(queue, scopeFactory, logger, timeProvider, DefaultLeaseDuration, DefaultLeaseRenewalInterval)
    {
    }

    internal QueuedBackgroundJobService(
        IBackgroundJobQueue queue,
        IServiceScopeFactory scopeFactory,
        ILogger<QueuedBackgroundJobService> logger,
        TimeProvider? timeProvider,
        TimeSpan leaseDuration,
        TimeSpan leaseRenewalInterval)
    {
        _queue = queue;
        _scopeFactory = scopeFactory;
        _logger = logger;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _leaseDuration = leaseDuration;
        _leaseRenewalInterval = leaseRenewalInterval;

        var rawId = $"{Environment.MachineName}:{Environment.ProcessId}:{Guid.NewGuid():N}";
        _workerId = rawId.Length <= 128 ? rawId : rawId[..128];
    }

    private DateTime UtcNow => _timeProvider.GetUtcNow().UtcDateTime;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await RecoverAndRequeueJobsAsync(stoppingToken);

        while (!stoppingToken.IsCancellationRequested)
        {
            int? jobId = null;
            try
            {
                jobId = await _queue.DequeueAsync(stoppingToken);
                await ProcessAsync(jobId.Value, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Background job worker failed while processing job {JobId}.", jobId);
                if (jobId is not null)
                {
                    await TryMarkPendingJobFailedAsync(jobId.Value, ex);
                }
            }
        }
    }

    public async Task<int> RecoverAndRequeueJobsAsync(CancellationToken cancellationToken)
    {
        using var scope = _scopeFactory.CreateScope();
        var dbContextFactory = scope.ServiceProvider.GetRequiredService<IDbContextFactory<LuminaPathDbContext>>();
        await using var context = await dbContextFactory.CreateDbContextAsync(cancellationToken);

        var now = UtcNow;

        // Only recover Running jobs whose DB lease has expired (or was never set),
        // leaving jobs actively leased by other live worker instances untouched.
        var expiredJobs = await context.BackgroundJobs
            .Where(job => job.Status == BackgroundJobStatus.Running
                && (job.LeaseExpiresAt == null || job.LeaseExpiresAt <= now))
            .ToListAsync(cancellationToken);

        foreach (var job in expiredJobs)
        {
            job.WorkerId = null;
            job.LeaseExpiresAt = null;

            if (job.AttemptCount >= MaxAttempts)
            {
                job.Status = BackgroundJobStatus.Failed;
                job.CompletedAt = now;
                job.ErrorMessage = "Job lease expired after reaching maximum retry attempts.";
            }
            else
            {
                job.Status = BackgroundJobStatus.Pending;
                job.ErrorMessage = "Previous worker lease expired; job was requeued automatically.";
            }
        }

        if (expiredJobs.Count > 0)
        {
            await context.SaveChangesAsync(cancellationToken);
        }

        var pendingJobIds = await context.BackgroundJobs
            .AsNoTracking()
            .Where(job => job.Status == BackgroundJobStatus.Pending)
            .OrderBy(job => job.CreatedAt)
            .Select(job => job.Id)
            .ToListAsync(cancellationToken);

        foreach (var jobId in pendingJobIds)
        {
            await _queue.QueueAsync(jobId, cancellationToken);
        }

        return expiredJobs.Count;
    }

    public async Task ProcessAsync(int jobId, CancellationToken cancellationToken)
    {
        using var scope = _scopeFactory.CreateScope();
        var dbContextFactory = scope.ServiceProvider.GetRequiredService<IDbContextFactory<LuminaPathDbContext>>();
        var cancellationRegistry = scope.ServiceProvider.GetRequiredService<IBackgroundJobCancellationRegistry>();
        var auditLog = scope.ServiceProvider.GetService<AuditLogService>();

        var runners = scope.ServiceProvider.GetServices<IBackgroundJobRunner>().ToList();
        var claimed = await TryClaimJobAsync(dbContextFactory, runners, auditLog, jobId, cancellationToken);
        if (claimed is null)
        {
            return;
        }

        var (runner, payload, startedSnapshot) = claimed.Value;
        await RecordJobAuditAsync(
            auditLog,
            AuditActions.BackgroundJobStarted,
            AuditOutcomes.Success,
            startedSnapshot,
            cancellationToken: cancellationToken);

        using var activity = LuminaPathDiagnostics.ActivitySource.StartActivity("BackgroundJob.Execute");
        activity?.SetTag("job.id", jobId);
        activity?.SetTag("job.type", startedSnapshot.JobType);
        activity?.SetTag("job.worker", _workerId);
        activity?.SetTag("job.attempt", startedSnapshot.AttemptCount);

        var stopwatch = Stopwatch.StartNew();
        var finalStatus = BackgroundJobStatus.Failed;
        string? resultMessage = null;
        string? errorMessage = null;

        using var jobCancellation = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        using var registration = cancellationRegistry.Register(jobId, jobCancellation);
        // Keep ownership while a canceled runner is still unwinding.
        using var heartbeatCts = new CancellationTokenSource();
        var heartbeatTask = RenewLeaseLoopAsync(dbContextFactory, startedSnapshot, jobCancellation, heartbeatCts.Token);

        try
        {
            var message = await runner.RunAsync(payload, jobCancellation.Token);
            finalStatus = BackgroundJobStatus.Succeeded;
            resultMessage = Truncate(message, 1024);
            LuminaPathDiagnostics.BackgroundJobsCompleted.Add(1, new KeyValuePair<string, object?>("job.type", startedSnapshot.JobType));
        }
        catch (OperationCanceledException) when (jobCancellation.IsCancellationRequested)
        {
            finalStatus = BackgroundJobStatus.Canceled;
            errorMessage = cancellationToken.IsCancellationRequested
                ? "Application shutdown canceled the job."
                : "Canceled by administrator.";
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Background job {JobId} failed.", jobId);
            finalStatus = BackgroundJobStatus.Failed;
            errorMessage = Truncate(ex.Message, 4000);
            activity?.SetStatus(ActivityStatusCode.Error, ex.Message);
            LuminaPathDiagnostics.BackgroundJobsFailed.Add(1, new KeyValuePair<string, object?>("job.type", startedSnapshot.JobType));
        }
        finally
        {
            heartbeatCts.Cancel();
            try
            {
                await heartbeatTask;
            }
            catch (OperationCanceledException)
            {
                // Expected when stopping the lease heartbeat loop.
            }

            stopwatch.Stop();
            LuminaPathDiagnostics.BackgroundJobDurationMs.Record(
                stopwatch.Elapsed.TotalMilliseconds,
                new KeyValuePair<string, object?>("job.type", startedSnapshot.JobType),
                new KeyValuePair<string, object?>("job.status", finalStatus.ToString()));
        }

        await CompleteJobAsync(dbContextFactory, startedSnapshot, finalStatus, resultMessage, errorMessage);
    }

    private async Task<(IBackgroundJobRunner Runner, string? Payload, BackgroundJobRecord Snapshot)?> TryClaimJobAsync(
        IDbContextFactory<LuminaPathDbContext> dbContextFactory,
        IReadOnlyList<IBackgroundJobRunner> runners,
        AuditLogService? auditLog,
        int jobId,
        CancellationToken cancellationToken)
    {
        await using var context = await dbContextFactory.CreateDbContextAsync(cancellationToken);

        if (context.Database.IsNpgsql())
        {
            var strategy = context.Database.CreateExecutionStrategy();
            return await strategy.ExecuteAsync(async () =>
            {
                await using var tx = await context.Database.BeginTransactionAsync(cancellationToken);
                var now = UtcNow;

                // `SELECT *` does not return PostgreSQL system columns, so the mapped
                // `xmin` concurrency token must be selected explicitly or EF Core fails
                // to materialize the entity. The query is materialized without further
                // LINQ composition so the row lock clause is sent exactly as written.
                var lockedJobs = await context.BackgroundJobs
                    .FromSqlInterpolated($"""
                        SELECT *, xmin FROM "BackgroundJobs"
                        WHERE "Id" = {jobId}
                          AND ("Status" = {(int)BackgroundJobStatus.Pending}
                               OR ("Status" = {(int)BackgroundJobStatus.Running}
                                   AND ("LeaseExpiresAt" IS NULL OR "LeaseExpiresAt" <= {now})))
                        FOR UPDATE SKIP LOCKED
                        """)
                    .ToListAsync(cancellationToken);
                var job = lockedJobs.FirstOrDefault();

                if (job is null)
                {
                    await tx.RollbackAsync(cancellationToken);
                    return null;
                }

                var claimed = await ApplyClaimAsync(context, job, runners, auditLog, now, cancellationToken);
                await tx.CommitAsync(cancellationToken);
                return claimed;
            });
        }

        var inMemoryNow = UtcNow;
        var entity = await context.BackgroundJobs.FirstOrDefaultAsync(item => item.Id == jobId, cancellationToken);
        if (entity is null)
        {
            _logger.LogWarning("Background job {JobId} was queued but no longer exists.", jobId);
            return null;
        }

        var canClaim = entity.Status == BackgroundJobStatus.Pending
            || (entity.Status == BackgroundJobStatus.Running
                && (entity.LeaseExpiresAt is null || entity.LeaseExpiresAt <= inMemoryNow));
        if (!canClaim)
        {
            return null;
        }

        try
        {
            return await ApplyClaimAsync(context, entity, runners, auditLog, inMemoryNow, cancellationToken);
        }
        catch (DbUpdateConcurrencyException)
        {
            _logger.LogInformation("Background job {JobId} was claimed concurrently by another worker.", jobId);
            return null;
        }
    }

    private async Task<(IBackgroundJobRunner Runner, string? Payload, BackgroundJobRecord Snapshot)?> ApplyClaimAsync(
        LuminaPathDbContext context,
        BackgroundJobRecord job,
        IReadOnlyList<IBackgroundJobRunner> runners,
        AuditLogService? auditLog,
        DateTime now,
        CancellationToken cancellationToken)
    {
        var runner = runners.FirstOrDefault(item => string.Equals(item.JobType, job.JobType, StringComparison.OrdinalIgnoreCase));
        if (runner is null)
        {
            job.Status = BackgroundJobStatus.Failed;
            job.StartedAt ??= now;
            job.CompletedAt = now;
            job.WorkerId = null;
            job.LeaseExpiresAt = null;
            job.ErrorMessage = Truncate($"No runner registered for job type {job.JobType}.", 4000);
            await context.SaveChangesAsync(cancellationToken);
            await RecordJobAuditAsync(
                auditLog,
                AuditActions.BackgroundJobStarted,
                AuditOutcomes.Failure,
                job,
                "No runner registered for this job type.",
                cancellationToken);
            return null;
        }

        job.Status = BackgroundJobStatus.Running;
        job.StartedAt ??= now;
        job.WorkerId = _workerId;
        job.LeaseExpiresAt = now.Add(_leaseDuration);
        job.AttemptCount += 1;
        await context.SaveChangesAsync(cancellationToken);
        return (runner, job.Payload, job);
    }

    private async Task RenewLeaseLoopAsync(
        IDbContextFactory<LuminaPathDbContext> dbContextFactory,
        BackgroundJobRecord claim,
        CancellationTokenSource jobCancellation,
        CancellationToken cancellationToken)
    {
        if (_leaseRenewalInterval <= TimeSpan.Zero)
        {
            return;
        }

        var expiresAt = claim.LeaseExpiresAt!.Value;
        while (!cancellationToken.IsCancellationRequested)
        {
            var remaining = expiresAt - UtcNow;
            if (remaining <= TimeSpan.Zero)
            {
                jobCancellation.Cancel();
                return;
            }

            await Task.Delay(remaining < _leaseRenewalInterval ? remaining : _leaseRenewalInterval,
                _timeProvider, cancellationToken);
            try
            {
                var now = UtcNow;
                await using var context = await dbContextFactory.CreateDbContextAsync(cancellationToken);
                var job = await ActiveClaim(context, claim, now).FirstOrDefaultAsync(cancellationToken);

                if (job is null)
                {
                    jobCancellation.Cancel();
                    return;
                }

                job.LeaseExpiresAt = now.Add(_leaseDuration);
                await context.SaveChangesAsync(cancellationToken);
                expiresAt = job.LeaseExpiresAt.Value;
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Failed to renew lease for background job {JobId}.", claim.Id);
            }
        }
    }

    private async Task CompleteJobAsync(
        IDbContextFactory<LuminaPathDbContext> dbContextFactory,
        BackgroundJobRecord claim,
        BackgroundJobStatus finalStatus,
        string? resultMessage,
        string? errorMessage)
    {
        await using var finishContext = await dbContextFactory.CreateDbContextAsync(CancellationToken.None);
        var now = UtcNow;
        var jobToFinish = await ActiveClaim(finishContext, claim, now).FirstOrDefaultAsync();
        if (jobToFinish is null)
        {
            _logger.LogWarning("Background job {JobId} attempt {Attempt} lost its lease before completion.", claim.Id, claim.AttemptCount);
            return;
        }

        jobToFinish.Status = finalStatus;
        jobToFinish.CompletedAt = now;
        jobToFinish.LeaseExpiresAt = null;
        jobToFinish.ResultMessage = resultMessage;
        jobToFinish.ErrorMessage = errorMessage;
        try
        {
            // The row version also guards against a reclaim between the query and the update.
            await finishContext.SaveChangesAsync();
        }
        catch (DbUpdateConcurrencyException)
        {
            _logger.LogWarning("Background job {JobId} attempt {Attempt} changed before completion could be saved.",
                claim.Id, claim.AttemptCount);
        }
    }

    private IQueryable<BackgroundJobRecord> ActiveClaim(LuminaPathDbContext context, BackgroundJobRecord claim, DateTime now) =>
        context.BackgroundJobs.Where(job => job.Id == claim.Id
            && job.Status == BackgroundJobStatus.Running
            && job.WorkerId == _workerId
            && job.AttemptCount == claim.AttemptCount
            && job.LeaseExpiresAt > now);

    /// <summary>
    /// Surfaces unexpected worker errors on the job itself so a job never sits in
    /// Pending forever without any visible reason in the Maintenance UI.
    /// </summary>
    private async Task TryMarkPendingJobFailedAsync(int jobId, Exception exception)
    {
        try
        {
            using var scope = _scopeFactory.CreateScope();
            var dbContextFactory = scope.ServiceProvider.GetRequiredService<IDbContextFactory<LuminaPathDbContext>>();
            await using var context = await dbContextFactory.CreateDbContextAsync(CancellationToken.None);
            var job = await context.BackgroundJobs.FirstOrDefaultAsync(
                item => item.Id == jobId && item.Status == BackgroundJobStatus.Pending,
                CancellationToken.None);
            if (job is null)
            {
                return;
            }

            var now = UtcNow;
            job.Status = BackgroundJobStatus.Failed;
            job.StartedAt ??= now;
            job.CompletedAt = now;
            job.WorkerId = null;
            job.LeaseExpiresAt = null;
            job.ErrorMessage = Truncate($"Background worker could not start the job: {exception.Message}", 4000);
            await context.SaveChangesAsync(CancellationToken.None);
        }
        catch (Exception markEx)
        {
            _logger.LogError(markEx, "Failed to mark background job {JobId} as failed after a worker error.", jobId);
        }
    }

    private static string? Truncate(string? value, int maxLength)
    {
        return string.IsNullOrWhiteSpace(value) || value.Length <= maxLength
            ? value
            : value[..maxLength];
    }

    private static Task RecordJobAuditAsync(
        AuditLogService? auditLog,
        string action,
        string outcome,
        BackgroundJobRecord job,
        string? errorMessage = null,
        CancellationToken cancellationToken = default)
    {
        if (auditLog is null)
        {
            return Task.CompletedTask;
        }

        return auditLog.RecordAsync(new AuditLogEntry
        {
            Category = AuditCategories.Admin,
            Action = action,
            Outcome = outcome,
            Actor = AuditActor.System,
            TargetType = "BackgroundJob",
            TargetId = job.Id.ToString(),
            TargetName = job.DisplayName,
            Metadata = new
            {
                jobType = job.JobType,
                status = job.Status.ToString(),
                workerId = job.WorkerId,
                attempt = job.AttemptCount
            },
            ErrorMessage = errorMessage
        }, cancellationToken);
    }
}
