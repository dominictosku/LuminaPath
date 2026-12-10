using System.Diagnostics;
using System.Diagnostics.Metrics;

namespace LuminaPath.Infrastructure.Diagnostics;

public static class LuminaPathDiagnostics
{
    public const string ServiceName = "LuminaPath";

    public static readonly ActivitySource ActivitySource = new(ServiceName);
    public static readonly Meter Meter = new(ServiceName);

    public static readonly Counter<long> BackgroundJobsCompleted =
        Meter.CreateCounter<long>("luminapath.jobs.completed", description: "Number of background jobs that succeeded.");

    public static readonly Counter<long> BackgroundJobsFailed =
        Meter.CreateCounter<long>("luminapath.jobs.failed", description: "Number of background jobs that failed.");

    public static readonly Histogram<double> BackgroundJobDurationMs =
        Meter.CreateHistogram<double>("luminapath.jobs.duration", unit: "ms", description: "Execution duration of background jobs.");
}
