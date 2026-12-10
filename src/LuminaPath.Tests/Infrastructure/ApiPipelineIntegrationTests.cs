using System.Net;
using System.Text.Json;
using LuminaPath.Core.Interfaces;
using LuminaPath.Infrastructure;
using LuminaPath.Infrastructure.Middleware;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Distributed;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;

namespace LuminaPath.Tests.Infrastructure;

public sealed class LuminaPathWebApplicationFactory : WebApplicationFactory<Program>
{
    private readonly string _databaseName = $"LuminaPath_Integration_{Guid.NewGuid():N}";

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment(Environments.Production);
        builder.UseSetting("ConnectionStrings:Default", "Host=localhost;Database=luminapath_test;Username=test;Password=test");
        builder.UseSetting("ConnectionStrings:Redis", "localhost:6379");
        builder.UseSetting("Database:RunMigrationsOnStartup", "false");
        builder.UseSetting("Https:Redirect", "false");
        builder.UseSetting("Storage:Provider", "FileSystem");
        builder.UseSetting("Auth:RequireAdminApproval", "true");
        builder.UseSetting("Cors:AllowedOrigins:0", "http://localhost:4200");

        builder.ConfigureServices(services =>
        {
            // Swap PostgreSQL for an isolated in-memory DbContext factory so the
            // full HTTP middleware, auth, routing, and health-check pipeline runs
            // without requiring external services.
            var dbDescriptors = services
                .Where(d =>
                    d.ServiceType == typeof(IDbContextFactory<LuminaPathDbContext>)
                    || d.ServiceType == typeof(DbContextOptions<LuminaPathDbContext>)
                    || d.ServiceType == typeof(LuminaPathDbContext)
                    || (d.ServiceType.IsGenericType
                        && d.ServiceType.GenericTypeArguments.Contains(typeof(LuminaPathDbContext))))
                .ToList();
            foreach (var descriptor in dbDescriptors)
            {
                services.Remove(descriptor);
            }

            var dbName = _databaseName;
            services.AddDbContextFactory<LuminaPathDbContext>(options =>
                options.UseInMemoryDatabase(dbName));
            services.AddScoped(sp => sp.GetRequiredService<IDbContextFactory<LuminaPathDbContext>>().CreateDbContext());

            services.RemoveAll<IDistributedCache>();
            services.AddSingleton<IDistributedCache>(_ =>
                new MemoryDistributedCache(Options.Create(new MemoryDistributedCacheOptions())));

            var storage = new Mock<IStorageService>();
            services.RemoveAll<IStorageService>();
            services.AddSingleton(storage.Object);

            // Prevent background job schedulers / MCP child processes from spinning
            // up during short-lived HTTP pipeline tests.
            services.RemoveAll<IHostedService>();
        });
    }
}

public sealed class ApiPipelineIntegrationTests(LuminaPathWebApplicationFactory factory)
    : IClassFixture<LuminaPathWebApplicationFactory>
{
    [Theory]
    [InlineData("/health")]
    [InlineData("/health/live")]
    [InlineData("/health/ready")]
    public async Task HealthEndpoints_ReturnHealthyJson(string path)
    {
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            AllowAutoRedirect = false
        });

        using var response = await client.GetAsync(path);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var json = await response.Content.ReadAsStringAsync();
        using var document = JsonDocument.Parse(json);
        Assert.Equal("Healthy", document.RootElement.GetProperty("status").GetString());
    }

    [Fact]
    public async Task ErrorPage_IsAccessibleAnonymously_InProduction()
    {
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            AllowAutoRedirect = false
        });

        using var response = await client.GetAsync("/Error");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task ProtectedApiEndpoint_Unauthenticated_ReturnsProblemDetails401()
    {
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            AllowAutoRedirect = false
        });

        using var response = await client.GetAsync("/api/Games");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(StatusCodes.Status401Unauthorized, document.RootElement.GetProperty("status").GetInt32());
        Assert.Equal("Session expired, please login", document.RootElement.GetProperty("detail").GetString());
    }

    [Fact]
    public async Task UnsafeApiPost_WithoutClientHeader_ReturnsProblemDetails400()
    {
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            AllowAutoRedirect = false
        });

        using var response = await client.PostAsync("/api/Games", new StringContent("{}", System.Text.Encoding.UTF8, "application/json"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(StatusCodes.Status400BadRequest, document.RootElement.GetProperty("status").GetInt32());
    }

    [Fact]
    public async Task ApiExceptionHandler_WritesProblemDetailsForApiPaths_AndSkipsBrowserPaths()
    {
        ProblemDetailsContext? captured = null;
        var problemDetailsService = new Mock<IProblemDetailsService>();
        problemDetailsService
            .Setup(s => s.TryWriteAsync(It.IsAny<ProblemDetailsContext>()))
            .Callback<ProblemDetailsContext>(ctx => captured = ctx)
            .ReturnsAsync(true);

        var env = new Mock<IHostEnvironment>();
        env.SetupGet(e => e.EnvironmentName).Returns(Environments.Production);

        var handler = new ApiExceptionHandler(
            problemDetailsService.Object,
            env.Object,
            NullLogger<ApiExceptionHandler>.Instance);

        var apiContext = new DefaultHttpContext { TraceIdentifier = "trace-123" };
        apiContext.Request.Method = "GET";
        apiContext.Request.Path = "/api/Games";

        var handledApi = await handler.TryHandleAsync(apiContext, new InvalidOperationException("boom"), CancellationToken.None);
        Assert.True(handledApi);
        Assert.Equal(StatusCodes.Status500InternalServerError, apiContext.Response.StatusCode);
        Assert.NotNull(captured);
        Assert.Equal("trace-123", captured!.ProblemDetails.Extensions["traceId"]);
        Assert.DoesNotContain("boom", captured.ProblemDetails.Detail ?? string.Empty);

        var browserContext = new DefaultHttpContext();
        browserContext.Request.Method = "GET";
        browserContext.Request.Path = "/Admin/Overview";

        var handledBrowser = await handler.TryHandleAsync(browserContext, new InvalidOperationException("boom"), CancellationToken.None);
        Assert.False(handledBrowser);
    }
}
