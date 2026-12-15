using LuminaPath.Core.Entities;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Interfaces;
using LuminaPath.Core.Mapping;
using LuminaPath.Core.Models;
using LuminaPath.Infrastructure;
using LuminaPath.Infrastructure.Services.Application.BackgroundJobs;
using LuminaPath.Infrastructure.Services.ModelServices;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Npgsql;
using Test.Utilities;
using Testcontainers.PostgreSql;

namespace LuminaPath.Tests.Integration;

/// <summary>
/// Real PostgreSQL integration tests powered by Testcontainers.PostgreSql.
/// Verifies EF Core migrations, TPH EpisodicMedia columns, composite unique indexes,
/// PostgreSQL xmin optimistic concurrency, ILike search translation, and
/// FOR UPDATE SKIP LOCKED background job leasing.
/// </summary>
[Trait("Category", "Integration")]
public sealed class PostgresTestcontainersIntegrationTests : IAsyncLifetime
{
    private PostgreSqlContainer? _container;
    private DbContextOptions<LuminaPathDbContext>? _options;
    private bool _dockerAvailable;
    private string? _dockerError;

    public async Task InitializeAsync()
    {
        try
        {
            _container = new PostgreSqlBuilder("postgres:16-alpine")
                .WithDatabase("luminapath_test")
                .WithUsername("luminapath")
                .WithPassword("luminapath")
                .Build();

            await _container.StartAsync();

            _options = new DbContextOptionsBuilder<LuminaPathDbContext>()
                .UseNpgsql(_container.GetConnectionString(), npgsql => npgsql.EnableRetryOnFailure())
                .Options;

            await using var db = new LuminaPathDbContext(_options);
            await db.Database.MigrateAsync();
            _dockerAvailable = true;
        }
        catch (Exception ex)
        {
            // Skip gracefully when running inside a sandbox or host without a Docker daemon.
            _dockerAvailable = false;
            _dockerError = ex.Message;
        }
    }

    public async Task DisposeAsync()
    {
        if (_container is not null)
        {
            await _container.DisposeAsync();
        }
    }

    /// <summary>
    /// Returns false (test becomes a no-op) when Docker is unavailable locally, but
    /// fails loudly when <c>LUMINAPATH_REQUIRE_DOCKER_TESTS=true</c> (set in CI) so the
    /// real-PostgreSQL coverage can never pass silently without actually running.
    /// </summary>
    private bool DockerAvailableOrRequired()
    {
        if (_dockerAvailable)
        {
            return true;
        }

        var required = string.Equals(
            Environment.GetEnvironmentVariable("LUMINAPATH_REQUIRE_DOCKER_TESTS"),
            "true",
            StringComparison.OrdinalIgnoreCase);
        Assert.False(required, $"Docker-backed PostgreSQL integration tests are required but Docker is unavailable: {_dockerError}");
        return false;
    }

    [Fact]
    public async Task Migrations_EpisodicMediaTph_AndCompositeMediaNameIndex_WorkOnRealPostgres()
    {
        if (!DockerAvailableOrRequired())
        {
            return;
        }

        await using (var db = new LuminaPathDbContext(_options!))
        {
            // Same title across different TPH discriminators must succeed.
            db.Games.Add(new Game { Name = "Dune", Description = "Strategy" });
            db.Movies.Add(new Movie { Name = "Dune", Description = "Sci-Fi", ExpectedWatchTimeMinutes = 155 });
            db.Animes.Add(new Anime { Name = "Frieren", EpisodeCount = 28, ExpectedWatchTimePerEpisodeMinutes = 24 });
            db.Series.Add(new Series { Name = "Andor", EpisodeCount = 12, ExpectedWatchTimePerEpisodeMinutes = 45 });
            await db.SaveChangesAsync();
        }

        // Duplicate (Discriminator, Name) must violate PostgreSQL unique index IX_Media_Discriminator_Name.
        await using (var dupDb = new LuminaPathDbContext(_options!))
        {
            dupDb.Games.Add(new Game { Name = "Dune" });
            var ex = await Assert.ThrowsAsync<DbUpdateException>(() => dupDb.SaveChangesAsync());
            var pgEx = Assert.IsType<PostgresException>(ex.InnerException);
            Assert.Equal(PostgresErrorCodes.UniqueViolation, pgEx.SqlState);
        }

        // Verify Series_EpisodeCount was dropped and Series uses the shared EpisodeCount column.
        await using var conn = new NpgsqlConnection(_container!.GetConnectionString());
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(
            """
            SELECT column_name FROM information_schema.columns
            WHERE table_name = 'Media' AND column_name LIKE 'Series_%'
            """,
            conn);
        var legacyCol = await cmd.ExecuteScalarAsync();
        Assert.Null(legacyCol);
    }

