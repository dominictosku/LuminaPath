using LuminaPath.Core.Enums;
using LuminaPath.Infrastructure.Services.Auditing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace LuminaPath.Infrastructure.Services.Application.BackgroundJobs;

public sealed class QueuedBackgroundJobService : BackgroundService
{
    private readonly IBackgroundJobQueue _queue;
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<QueuedBackgroundJobService> _logger;

    public QueuedBackgroundJobService(
        IBackgroundJobQueue queue,
        IServiceScopeFactory scopeFactory,
        ILogger<QueuedBackgroundJobService> logger)
    {
        _queue = queue;
        _scopeFactory = scopeFactory;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await RequeueUnfinishedJobsAsync(stoppingToken);

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                var jobId = await _queue.DequeueAsync(stoppingToken);
                await ProcessAsync(jobId, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Background job worker failed while waiting for work.");
            }
        }
    }

    private async Task RequeueUnfinishedJobsAsync(CancellationToken cancellationToken)
    {
        using var scope = _scopeFactory.CreateScope();
        var dbContextFactory = scope.ServiceProvider.GetRequiredService<IDbContextFactory<LuminaPathDbContext>>();
        await using var context = await dbContextFactory.CreateDbContextAsync(cancellationToken);

        var interruptedJobs = await context.BackgroundJobs
            .Where(job => job.Status == BackgroundJobStatus.Running)
            .ToListAsync(cancellationToken);

        foreach (var job in interruptedJobs)
        {
            job.Status = BackgroundJobStatus.Canceled;
            job.CompletedAt = DateTime.UtcNow;
            job.ErrorMessage = "Application stopped before the job completed.";
        }

        var pendingJobIds = await context.BackgroundJobs
            .Where(job => job.Status == BackgroundJobStatus.Pending)
            .OrderBy(job => job.CreatedAt)
            .Select(job => job.Id)
            .ToListAsync(cancellationToken);

        await context.SaveChangesAsync(cancellationToken);

        foreach (var jobId in pendingJobIds)
        {
            await _queue.QueueAsync(jobId, cancellationToken);
        }
    }

    private async Task ProcessAsync(int jobId, CancellationToken cancellationToken)
    {
        using var scope = _scopeFactory.CreateScope();
        var dbContextFactory = scope.ServiceProvider.GetRequiredService<IDbContextFactory<LuminaPathDbContext>>();
        var cancellationRegistry = scope.ServiceProvider.GetRequiredService<IBackgroundJobCancellationRegistry>();
        var auditLog = scope.ServiceProvider.GetService<AuditLogService>();

        IBackgroundJobRunner? runner;
        string? payload;
        Core.Models.BackgroundJobRecord startedSnapshot;

        // Keep the DbContext short-lived: claim the job and release the
        // connection BEFORE running potentially long-running job work.
        await using (var startContext = await dbContextFactory.CreateDbContextAsync(cancellationToken))
        {
            var job = await startContext.BackgroundJobs.FirstOrDefaultAsync(item => item.Id == jobId, cancellationToken);
            if (job is null)
            {
                _logger.LogWarning("Background job {JobId} was queued but no longer exists.", jobId);
                return;
            }

            if (job.Status != BackgroundJobStatus.Pending)
            {
                return;
            }

            var runners = scope.ServiceProvider.GetServices<IBackgroundJobRunner>();
            runner = runners.FirstOrDefault(item => string.Equals(item.JobType, job.JobType, StringComparison.OrdinalIgnoreCase));
            if (runner is null)
            {
                await MarkFailedAsync(startContext, job, $"No runner registered for job type {job.JobType}.", cancellationToken);
                await RecordJobAuditAsync(
                    auditLog,
                    AuditActions.BackgroundJobStarted,
                    AuditOutcomes.Failure,
                    job,
                    "No runner registered for this job type.",
                    cancellationToken);
                return;
            }

            job.Status = BackgroundJobStatus.Running;
            job.StartedAt = DateTime.UtcNow;
            try
            {
                await startContext.SaveChangesAsync(cancellationToken);
            }
            catch (DbUpdateConcurrencyException)
            {
                _logger.LogInformation("Background job {JobId} was modified concurrently before starting; skipping duplicate execution.", jobId);
                return;
            }

            payload = job.Payload;
            startedSnapshot = job;
        }

        await RecordJobAuditAsync(
            auditLog,
            AuditActions.BackgroundJobStarted,
            AuditOutcomes.Success,
            startedSnapshot,
            cancellationToken: cancellationToken);

        BackgroundJobStatus finalStatus;
        string? resultMessage = null;
        string? errorMessage = null;

        using var jobCancellation = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        using var registration = cancellationRegistry.Register(jobId, jobCancellation);

        try
        {
            var message = await runner.RunAsync(payload, jobCancellation.Token);
            finalStatus = BackgroundJobStatus.Succeeded;
            resultMessage = Truncate(message, 1024);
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
        }

        await using var finishContext = await dbContextFactory.CreateDbContextAsync(CancellationToken.None);
        var jobToFinish = await finishContext.BackgroundJobs.FirstOrDefaultAsync(item => item.Id == jobId, CancellationToken.None);
        if (jobToFinish is null)
        {
            _logger.LogWarning("Background job {JobId} disappeared before its completion status ({Status}) could be recorded.", jobId, finalStatus);
            return;
        }

        jobToFinish.Status = finalStatus;
        jobToFinish.CompletedAt = DateTime.UtcNow;
        jobToFinish.ResultMessage = resultMessage;
        jobToFinish.ErrorMessage = errorMessage;
        await finishContext.SaveChangesAsync(CancellationToken.None);
    }

    private static async Task MarkFailedAsync(LuminaPathDbContext context, Core.Models.BackgroundJobRecord job, string error, CancellationToken cancellationToken)
    {
        job.Status = BackgroundJobStatus.Failed;
        job.StartedAt = DateTime.UtcNow;
        job.CompletedAt = DateTime.UtcNow;
        job.ErrorMessage = Truncate(error, 4000);
        await context.SaveChangesAsync(cancellationToken);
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
        Core.Models.BackgroundJobRecord job,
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
                status = job.Status.ToString()
            },
            ErrorMessage = errorMessage
        }, cancellationToken);
    }
}
