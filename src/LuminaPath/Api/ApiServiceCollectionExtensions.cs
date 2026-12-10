using System.Reflection;
using FluentValidation;
using LuminaPath.Api.Controllers;
using LuminaPath.Api.Hubs;
using LuminaPath.Api.Middleware;
using LuminaPath.Api.RateLimiting;
using LuminaPath.Api.Validators;
using LuminaPath.Infrastructure;
using LuminaPath.Infrastructure.Configuration;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.Auditing;
using Microsoft.AspNetCore.Mvc.ModelBinding.Metadata;
using Microsoft.AspNetCore.SignalR;

namespace LuminaPath.Api;

public static class ApiServiceCollectionExtensions
{
    public const string MyAllowSpecificOrigins = "SPAConfig";

    public static IServiceCollection AddServer(this IServiceCollection services, IConfiguration? config = null)
    {
        if (config is not null)
        {
            AddCors(services, config);
        }

        services.AddLuminaPathRateLimiting();
        services.AddSignalR()
            .AddHubOptions<DirectMessageHub>(options =>
            {
                // Cap direct-message hub frames at 16 KB without shrinking
                // Blazor Server's default 32 KB circuit message limit.
                options.MaximumReceiveMessageSize = 16 * 1024;
            });
        services.AddSingleton<IUserIdProvider, UserIdProvider>();
        services.AddOpenApi("v1", options =>
        {
            options.AddDocumentTransformer((document, _, _) =>
            {
                document.Info.Title = "LuminaPath API";
                document.Info.Version = "v1";
                document.Info.Description = "LuminaPath personal media library, quests, scheduling, and social API.";
                return Task.CompletedTask;
            });
        });
        services.AddProblemDetails();
        services.AddExceptionHandler<ApiExceptionHandler>();
        services.AddValidatorsFromAssembly(Assembly.GetExecutingAssembly());

        services.AddEndpointsApiExplorer();
        services.AddAntiforgery();
        services.AddControllers(options =>
        {
            options.ModelMetadataDetailsProviders.Add(new SystemTextJsonValidationMetadataProvider());
            options.Filters.Add<FluentValidationActionFilter>();
        });

        return services;
    }

    public static async Task ConfigureApiPipeline(this WebApplication app)
    {
        // Forwarded headers MUST run first: every downstream check that
        // reads Request.Scheme / IsHttps / RemoteIpAddress (HTTPS
        // redirect, per-IP rate limiting, request logging) needs the
        // real client values rather than the proxy hop.
        app.UseForwardedHeaders(ForwardedHeadersConfiguration.Build(app.Configuration));

        app.UseMiddleware<AuthorizationStatusMiddleware>();

        // Defense-in-depth headers go BEFORE CORS / auth so they
        // apply to every response, including preflight 204s, the
        // SPA static bundle, and any 401/403/500 error path.
        app.UseSecurityHeaders(SecurityHeadersOptions.FromConfiguration(app.Configuration));

        app.UseCors(MyAllowSpecificOrigins);
        app.UseMiddleware<ApiClientHeaderMiddleware>();

        if (app.Configuration.GetValue("Https:Redirect", !app.Environment.IsDevelopment()))
        {
            app.UseHttpsRedirection();
        }

        if (app.Environment.IsDevelopment())
        {
            app.UseExceptionHandler(_ => { });
            app.MapOpenApi();
            app.UseSwaggerUI(options =>
            {
                options.SwaggerEndpoint("/openapi/v1.json", "LuminaPath Api");
            });
            await app.MigrateDatabase();
        }
        else
        {
            app.UseExceptionHandler("/Error", createScopeForErrors: true);
            if (app.Configuration.GetValue("Database:RunMigrationsOnStartup", false))
            {
                await app.MigrateDatabase();
            }

            app.UseHsts();
        }

        app.UseAuthentication();
        app.UseRateLimiter();
        app.UseMiddleware<IdentityEndpointAuditMiddleware>();
        app.UseAuthorization();
    }

    private static void AddCors(IServiceCollection services, IConfiguration config)
    {
        services.AddCors(options => options.AddPolicy(MyAllowSpecificOrigins, policy => policy
            .WithOrigins(config.GetCorsOrigins())
            .AllowAnyMethod()
            .AllowAnyHeader()
            .AllowCredentials()
            .WithExposedHeaders(
                LoginBlockedReason.ResponseHeaderName,
                "Content-Disposition",
                DataExportController.ExportFileNameHeader)));
    }
}