    [Fact]
    public async Task LibraryQueries_ReturnScopedTotalsAndOptionsBeyondOnePage()
    {
        if (!DockerAvailableOrRequired()) return;
        var today = DateTime.UtcNow.Date;
        await using (var db = new LuminaPathDbContext(_options!))
        {
            db.Users.Add(new LuminaPath.Infrastructure.Identity.LuminaUser { Id = "owner", UserName = "player" });
            for (var i = 0; i < 101; i++)
                db.MyGames.Add(new MyGame
                {
                    LuminaUserId = "owner", Priority = 1,
                    Game = new Game { Name = $"Game {i}", ReleaseDate = today.AddDays(i) },
                    Status = i == 100 ? GameStatus.Completed : GameStatus.Playing,
                });
            await db.SaveChangesAsync();
        }
        var service = new LibraryQueryService(new TestDbContextFactory(_options!));
        Assert.Equal(new LibrarySummary(101, 1, 100), await service.SummaryAsync("owner", default));
        Assert.Equal(new LibrarySummary(0, 0, 0), await service.SummaryAsync("other", default));
        Assert.Empty(await service.OptionsAsync("other", null, default));
        Assert.Single(await service.OptionsAsync("owner", "GAME 100", default));
        Assert.Single(await service.ReleasesAsync(today, today.AddDays(1), default));
        var reader = new LuminaPath.Features.Media.Services.CatalogReader(new TestDbContextFactory(_options!));
        var filter = new LuminaPath.Features.Media.Services.CatalogFilter("all", "mine", null, null, "", "", "", "recent");
        var last = await reader.ReadAsync("owner", filter, 3);
        Assert.Equal(5, last.Items.Count);
        Assert.All(last.Items, item => Assert.True(item.InLibrary));
        Assert.Empty((await reader.ReadAsync("other", filter, 1)).Items);
        Assert.Single((await reader.ReadAsync("owner", filter with { Search = "Game 100" }, 1)).Items);
    }

    [Fact]
    public async Task PostgresXmin_DetectsOptimisticConcurrencyConflict()
    {
        if (!DockerAvailableOrRequired())
        {
            return;
        }

        int gameId;
        await using (var seed = new LuminaPathDbContext(_options!))
        {
            var game = new Game { Name = $"Concurrency_{Guid.NewGuid():N}", Description = "v1" };
            seed.Games.Add(game);
            await seed.SaveChangesAsync();
            gameId = game.Id;
        }

        await using var ctx1 = new LuminaPathDbContext(_options!);
        await using var ctx2 = new LuminaPathDbContext(_options!);

        var g1 = await ctx1.Games.SingleAsync(g => g.Id == gameId);
        var g2 = await ctx2.Games.SingleAsync(g => g.Id == gameId);

        g1.Description = "v2";
        await ctx1.SaveChangesAsync();

        g2.Description = "v3";
        await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => ctx2.SaveChangesAsync());
    }

    [Fact]
    public async Task GameService_UsesPostgresILike_ForCaseInsensitiveTitleAndGenreSearch()
    {
        if (!DockerAvailableOrRequired())
        {
            return;
        }

        await using (var seed = new LuminaPathDbContext(_options!))
        {
            seed.Games.Add(new Game
            {
                Name = $"Hollow Knight {Guid.NewGuid():N}",
                Description = "Bug Kingdom",
                Genres = ["Metroidvania", "Indie"]
            });
            await seed.SaveChangesAsync();
        }

        var factory = new TestDbContextFactory(_options!);
        var docs = new DocumentService(factory, new Mock<IStorageService>().Object, NullLogger<DocumentService>.Instance);
        var service = new GameService(factory, docs, new ObjectMapper());

        var byTitle = await service.GetAndMapEntities<Game>(
            new MediaFilter { SearchString = "hollow knight", Paging = new Paging(1, 10) },
            [],
            userId: null);
        Assert.NotEmpty(byTitle);

        var byGenre = await service.GetAndMapEntities<Game>(
            new MediaFilter { SearchString = "METROIDVANIA", Paging = new Paging(1, 10) },
            [],
            userId: null);
        Assert.NotEmpty(byGenre);
    }

    [Fact]
    public async Task QueuedBackgroundJobService_ClaimsJobWithPostgresForUpdateSkipLocked()
    {
        if (!DockerAvailableOrRequired())
        {
            return;
        }

        int jobId;
        await using (var seed = new LuminaPathDbContext(_options!))
        {
            var job = new BackgroundJobRecord
            {
                JobType = "test.postgres.lease",
                DisplayName = "Lease Test",
                Status = BackgroundJobStatus.Pending
            };
            seed.BackgroundJobs.Add(job);
            await seed.SaveChangesAsync();
            jobId = job.Id;
        }

        var services = new ServiceCollection();
        services.AddSingleton<IDbContextFactory<LuminaPathDbContext>>(new TestDbContextFactory(_options!));
        services.AddSingleton<IBackgroundJobCancellationRegistry, BackgroundJobCancellationRegistry>();
        services.AddSingleton<IBackgroundJobRunner>(new TestJobRunner("test.postgres.lease", "ok-from-pg"));
        await using var provider = services.BuildServiceProvider();

        var worker = new QueuedBackgroundJobService(
            new BackgroundJobQueue(),
            provider.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<QueuedBackgroundJobService>.Instance);

        await worker.ProcessAsync(jobId, CancellationToken.None);

        await using var assertDb = new LuminaPathDbContext(_options!);
        var finished = await assertDb.BackgroundJobs.SingleAsync(j => j.Id == jobId);
        Assert.Equal(BackgroundJobStatus.Succeeded, finished.Status);
        Assert.Equal("ok-from-pg", finished.ResultMessage);
        Assert.Equal(1, finished.AttemptCount);
        Assert.Null(finished.LeaseExpiresAt);
    }

    private sealed class TestJobRunner(string jobType, string result) : IBackgroundJobRunner
    {
        public string JobType => jobType;
        public Task<string?> RunAsync(string? payload, CancellationToken cancellationToken) => Task.FromResult<string?>(result);
    }
}
