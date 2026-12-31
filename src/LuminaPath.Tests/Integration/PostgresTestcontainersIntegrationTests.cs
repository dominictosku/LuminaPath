using LuminaPath.Core.Entities;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Interfaces;
using LuminaPath.Core.Mapping;
using LuminaPath.Core.Models;
using LuminaPath.Features.Media.Models;
using LuminaPath.Features.Media.Services;
using LuminaPath.Infrastructure;
using LuminaPath.Infrastructure.Services.BackgroundJobs;
using LuminaPath.Infrastructure.Services.Documents;
using LuminaPath.Infrastructure.Services.Media;
using LuminaPath.Tests.Utilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Npgsql;
using Testcontainers.PostgreSql;

namespace LuminaPath.Tests.Integration;

/// <summary>
/// Real PostgreSQL integration tests powered by Testcontainers.PostgreSql.
/// Verifies EF Core migrations, TPH EpisodicMedia columns, composite unique indexes,
/// PostgreSQL xmin optimistic concurrency, ILike search translation, and
/// FOR UPDATE SKIP LOCKED background job leasing.
/// </summary>
[Trait("Category", "Integration")]
public sealed class PostgresTestcontainersIntegrationTests(
    PostgresTestcontainersIntegrationTests.PostgresContainerFixture fixture)
    : IClassFixture<PostgresTestcontainersIntegrationTests.PostgresContainerFixture>, IAsyncLifetime
{
    private string? _databaseName;
    private string? _connectionString;
    private DbContextOptions<LuminaPathDbContext>? _options;

    private static bool IsDockerRequired() =>
        string.Equals(
            Environment.GetEnvironmentVariable("LUMINAPATH_REQUIRE_DOCKER_TESTS"),
            "true",
            StringComparison.OrdinalIgnoreCase);

    private static string? GetDockerSkipReason()
    {
        if (IsDockerRequired()) return null;
        try
        {
            if (DotNet.Testcontainers.Configurations.TestcontainersSettings.OS.DockerEndpointAuthConfig is null)
                return "Docker is unavailable.";
            return null;
        }
        catch (DotNet.Testcontainers.Builders.DockerUnavailableException ex)
        {
            return ex.Message;
        }
    }

    public sealed class PostgresContainerFixture : IAsyncLifetime
    {
        private PostgreSqlContainer? _container;
        public string? BaseConnectionString { get; private set; }

        public async Task InitializeAsync()
        {
            if (GetDockerSkipReason() is not null)
                return;

            _container = new PostgreSqlBuilder("postgres:17-alpine")
                .WithDatabase("luminapath_test")
                .WithUsername("luminapath")
                .WithPassword("luminapath")
                .Build();
            await _container.StartAsync();
            BaseConnectionString = _container.GetConnectionString();
        }

        public async Task DisposeAsync()
        {
            if (_container is not null)
                await _container.DisposeAsync();
        }
    }

    // xUnit 2 resolves skips at discovery time. Only an unavailable Docker
    // endpoint is optional locally. Container and migration failures must surface.
    private sealed class PostgresFactAttribute : FactAttribute
    {
        public PostgresFactAttribute()
        {
            var reason = GetDockerSkipReason();
            if (reason is not null)
                Skip = reason;
        }
    }

    public async Task InitializeAsync()
    {
        if (fixture.BaseConnectionString is null)
            return;

        _databaseName = $"luminapath_test_{Guid.NewGuid():N}";
        await using (var admin = new NpgsqlConnection(fixture.BaseConnectionString))
        {
            await admin.OpenAsync();
            await using var create = new NpgsqlCommand($"CREATE DATABASE \"{_databaseName}\"", admin);
            await create.ExecuteNonQueryAsync();
        }

        var builder = new NpgsqlConnectionStringBuilder(fixture.BaseConnectionString)
        {
            Database = _databaseName,
        };
        _connectionString = builder.ConnectionString;

        _options = new DbContextOptionsBuilder<LuminaPathDbContext>()
            .UseNpgsql(_connectionString, npgsql => npgsql.EnableRetryOnFailure())
            .Options;

        await using var db = new LuminaPathDbContext(_options);
        await db.Database.MigrateAsync();
    }

    public async Task DisposeAsync()
    {
        if (_connectionString is null || _databaseName is null || fixture.BaseConnectionString is null)
            return;

        NpgsqlConnection.ClearPool(new NpgsqlConnection(_connectionString));
        await using var admin = new NpgsqlConnection(fixture.BaseConnectionString);
        await admin.OpenAsync();
        await using var drop = new NpgsqlCommand($"DROP DATABASE IF EXISTS \"{_databaseName}\" WITH (FORCE)", admin);
        await drop.ExecuteNonQueryAsync();
    }

    [PostgresFact]
    public Task PsnTrophySync_CommitsEachGameAndRetriesWithoutDuplicateUnlocks()
        => LuminaPath.Tests.Services.PsnImportServiceTests.VerifyInterruptedTrophySyncAsync(_options!);

    [PostgresFact]
    public async Task Migrations_EpisodicMediaTph_AndCompositeMediaNameIndex_WorkOnRealPostgres()
    {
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
        await using var conn = new NpgsqlConnection(_connectionString!);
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

    [PostgresFact]
    public async Task ExcelLibrary_RoundTripsAcrossUsersWithSharedTitlesAndParentLinks()
    {
        var owner = new LuminaPath.Infrastructure.Identity.LuminaUser { Id = "owner", UserName = "owner" };
        var recipient = new LuminaPath.Infrastructure.Identity.LuminaUser { Id = "recipient", UserName = "recipient" };
        await using var db = new LuminaPathDbContext(_options!);
        db.Users.AddRange(owner, recipient);
        var parent = new Game { Name = "Parent" };
        db.MyGames.AddRange(
            new MyGame { Game = parent, LuminaUserId = owner.Id, PersonalNotes = "Notes" },
            new MyGame { Game = new Game { Name = "Expansion", ParentGame = parent }, LuminaUserId = owner.Id });
        db.MyMovies.Add(new MyMovie
        {
            Movie = new Movie
            {
                Name = "Parent",
                ExternalIds = [new MediaExternalId { Provider = ExternalMediaProvider.Tmdb, ExternalId = "3100" }]
            },
            LuminaUserId = owner.Id,
            Rating = 8
        });
        await db.SaveChangesAsync();

        var factory = new TestDbContextFactory(_options!);
        var service = new LuminaPath.Infrastructure.Services.Imports.ExcelService(factory,
            new LuminaPath.Infrastructure.Services.Imports.GameImportPipeline(factory));
        using var stream = new MemoryStream(await service.ExportLibraryWorkbookAsync(owner));
        // A missing owner forces a foreign key violation during the single save.
        var failed = await service.ImportLibraryWorkbookAsync(stream, new LuminaPath.Infrastructure.Identity.LuminaUser { Id = "missing" });
        Assert.Single(failed.Errors);
        Assert.Equal(0, failed.RowsImported);
        Assert.Equal(0, failed.CreatedLibraryItems);
        Assert.Equal(0, failed.UpdatedMedia);
        Assert.Equal(2, await db.MyGames.CountAsync());
        Assert.Equal(1, await db.MyMovies.CountAsync());

        var preview = await service.PreviewLibraryWorkbookAsync(stream, recipient);
        Assert.Equal(3, preview.CreatedLibraryItems);
        var result = await service.ImportLibraryWorkbookAsync(stream, recipient);
        Assert.Empty(result.Errors);
        Assert.Equal(3, result.CreatedLibraryItems);
        Assert.Equal(0, result.CreatedMedia);
        var repeated = await service.ImportLibraryWorkbookAsync(stream, recipient);
        Assert.Empty(repeated.Errors);
        Assert.Equal(3, repeated.UpdatedLibraryItems);
        Assert.Equal(4, await db.MyGames.CountAsync());
        Assert.Equal(2, await db.MyMovies.CountAsync());
        Assert.Equal(parent.Id, (await db.Games.AsNoTracking().SingleAsync(g => g.Name == "Expansion")).ParentGameId);
    }

    [PostgresFact]
    public async Task LibraryQueries_ReturnScopedTotalsAndOptionsBeyondOnePage()
    {
        var today = DateTime.UtcNow.Date;
        await using (var db = new LuminaPathDbContext(_options!))
        {
            db.Users.Add(new LuminaPath.Infrastructure.Identity.LuminaUser { Id = "owner", UserName = "player" });
            for (var i = 0; i < 101; i++)
                db.MyGames.Add(new MyGame
                {
                    LuminaUserId = "owner", Priority = 1,
                    Game = new Game { Name = $"Game {i}", ReleaseDate = today.AddDays(Math.Min(i, 1)) },
                    Status = i == 100 ? GameStatus.Completed : GameStatus.Playing,
                });
            await db.SaveChangesAsync();
        }
        var factory = new TestDbContextFactory(_options!);
        var games = new MyGameService(factory, new ObjectMapper());
        var firstPage = await games.GetAllPaginated("owner", new MediaFilter { Paging = new Paging(1, 50) });
        var secondPage = await games.GetAllPaginated("owner", new MediaFilter { Paging = new Paging(2, 50) });
        var ids = firstPage.Concat(secondPage).Select(item => item.Id).ToList();
        Assert.Equal(100, ids.Distinct().Count());
        Assert.Equal(ids.OrderBy(id => id), ids);

        var service = new LibraryQueryService(factory);
        Assert.Equal(new LibrarySummary(101, 1, 100), await service.SummaryAsync("owner", default));
        Assert.Equal(new CollectionStats(101, 100, null, 0, 0, 0), await service.CollectionAsync("owner", "games", default));
        Assert.Equal(new CollectionStats(0, 0, 0, 0, 0, 0), await service.CollectionAsync("other", "games", default));
        Assert.Equal(101, (await service.ReleaseAlertsAsync("owner", today, default)).Count);
        Assert.Empty(await service.ReleaseAlertsAsync("other", today, default));
        Assert.Equal(new LibrarySummary(0, 0, 0), await service.SummaryAsync("other", default));
        Assert.Empty(await service.OptionsAsync("other", null, default));
        Assert.Single(await service.OptionsAsync("owner", "GAME 100", default));
        Assert.Single(await service.ReleasesAsync(today, today.AddDays(1), default));
        var reader = new CatalogReader(factory);
        var filter = new MediaBrowseFilter { Ownership = "mine" };
        var last = await reader.ReadAsync("owner", filter, 3);
        Assert.Equal(5, last.Items.Count);
        Assert.Equal(101, last.Pagination.Total);
        Assert.Equal(3, last.Pagination.Count);
        Assert.All(last.Items, item => Assert.True(item.InLibrary));
        var beyondLast = await reader.ReadAsync("owner", filter with { Search = "Game" }, 999);
        Assert.Equal(3, beyondLast.Pagination.Number);
        Assert.Equal(last.Items.Select(i => i.MediaId), beyondLast.Items.Select(i => i.MediaId));
        Assert.Empty((await reader.ReadAsync("other", filter, 1)).Items);
        Assert.Single((await reader.ReadAsync("owner", filter with { Search = "Game 100" }, 1)).Items);

        var commands = 0;
        var measured = new DbContextOptionsBuilder<LuminaPathDbContext>(_options!)
            .LogTo(_ => commands++, [RelationalEventId.CommandExecuted]).Options;
        using var cache = new CatalogPageCache(new CatalogReader(new TestDbContextFactory(measured)),
            "owner", NullLogger.Instance, TimeProvider.System);
        var all = new MediaBrowseFilter();
        var first = await cache.ReadAsync(all, 1);
        Assert.Equal(2, commands); // Tab totals and one page of full cards.
        await cache.PrefetchAsync(first.Pagination);
        Assert.Equal(3, commands);
        var next = await cache.ReadAsync(all, 2);
        Assert.Empty(first.Items.Select(i => i.MediaId).Intersect(next.Items.Select(i => i.MediaId)));
        Assert.Same(first, await cache.ReadAsync(all, 1));
        Assert.Equal(3, commands); // Both navigations were served from memory.
        await cache.ReadAsync(all, 3);
        Assert.Equal(4, commands); // Direct jump reuses totals.
    }

    [PostgresFact]
    public async Task CatalogReader_FiltersMixedMediaAndOrdersByTheCurrentUsersDisplayedValues()
    {
        await using (var db = new LuminaPathDbContext(_options!))
        {
            foreach (var id in new[] { "owner", "other" })
                db.Users.Add(new LuminaPath.Infrastructure.Identity.LuminaUser { Id = id, UserName = id });
            var game = new Game
            {
                Name = "Quest", Description = "100%_complete", Genres = ["Action RPG"], Playtime = 12,
                Platforms = Platforms.Playstation5 | Platforms.PC, Source = "Steam",
                Dlcs = [new Game { Name = "Bonus" }]
            };
            db.MyGames.Add(new MyGame
            {
                Game = game, LuminaUserId = "owner", TimeSpend = 1, Rating = 5,
                MyGameInfo = new LuminaPath.Core.Models.ThirdParty.MyGameInfo { TrackedHours = 3 }
            });
            db.MyGames.Add(new MyGame { Game = game, LuminaUserId = "other", TimeSpend = 50, Rating = 10 });
            db.MyMovies.Add(new MyMovie
            {
                Movie = new Movie { Name = "Film", Source = "", ExpectedWatchTimeMinutes = 180 }, LuminaUserId = "owner",
                CurrentWatchTimeMinutes = 90, Rating = 9
            });
            db.MySeries.Add(new MySeries
            {
                Series = new Series { Name = "Show", ExpectedWatchTimePerEpisodeMinutes = 60, EpisodeCount = 6 },
                CurrentEpisode = 3, LuminaUserId = "owner", Rating = 7
            });
            db.MyAnimes.Add(new MyAnime
            {
                Anime = new Anime { Name = "Anime", ExpectedWatchTimePerEpisodeMinutes = 30, EpisodeCount = 7 },
                CurrentEpisode = 4, LuminaUserId = "owner", Rating = 8
            });
            db.Movies.Add(new Movie { Name = "100abcXcomplete" });
            await db.SaveChangesAsync();
        }

        var reader = new CatalogReader(new TestDbContextFactory(_options!));
        var queries = new LibraryQueryService(new TestDbContextFactory(_options!));
        Assert.Equal(new CollectionStats(1, 0, 8, 1, 1, 1), await queries.CollectionAsync("owner", "games", default));
        Assert.Equal(new CollectionStats(1, 0, 0, 0, 0, 0), await queries.CollectionAsync("other", "games", default));
        Assert.Equal(new CollectionStats(1, 0, 2, 1, 1, 1), await queries.CollectionAsync("owner", "movies", default));
        Assert.Equal(new CollectionStats(1, 0, 3, 1, 1, 1), await queries.CollectionAsync("owner", "series", default));
        Assert.Equal(new CollectionStats(1, 0, 2, 1, 1, 1), await queries.CollectionAsync("owner", "animes", default));
        var mine = new MediaBrowseFilter { Ownership = "mine" };
        var page = await reader.ReadAsync("owner", mine with { Sort = "hours" }, 1);
        Assert.Equal(5, page.Counts["all"]);
        Assert.Equal(1, page.Counts["game"]);
        Assert.Equal(1, page.Counts["dlc"]);
        Assert.Equal(1, Assert.Single(page.Items, item => item.Kind == "game").DlcCount);
        var dlcs = await reader.ReadAsync("owner", new MediaBrowseFilter { Kind = "dlc", Search = "quest" }, 1);
        var bonus = Assert.Single(dlcs.Items);
        Assert.Equal("Bonus", bonus.Title);
        Assert.Equal("Quest", bonus.ParentTitle);
        Assert.False(bonus.InLibrary);
        Assert.Equal([4d, 3d, 2d, 1.5d], page.Items.Select(i => i.TotalHours));
        var ratings = await reader.ReadAsync("owner", mine with { Sort = "rating" }, 1);
        Assert.Equal([9, 8, 7, 5], ratings.Items.Select(i => (int)i.Rating!));
        var other = await reader.ReadAsync("other", mine, 1);
        Assert.Equal(50, Assert.Single(other.Items).TotalHours);
        var free = await reader.ReadAsync("owner", mine with { Ownership = "unowned" }, 1);
        Assert.Equal("100abcXcomplete", Assert.Single(free.Items).Title);
        var search = new MediaBrowseFilter { Search = "100%_COMPLETE" };
        Assert.Equal("Quest", Assert.Single((await reader.ReadAsync("owner", search, 1)).Items).Title);
        var filters = mine with { Kind = "game", Search = "steam", Source = "station5", Genre = "rpg" };
        Assert.Equal("Quest", Assert.Single((await reader.ReadAsync("owner", filters, 1)).Items).Title);
        var movie = await reader.ReadAsync("owner", mine with { Source = "cinema" }, 1);
        Assert.Equal("Film", Assert.Single(movie.Items).Title);
    }

    [PostgresFact]
    public async Task PostgresXmin_DetectsOptimisticConcurrencyConflict()
    {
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

    [PostgresFact]
    public async Task GameService_UsesPostgresILike_ForCaseInsensitiveTitleAndGenreSearch()
    {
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

    [PostgresFact]
    public async Task QueuedBackgroundJobService_ClaimsJobWithPostgresForUpdateSkipLocked()
    {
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
