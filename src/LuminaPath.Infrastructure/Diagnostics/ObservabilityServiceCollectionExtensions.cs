using LuminaPath.Infrastructure.Configuration;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using OpenTelemetry.Metrics;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;

namespace LuminaPath.Infrastructure.Diagnostics;

internal static class ObservabilityServiceCollectionExtensions
{
    public static IServiceCollection AddLuminaObservability(this IServiceCollection services, IConfiguration config)
    {
        var otlpEndpoint = ConfigurationValues.FirstNonEmpty(
            config["OpenTelemetry:OtlpEndpoint"],
            config["OTEL_EXPORTER_OTLP_ENDPOINT"]);

        var serviceName = ConfigurationValues.FirstNonEmpty(
            config["OpenTelemetry:ServiceName"],
            LuminaPathDiagnostics.ServiceName) ?? LuminaPathDiagnostics.ServiceName;

        var otel = services.AddOpenTelemetry()
            .ConfigureResource(resource => resource.AddService(serviceName))
            .WithTracing(tracing =>
            {
                tracing
                    .AddSource(LuminaPathDiagnostics.ServiceName)
                    .AddAspNetCoreInstrumentation(options =>
                    {
                        options.RecordException = true;
                        options.Filter = httpContext =>
                            !httpContext.Request.Path.StartsWithSegments("/health");
                    })
                    .AddHttpClientInstrumentation(options => options.RecordException = true)
                    .AddNpgsql();

                if (!string.IsNullOrWhiteSpace(otlpEndpoint) && Uri.TryCreate(otlpEndpoint, UriKind.Absolute, out var endpointUri))
                {
                    tracing.AddOtlpExporter(exporter => exporter.Endpoint = endpointUri);
                }
            })
            .WithMetrics(metrics =>
            {
                metrics
                    .AddMeter(LuminaPathDiagnostics.ServiceName)
                    .AddAspNetCoreInstrumentation()
                    .AddHttpClientInstrumentation();

                if (!string.IsNullOrWhiteSpace(otlpEndpoint) && Uri.TryCreate(otlpEndpoint, UriKind.Absolute, out var endpointUri))
                {
                    metrics.AddOtlpExporter(exporter => exporter.Endpoint = endpointUri);
                }
            });

        _ = otel;
        return services;
    }
}
