namespace LuminaPath.Infrastructure.Services.BackgroundJobs;

public interface IBackgroundJobCancellationRegistry
{
    IDisposable Register(int jobId, CancellationTokenSource cancellationTokenSource);
    bool RequestCancellation(int jobId);
}
