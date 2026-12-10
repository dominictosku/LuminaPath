using System.Text.Json;
using LuminaPath.Core.Interfaces;
using LuminaPath.Infrastructure.Configuration;
using LuminaPath.Infrastructure.Services.Storage;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Distributed;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;

namespace LuminaPath.Infrastructure.HealthChecks;

internal sealed class DatabaseHealthCheck(IDbContextFactory<LuminaPathDbContext> dbContextFactory) : IHealthCheck
{
    public async Task<HealthCheckResult> CheckHealthAsync(
        HealthCheckContext context,
        CancellationToken cancellationToken = default)
    {
        try
        {
            await using var dbContext = await dbContextFactory.CreateDbContextAsync(cancellationToken);
            var canConnect = await dbContext.Database.CanConnectAsync(cancellationToken);
            return canConnect
                ? HealthCheckResult.Healthy("Database connection succeeded.")
                : HealthCheckResult.Unhealthy("Database connection returned false.");
        }
        catch (Exception ex)
        {
            return HealthCheckResult.Unhealthy("Database connection failed.", ex);
        }
    }
}

internal sealed class DistributedCacheHealthCheck(
    IDistributedCache cache,
    IOptions<RedisOptions> redisOptions) : IHealthCheck
{
    public async Task<HealthCheckResult> CheckHealthAsync(
        HealthCheckContext context,
        CancellationToken cancellationToken = default)
    {
        if (!redisOptions.Value.Enabled)
        {
            return HealthCheckResult.Healthy("In-memory distributed cache active (Redis not configured).");
        }

        try
        {
            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeoutCts.CancelAfter(TimeSpan.FromSeconds(3));
            _ = await cache.GetAsync("luminapath:health:ping", timeoutCts.Token);
            return HealthCheckResult.Healthy("Redis distributed cache responded.");
        }
        catch (Exception ex)
        {
            return HealthCheckResult.Degraded("Redis distributed cache is unreachable.", ex);
        }
    }
}

internal sealed class StorageHealthCheck(
    IStorageService storage,
    IOptions<StorageOptions> storageOptions,
    IHostEnvironment environment) : IHealthCheck
{
    public async Task<HealthCheckResult> CheckHealthAsync(
        HealthCheckContext context,
        CancellationToken cancellationToken = default)
    {
        var options = storageOptions.Value;
        try
        {
            if (options.UsesFileSystem)
            {
                var fullPath = Path.GetFullPath(options.Path, environment.ContentRootPath);
                Directory.CreateDirectory(fullPath);
                return Directory.Exists(fullPath)
                    ? HealthCheckResult.Healthy($"FileSystem storage directory is accessible ({options.Provider}).")
                    : HealthCheckResult.Unhealthy($"FileSystem storage directory could not be verified ({fullPath}).");
            }

            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeoutCts.CancelAfter(TimeSpan.FromSeconds(3));
            var probeTask = storage.DownloadAsync("__luminapath_health_probe__");
            var completed = await Task.WhenAny(probeTask, Task.Delay(Timeout.Infinite, timeoutCts.Token));
            if (completed != probeTask)
            {
                return HealthCheckResult.Degraded($"Storage provider '{options.Provider}' probe timed out.");
            }

            var blob = await probeTask;
            if (blob?.Content is not null)
            {
                await blob.Content.DisposeAsync();
            }

            return HealthCheckResult.Healthy($"Storage provider '{options.Provider}' responded.");
        }
        catch (Exception ex)
        {
            return HealthCheckResult.Degraded($"Storage provider '{options.Provider}' check failed.", ex);
        }
    }
}

internal static class HealthCheckResponseWriter
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public static HealthCheckOptions CreateOptions(Func<HealthCheckRegistration, bool> predicate) => new()
    {
        Predicate = predicate,
        ResponseWriter = WriteJsonResponseAsync
    };

    private static Task WriteJsonResponseAsync(HttpContext context, HealthReport report)
    {
        context.Response.ContentType = "application/json; charset=utf-8";
        var payload = new
        {
            status = report.Status.ToString(),
            service = "LuminaPath",
            totalDurationMs = Math.Round(report.TotalDuration.TotalMilliseconds, 1),
            checks = report.Entries.ToDictionary(
                entry => entry.Key,
                entry => new
                {
                    status = entry.Value.Status.ToString(),
                    description = entry.Value.Description,
                    durationMs = Math.Round(entry.Value.Duration.TotalMilliseconds, 1)
                })
        };

        return context.Response.WriteAsync(JsonSerializer.Serialize(payload, JsonOptions));
    }
}
