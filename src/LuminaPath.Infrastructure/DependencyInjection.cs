using LuminaPath.Infrastructure.Configuration;
using LuminaPath.Infrastructure.Diagnostics;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services;
using LuminaPath.Infrastructure.Services.AiChat;
using LuminaPath.Infrastructure.Services.Auditing;
using LuminaPath.Infrastructure.Services.Integrations;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace LuminaPath.Infrastructure
{
    public static class DependencyInjection
    {
        public static IServiceCollection AddInfrastructure(this IServiceCollection services, IConfiguration config)
        {
            services.AddHttpContextAccessor();
            services.AddSingleton(TimeProvider.System);
            services.AddAuditingServices();
            services.AddPersistence(config);
            services.AddLuminaIdentity(config);
            services.AddApplicationServices(config);
            services.AddThirdPartyIntegrations(config);
            services.AddAiChatServices(config);
            services.AddLuminaObservability(config);
            AddCache(services, config);
            services.AddHostedService<DeploymentConfigurationWarningService>();
            services.AddSingleton<LuminaPath.Core.Mapping.IObjectMapper, LuminaPath.Core.Mapping.ObjectMapper>();
            services.AddHealthChecks()
                .AddCheck<HealthChecks.DatabaseHealthCheck>("database", tags: ["ready"])
                .AddCheck<HealthChecks.DistributedCacheHealthCheck>("cache", tags: ["ready"])
                .AddCheck<HealthChecks.StorageHealthCheck>("storage", tags: ["ready"]);
            return services;
        }

        public static async Task MigrateDatabase(this WebApplication app)
        {
            using var serviceScope = app.Services.CreateScope();
            var services = serviceScope.ServiceProvider;
            var userManager = services.GetRequiredService<UserManager<LuminaUser>>();
            var roleManager = services.GetRequiredService<RoleManager<IdentityRole>>();
            var context = services.GetRequiredService<LuminaPathDbContext>();

            try
            {
                if (!context.Database.IsRelational())
                {
                    return;
                }

                context.Database.Migrate();
                await context.SeedDatabase(
                    userManager,
                    roleManager,
                    app.Configuration,
                    app.Logger,
                    requireConfiguredAdminCredentials: !app.Environment.IsDevelopment());
            }
            catch (Exception e)
            {
                app.Logger.LogCritical(e, "Database migration or seeding failed during startup.");
                throw;
            }
        }

        private static void AddCache(IServiceCollection services, IConfiguration config)
        {
            services.AddOptions<RedisOptions>()
                .Bind(config.GetSection(RedisOptions.SectionName))
                .PostConfigure(options => RedisOptions.ApplyFallbacks(options, config))
                .Validate(options => !options.Enabled || !string.IsNullOrWhiteSpace(options.InstanceName), "Redis instance name is required when Redis is enabled.")
                .ValidateOnStart();

            var redisOptions = RedisOptions.FromConfiguration(config);
            if (redisOptions.Enabled)
            {
                services.AddStackExchangeRedisCache(options =>
                {
                    options.Configuration = redisOptions.ConnectionString;
                    options.InstanceName = redisOptions.InstanceName;
                });
            }
            else
            {
                services.AddDistributedMemoryCache();
            }
        }
    }
}
