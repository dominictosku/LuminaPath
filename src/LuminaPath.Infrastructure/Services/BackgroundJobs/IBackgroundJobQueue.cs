namespace LuminaPath.Infrastructure.Services.BackgroundJobs;

public interface IBackgroundJobQueue
{
    ValueTask QueueAsync(int jobId, CancellationToken cancellationToken = default);
    ValueTask<int> DequeueAsync(CancellationToken cancellationToken);
}
