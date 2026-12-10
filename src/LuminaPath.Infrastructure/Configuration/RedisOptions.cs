using Microsoft.Extensions.Configuration;

namespace LuminaPath.Infrastructure.Configuration;

public sealed class RedisOptions
{
    public const string SectionName = "Redis";

    public string ConnectionString { get; set; } = string.Empty;
    public string InstanceName { get; set; } = "LuminaPath:";
    public bool Enabled => !string.IsNullOrWhiteSpace(ConnectionString);

    internal static RedisOptions FromConfiguration(IConfiguration config)
    {
        var options = new RedisOptions();
        config.GetSection(SectionName).Bind(options);
        ApplyFallbacks(options, config);
        return options;
    }

    internal static void ApplyFallbacks(RedisOptions options, IConfiguration config)
    {
        options.ConnectionString = ConfigurationValues.FirstNonEmpty(
                config[$"{SectionName}:ConnectionString"],
                config.GetConnectionString("Redis"),
                options.ConnectionString)
            ?? string.Empty;

        options.InstanceName = ConfigurationValues.FirstNonEmpty(
                options.InstanceName,
                "LuminaPath:")
            ?? string.Empty;
    }
}
