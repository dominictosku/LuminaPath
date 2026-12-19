using System.Net;
using System.Text.Json;
using LuminaPath.Core.Interfaces;
using LuminaPath.Infrastructure;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Distributed;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using Moq;

namespace LuminaPath.Tests.Infrastructure;

public sealed class OpenApiWebApplicationFactory : WebApplicationFactory<Program>
{
    private readonly string _databaseName = $"LuminaPath_OpenApi_{Guid.NewGuid():N}";

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment(Environments.Development);
        builder.UseSetting("ConnectionStrings:Default", "Host=localhost;Database=luminapath_test;Username=test;Password=test");
        builder.UseSetting("Database:RunMigrationsOnStartup", "false");
        builder.UseSetting("Https:Redirect", "false");
        builder.UseSetting("Storage:Provider", "FileSystem");
        builder.UseSetting("Cors:AllowedOrigins:0", "http://localhost:4200");

        builder.ConfigureServices(services =>
        {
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
            services.AddDbContextFactory<LuminaPathDbContext>(options => options.UseInMemoryDatabase(dbName));
            services.AddScoped(sp => sp.GetRequiredService<IDbContextFactory<LuminaPathDbContext>>().CreateDbContext());

            services.RemoveAll<IDistributedCache>();
            services.AddSingleton<IDistributedCache>(_ =>
                new MemoryDistributedCache(Options.Create(new MemoryDistributedCacheOptions())));

            services.RemoveAll<IStorageService>();
            services.AddSingleton(new Mock<IStorageService>().Object);
            services.RemoveAll<IHostedService>();
        });
    }
}

public sealed class OpenApiSchemaTests(OpenApiWebApplicationFactory factory)
    : IClassFixture<OpenApiWebApplicationFactory>
{
    [Fact]
    public async Task OpenApiV1Document_ContainsExpectedEndpointsAndMetadata()
    {
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            AllowAutoRedirect = false
        });

        using var response = await client.GetAsync("/openapi/v1.json");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);

        Assert.Equal("LuminaPath API", doc.RootElement.GetProperty("info").GetProperty("title").GetString());
        var paths = doc.RootElement.GetProperty("paths");
        Assert.True(paths.TryGetProperty("/api/Games", out _));
        Assert.True(paths.TryGetProperty("/api/library/summary", out _));
        Assert.True(paths.TryGetProperty("/api/library/collection/{kind}", out _));
        Assert.True(paths.TryGetProperty("/api/library/release-alerts", out _));
        Assert.True(paths.TryGetProperty("/api/library/game-options", out _));
        Assert.True(paths.TryGetProperty("/api/library/releases", out _));
        Assert.True(paths.TryGetProperty("/api/MyGames", out _));
        Assert.True(paths.TryGetProperty("/api/Quests/board", out _));
        Assert.True(paths.TryGetProperty("/api/imports/excel/preview", out _));
        Assert.True(paths.TryGetProperty("/api/imports/psn/status", out _));
        Assert.True(paths.TryGetProperty("/api/steam/status", out _));
        Assert.True(paths.TryGetProperty("/api/integrations/google/status", out _));

        // Optional schema export hook used by scripts/export-openapi.mjs
        var exportPath = Environment.GetEnvironmentVariable("LUMINAPATH_EXPORT_OPENAPI_PATH");
        if (!string.IsNullOrWhiteSpace(exportPath))
        {
            var dir = Path.GetDirectoryName(exportPath);
            if (!string.IsNullOrWhiteSpace(dir))
            {
                Directory.CreateDirectory(dir);
            }

            var formatted = JsonSerializer.Serialize(doc.RootElement, new JsonSerializerOptions { WriteIndented = true });
            await File.WriteAllTextAsync(exportPath, formatted + "\n");
        }
    }
}
