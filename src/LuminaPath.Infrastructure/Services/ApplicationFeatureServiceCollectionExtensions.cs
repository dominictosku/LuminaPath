using LuminaPath.Infrastructure.Services.DatabaseBackups;
using LuminaPath.Infrastructure.Services.Imports;
using LuminaPath.Infrastructure.Services.Integrations;
using LuminaPath.Infrastructure.Services.Media;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace LuminaPath.Infrastructure.Services;

internal static class ApplicationFeatureServiceCollectionExtensions
{
    public static IServiceCollection AddApplicationFeatureServices(this IServiceCollection services, IConfiguration config)
    {
        services.AddOptions<DatabaseBackupOptions>()
            .Bind(config.GetSection(DatabaseBackupOptions.SectionName))
            .Validate(DatabaseBackupOptions.HasRequiredPaths, "DatabaseBackup:Directory and DatabaseBackup:PgDumpPath are required.")
            .Validate(DatabaseBackupOptions.HasValidFilePrefix, "DatabaseBackup:FilePrefix is required and cannot contain invalid file-name characters.")
            .Validate(
                options => options.MaxListedBackups is >= 1 and <= 500,
                "DatabaseBackup:MaxListedBackups must be between 1 and 500.")
            .ValidateOnStart();
        services.AddScoped<BrowseLibraryService>();
        services.AddScoped<MediaImportService>();
        services.AddScoped<NewsAggregationService>();
        services.AddScoped<GameMetadataRefreshService>();
        services.AddScoped<MetadataRefreshMaintenanceService>();
        services.AddScoped<IntegrationConnectionTestService>();
        services.AddScoped<DatabaseBackupService>();
        return services;
    }
}
