namespace LuminaPath.Infrastructure.Services.BackgroundJobs;

public interface IBackgroundJobRunner
{
    string JobType { get; }

    Task<string?> RunAsync(string? payload, CancellationToken cancellationToken);
}
