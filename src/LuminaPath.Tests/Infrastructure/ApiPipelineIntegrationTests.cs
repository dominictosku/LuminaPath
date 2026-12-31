using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using LuminaPath.Api.Middleware;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Interfaces;
using LuminaPath.Core.Models;
using LuminaPath.Core.Models.Base;
using LuminaPath.Infrastructure;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.Accounts;
using LuminaPath.Infrastructure.Services.Integrations;
using LuminaPath.Infrastructure.Services.Media;
using LuminaPath.Infrastructure.Services.Settings;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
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
using Microsoft.Net.Http.Headers;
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
    public async Task PersistentLogin_RestoresSessionWithoutTrustingDeviceForTwoFactor()
    {
        // Use a built-in provider that can issue a test code without an authenticator app.
        await using var app = factory.WithWebHostBuilder(builder => builder.ConfigureServices(services =>
            services.Configure<IdentityOptions>(options =>
                options.Tokens.AuthenticatorTokenProvider = TokenOptions.DefaultEmailProvider)));
        await using var scope = app.Services.CreateAsyncScope();
        var users = scope.ServiceProvider.GetRequiredService<UserManager<LuminaUser>>();
        var email = $"mobile-{Guid.NewGuid():N}@example.com";
        const string password = "Test-password1!";
        var user = new LuminaUser { UserName = email, Email = email, EmailConfirmed = true };
        Assert.True((await users.CreateAsync(user, password)).Succeeded);
        Assert.True((await users.SetTwoFactorEnabledAsync(user, true)).Succeeded);
        var twoFactorCode = await users.GenerateTwoFactorTokenAsync(user, TokenOptions.DefaultEmailProvider);

        var options = new WebApplicationFactoryClientOptions { BaseAddress = new Uri("https://localhost") };
        using var client = app.CreateClient(options);
        client.DefaultRequestHeaders.Add(ApiClientHeaderMiddleware.HeaderName, ApiClientHeaderMiddleware.HeaderValue);
        const string loginUrl = "/api/login?useCookies=true&useSessionCookies=false";
        using var login = await client.PostAsJsonAsync(loginUrl, new { email, password, twoFactorCode });
        Assert.Equal(HttpStatusCode.OK, login.StatusCode);
        var cookies = SetCookieHeaderValue.ParseList(login.Headers.GetValues("Set-Cookie").ToList());
        var persistent = Assert.Single(cookies, cookie => cookie.Expires > DateTimeOffset.UtcNow);
        Assert.True(persistent.HttpOnly);

        using var reopened = app.CreateClient(options);
        reopened.DefaultRequestHeaders.Add("Cookie", $"{persistent.Name}={persistent.Value}");
        using var info = await reopened.GetAsync("/api/manage/info");
        Assert.Equal(HttpStatusCode.OK, info.StatusCode);
        using var logout = await client.PostAsJsonAsync("/api/logout", new { });
        Assert.Equal(HttpStatusCode.OK, logout.StatusCode);
        using var nextLogin = await client.PostAsJsonAsync(loginUrl, new { email, password });
        Assert.Equal(HttpStatusCode.Unauthorized, nextLogin.StatusCode);
        Assert.Contains("RequiresTwoFactor", await nextLogin.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task BlazorMediaPages_FilterBeforePagingAndShowFullLibraryTotals()
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var services = scope.ServiceProvider;
        var users = services.GetRequiredService<UserManager<LuminaUser>>();
        var email = $"paging-{Guid.NewGuid():N}@example.com";
        var user = new LuminaUser { UserName = email, Email = email };
        Assert.True((await users.CreateAsync(user)).Succeeded);
        var db = services.GetRequiredService<LuminaPathDbContext>();
        var prefix = $"Page-{Guid.NewGuid():N}";
        for (var i = 1; i <= 101; i++)
        {
            db.MyGames.Add(new MyGame
            {
                Game = new Game { Name = $"{prefix}-{i:000}" },
                LuminaUserId = user.Id,
                TimeSpend = 1
            });
        }
        await db.SaveChangesAsync();
        using var client = await AuthenticatedClientAsync(factory, services, user);
        foreach (var route in new[] { "library", "catalog" })
        {
            var grid = WebUtility.HtmlDecode(await client.GetStringAsync($"/{route}?q={prefix}"));
            Assert.Equal(48, grid.Split("media-card tilt").Length - 1);
            Assert.Contains("1–48 of 101", grid);
            Assert.Contains("Page 3", grid);
            Assert.Contains("Go to page", grid);
            if (route == "library") Assert.Contains("101h", grid);

            var table = await client.GetStringAsync($"/{route}?view=table&q={prefix}-001");
            Assert.Equal(1, table.Split("media-table-row").Length - 1);
            Assert.Contains($"{prefix}-001", table);
            Assert.DoesNotContain("pagination-bar", table);

            var movies = await client.GetStringAsync($"/{route}?type=movies&q={prefix}");
            Assert.Contains("No titles match your filters", movies);
            Assert.Contains("Clear filters", movies);
            Assert.DoesNotContain("media-card tilt", movies);
            var legacy = route == "library" ? "MyGames" : "Games";
            var games = await client.GetStringAsync($"/Media/{legacy}?q={prefix}-001");
            Assert.Contains($"{prefix}-001", games);
            Assert.Contains("aria-pressed=\"true\"", games);
            Assert.Contains(route == "library" ? "Filter by status" : "Search catalog", games);
        }
        var emptyTab = await client.GetStringAsync("/library?type=movie");
        Assert.Contains("No movies in your library yet", emptyTab);
        Assert.DoesNotContain("Clear filters", emptyTab);
    }

    [Fact]
    public async Task CollectionAndReleaseAlerts_OnlyReturnTheCallersTopLevelEntries()
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var services = scope.ServiceProvider;
        var users = services.GetRequiredService<UserManager<LuminaUser>>();
        var email = $"alerts-{Guid.NewGuid():N}@example.com";
        var user = new LuminaUser { UserName = email, Email = email };
        Assert.True((await users.CreateAsync(user)).Succeeded);
        var db = services.GetRequiredService<LuminaPathDbContext>();
        var today = DateTime.UtcNow.Date;
        var prefix = Guid.NewGuid().ToString("N");
        void Add(string title, int days, int hours = 0, string? owner = null, int? parent = null)
        {
            db.MyGames.Add(new MyGame
            {
                LuminaUserId = owner ?? user.Id, TimeSpend = hours,
                Game = new Game { Name = prefix + title, ReleaseDate = today.AddDays(days), Playtime = 10, ParentGameId = parent }
            });
        }
        Add("Old", -4);
        Add("Recent", -3);
        Add("Started", -1, 1);
        Add("Today", 0);
        Add("Next", 7);
        Add("Late", 8);
        Add("Hidden", 1, owner: "another-user");
        Add("Child", 1, parent: 42);
        await db.SaveChangesAsync();
        using var client = await AuthenticatedClientAsync(factory, services, user);
        var stats = await client.GetFromJsonAsync<CollectionStats>("/api/library/collection/games");
        Assert.Equal(new CollectionStats(6, 0, 59, 6, 1, 6), stats);
        var alerts = await client.GetFromJsonAsync<ReleaseAlert[]>($"/api/library/release-alerts?today={today:O}");
        Assert.Equal([prefix + "Recent", prefix + "Today", prefix + "Next"], alerts!.Select(a => a.Name));
        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync("/api/library/collection/other")).StatusCode);
    }

    [Fact]
    public async Task BlazorOverviewAndStatistics_PrioritizeDueQuestsAndCountUndatedCompletions()
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var services = scope.ServiceProvider;
        var users = services.GetRequiredService<UserManager<LuminaUser>>();
        var email = $"overview-{Guid.NewGuid():N}@example.com";
        var user = new LuminaUser { UserName = email, Email = email };
        Assert.True((await users.CreateAsync(user)).Succeeded);
        var db = services.GetRequiredService<LuminaPathDbContext>();
        var today = DateTime.SpecifyKind(DateTime.Today, DateTimeKind.Utc);
        db.Quests.AddRange(
            new Quest { Title = "Inbox task", Priority = QuestPriority.High, LuminaUserId = user.Id },
            new Quest { Title = "Due task", DueDate = today, LuminaUserId = user.Id });
        db.MyGames.AddRange(
            new MyGame { Game = new Game { Name = "Undated" }, LuminaUserId = user.Id, Status = GameStatus.Completed },
            new MyGame { Game = new Game { Name = "Recent" }, LuminaUserId = user.Id, Status = GameStatus.StoryComplete, EndDate = today },
            new MyGame { Game = new Game { Name = "Older" }, LuminaUserId = user.Id, Status = GameStatus.Completed, EndDate = today.AddDays(-100) });
        await db.SaveChangesAsync();

        using var client = await AuthenticatedClientAsync(factory, services, user);
        var home = WebUtility.HtmlDecode(await client.GetStringAsync("/"));
        Assert.Contains("Due task", home);
        Assert.Contains("Inbox task", home);
        Assert.True(home.IndexOf("Due task", StringComparison.Ordinal) < home.IndexOf("Inbox task", StringComparison.Ordinal));
        var stats = WebUtility.HtmlDecode(await client.GetStringAsync("/statistics"));
        Assert.Matches(@"stat-value[^>]*>3</span>\s*<span [^>]*>Completed games", stats);
        Assert.Equal(12, System.Text.RegularExpressions.Regex.Count(stats, "class=\"week-row\""));
        Assert.Equal(11, System.Text.RegularExpressions.Regex.Count(stats, @"week-count[^>]*>0</span>"));
        Assert.Matches(@"0[.,]08 per week", stats);
    }

    [Fact]
    public async Task BlazorLibrary_RendersPriorityBadgesAndSortingInBothViews()
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var services = scope.ServiceProvider;
        var users = services.GetRequiredService<UserManager<LuminaUser>>();
        var email = $"priority-ui-{Guid.NewGuid():N}@example.com";
        var user = new LuminaUser { UserName = email, Email = email };
        Assert.True((await users.CreateAsync(user)).Succeeded);
        var db = services.GetRequiredService<LuminaPathDbContext>();
        db.MyGames.Add(new MyGame { Game = new Game { Name = "Alpha" }, LuminaUserId = user.Id, Priority = 1 });
        db.MyMovies.Add(new MyMovie { Movie = new Movie { Name = "Bravo" }, LuminaUserId = user.Id, Priority = 4 });
        db.MyAnimes.Add(new MyAnime { Anime = new Anime { Name = "Charlie" }, LuminaUserId = user.Id });
        await db.SaveChangesAsync();

        using var client = await AuthenticatedClientAsync(factory, services, user);
        foreach (var view in new[] { "grid", "table" })
        {
            var html = WebUtility.HtmlDecode(await client.GetStringAsync($"/library?view={view}"));
            Assert.Contains("Priority: highest first", html);
            Assert.Contains("Priority: lowest first", html);
            Assert.Contains("1 · Critical", html);
            Assert.Contains("4 · Low", html);
            Assert.Contains("Unset", html);
            Assert.Contains(view == "table" ? "media-table-row" : "media-card tilt", html);
        }
    }

    [Theory]
    [InlineData("Games", "gameId")]
    [InlineData("Movies", "movieId")]
    [InlineData("Animes", "animeId")]
    [InlineData("Series", "seriesId")]
    public async Task LibraryPriority_SortsAndFiltersBeforePagingAndPreservesOmittedValues(string kind, string foreignKey)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var services = scope.ServiceProvider;
        var users = services.GetRequiredService<UserManager<LuminaUser>>();
        var email = $"priority-{Guid.NewGuid():N}@example.com";
        var user = new LuminaUser { UserName = email, Email = email };
        Assert.True((await users.CreateAsync(user)).Succeeded);
        var db = services.GetRequiredService<LuminaPathDbContext>();
        using var client = await AuthenticatedClientAsync(factory, services, user);
        var personal = $"/api/My{kind}";
        var catalog = $"/api/{kind}?ownership=mine";
        var entryId = 0;
        var payload = new Dictionary<string, int>();
        foreach (var level in new[] { 0, 4, 2, 1 })
        {
            Media title = kind switch
            {
                "Games" => new Game(),
                "Movies" => new Movie(),
                "Animes" => new Anime(),
                _ => new Series()
            };
            title.Name = $"{kind} priority {level}";
            db.Add(title);
            await db.SaveChangesAsync();
            payload = new() { [foreignKey] = title.Id, ["priority"] = level };
            using var created = await client.PostAsJsonAsync(personal, payload);
            created.EnsureSuccessStatusCode();
            var item = await created.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal(level, item.GetProperty("priority").GetInt32());
            entryId = item.GetProperty("id").GetInt32();
        }

        // The same title can have different priorities for different owners.
        if (kind == "Games")
        {
            var other = new LuminaUser { UserName = $"other-{Guid.NewGuid():N}@example.com" };
            db.Users.Add(other);
            db.MyGames.Add(new MyGame { GameId = payload[foreignKey], LuminaUserId = other.Id, Priority = 3 });
            await db.SaveChangesAsync();
        }

        async Task<int[]> Priorities(string query)
        {
            var page = await client.GetFromJsonAsync<JsonElement>(catalog + query);
            return page.GetProperty("data").EnumerateArray()
                .Select(row => row.GetProperty($"my{kind}").GetProperty("priority").GetInt32()).ToArray();
        }

        Assert.Empty(await Priorities("&priorities=3"));
        Assert.Equal<int[]>([1, 2, 4, 0], await Priorities("&sortBy=priority-asc"));
        Assert.Equal<int[]>([4, 2, 1, 0], await Priorities("&sortBy=priority-desc"));
        Assert.Equal<int[]>([1, 0], await Priorities("&sortBy=priority-asc&priorities=0&priorities=1"));
        Assert.Equal<int[]>([0], await Priorities("&sortBy=priority-asc&priorities=0&priorities=1&paging.count=1&paging.pageIndex=2"));

        payload["id"] = entryId;
        payload.Remove("priority");
        payload["rating"] = 8;
        var url = $"{personal}/{entryId}";
        using var changed = await client.PutAsJsonAsync(url, payload);
        changed.EnsureSuccessStatusCode();
        Assert.Equal(1, (await changed.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("priority").GetInt32());
        payload["priority"] = 5;
        using var invalid = await client.PutAsJsonAsync(url, payload);
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
        payload["priority"] = 0;
        using var cleared = await client.PutAsJsonAsync(url, payload);
        cleared.EnsureSuccessStatusCode();
        Assert.Equal<int[]>([0, 0], await Priorities("&priorities=0"));
    }

    [Fact]
    public async Task ExcelLibrary_AuthenticatedDownloadPreviewsAndImportsAsMultipart()
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var services = scope.ServiceProvider;
        var users = services.GetRequiredService<UserManager<LuminaUser>>();
        var email = $"excel-{Guid.NewGuid():N}@example.com";
        var user = new LuminaUser { UserName = email, Email = email };
        Assert.True((await users.CreateAsync(user)).Succeeded);
        var db = services.GetRequiredService<LuminaPathDbContext>();
        db.MyGames.Add(new LuminaPath.Core.Models.MyGame
        {
            LuminaUserId = user.Id,
            Game = new LuminaPath.Core.Models.Game { Name = "HTTP round trip" }
        });
        await db.SaveChangesAsync();

        using var client = await AuthenticatedClientAsync(factory, services, user);
        using var download = await client.GetAsync("/api/export/library.xlsx");
        Assert.Equal(HttpStatusCode.OK, download.StatusCode);
        Assert.Equal("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", download.Content.Headers.ContentType?.MediaType);
        Assert.Equal("LuminaLibrary.xlsx", download.Content.Headers.ContentDisposition?.FileNameStar);
        var bytes = await download.Content.ReadAsByteArrayAsync();
        foreach (var action in new[] { "preview", "import" })
        {
            using var body = new MultipartFormDataContent { { new ByteArrayContent(bytes), "file", "Library.xlsx" } };
            using var response = await client.PostAsync($"/api/imports/excel/{action}", body);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            Assert.Equal(1, json.RootElement.GetProperty(action == "preview" ? "rowsDetected" : "rowsImported").GetInt32());
            Assert.Equal(1, json.RootElement.GetProperty("updatedLibraryItems").GetInt32());
            Assert.Equal(0, json.RootElement.GetProperty("errors").GetArrayLength());
        }
    }

    [Fact]
    public async Task PsnImport_UsesSavedAccountAndReportsOnlyPersistedGames()
    {
        var handler = new PsnHandler();
        using var app = factory.WithWebHostBuilder(builder => builder.ConfigureServices(services =>
            services.AddHttpClient<PSNService>().ConfigurePrimaryHttpMessageHandler(() => handler)));
        await using var scope = app.Services.CreateAsyncScope();
        var services = scope.ServiceProvider;
        var email = $"psn-{Guid.NewGuid():N}@example.com";
        var user = new LuminaUser { UserName = email, Email = email };
        Assert.True((await services.GetRequiredService<UserManager<LuminaUser>>().CreateAsync(user)).Succeeded);
        await services.GetRequiredService<ApplicationSettingsService>().SavePsnBearerTokenAsync("test-token");
        using var client = await AuthenticatedClientAsync(app, services, user);

        using var sync = await client.PostAsJsonAsync("/api/imports/psn/sync-profile", new { onlineId = "Player" });
        Assert.Equal(HttpStatusCode.OK, sync.StatusCode);
        var profile = await sync.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(137, profile.GetProperty("trophyLevel").GetInt32());
        Assert.Equal(4, profile.GetProperty("gold").GetInt32());

        using var preview = await client.PostAsync("/api/imports/psn/preview", null);
        Assert.Equal(HttpStatusCode.OK, preview.StatusCode);
        var rows = await preview.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, rows.GetProperty("createdMyGames").GetInt32());
        Assert.Equal(1, rows.GetProperty("duplicateRows").GetInt32());
        var db = services.GetRequiredService<LuminaPathDbContext>();
        Assert.False(await db.MyGames.AnyAsync(g => g.LuminaUserId == user.Id));

        using var import = await client.PostAsync("/api/imports/psn/import", null);
        Assert.Equal(HttpStatusCode.OK, import.StatusCode);
        var summary = await import.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, summary.GetProperty("importedCount").GetInt32());
        Assert.Equal(1, summary.GetProperty("errors").GetArrayLength());

        handler.Expired = true;
        using var denied = await client.PostAsync("/api/imports/psn/import", null);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, denied.StatusCode);
        using var failedLink = await client.PostAsJsonAsync("/api/imports/psn/sync-profile", new { onlineId = "Other" });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, failedLink.StatusCode);
        var saved = await db.Set<LuminaPath.Core.Models.ThirdParty.LuminaUserInfo>().AsNoTracking().SingleAsync(i => i.UserId == user.Id);
        Assert.Equal("Player", saved.PSNOnlineId);
        Assert.Equal(137, saved.PSNTrophyLevel);
        Assert.Single(await db.MyGames.Where(g => g.LuminaUserId == user.Id).ToListAsync());
    }

    private sealed class PsnHandler : HttpMessageHandler
    {
        public bool Expired { get; set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Assert.Equal("Bearer test-token", request.Headers.Authorization?.ToString());
            if (Expired) return Task.FromResult(new HttpResponseMessage(HttpStatusCode.Unauthorized));
            var payload = request.RequestUri!.AbsolutePath switch
            {
                "/userProfile/v1/users/Player/profile2" => """{"profile":{"accountId":"1234","onlineId":"Player"}}""",
                "/api/trophy/v1/users/1234/trophySummary" => """{"trophyLevel":"137","earnedTrophies":{"gold":4}}""",
                "/api/gamelist/v2/users/1234/titles" => """
                    {"titles":[{"titleId":"PPSA101","name":"Test Game","category":"ps5_native_game","playDuration":"PT2H"},
                               {"titleId":"PPSA101","name":"Duplicate Game","category":"ps5_native_game"}]}
                    """,
                _ => throw new InvalidOperationException("Unexpected PlayStation request")
            };
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(payload, System.Text.Encoding.UTF8, "application/json")
            });
        }
    }

    private static async Task<HttpClient> AuthenticatedClientAsync(
        WebApplicationFactory<Program> app, IServiceProvider services, LuminaUser user)
    {
        var principal = await services.GetRequiredService<IUserClaimsPrincipalFactory<LuminaUser>>().CreateAsync(user);
        var scheme = IdentityConstants.ApplicationScheme;
        var cookie = services.GetRequiredService<IOptionsMonitor<Microsoft.AspNetCore.Authentication.Cookies.CookieAuthenticationOptions>>().Get(scheme);
        var ticket = new Microsoft.AspNetCore.Authentication.AuthenticationTicket(principal, scheme);
        var client = app.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        client.DefaultRequestHeaders.Add("Cookie", $"{cookie.Cookie.Name}={cookie.TicketDataFormat.Protect(ticket)}");
        client.DefaultRequestHeaders.Add(ApiClientHeaderMiddleware.HeaderName, ApiClientHeaderMiddleware.HeaderValue);
        return client;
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
    public async Task CatalogEditor_CreatesAndLinksDlcThroughTheGamesApi()
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var services = scope.ServiceProvider;
        var users = services.GetRequiredService<UserManager<LuminaUser>>();
        var roles = services.GetRequiredService<RoleManager<IdentityRole>>();
        if (!await roles.RoleExistsAsync("Editor"))
            Assert.True((await roles.CreateAsync(new IdentityRole("Editor"))).Succeeded);

        var email = $"editor-{Guid.NewGuid():N}@example.com";
        var user = new LuminaUser { UserName = email, Email = email };
        Assert.True((await users.CreateAsync(user)).Succeeded);
        using var reader = await AuthenticatedClientAsync(factory, services, user);
        var link = new { expectedParentId = (int?)null, parentGameId = 1 };
        Assert.Equal(HttpStatusCode.Forbidden, (await reader.PutAsJsonAsync("/api/games/2/parent", link)).StatusCode);

        Assert.True((await users.AddToRoleAsync(user, "Editor")).Succeeded);
        using var client = await AuthenticatedClientAsync(factory, services, user);
        async Task<int> Create(string name, int? parentGameId = null)
        {
            using var response = await client.PostAsJsonAsync("/api/games", new { name, parentGameId });
            Assert.Equal(HttpStatusCode.Created, response.StatusCode);
            return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();
        }

        var parentId = await Create("DLC test base");
        var first = await Create("DLC test expansion", parentId);
        var second = await Create("DLC test bonus");
        using var linked = await client.PutAsJsonAsync($"/api/games/{second}/parent", link with { parentGameId = parentId });
        Assert.Equal(HttpStatusCode.NoContent, linked.StatusCode);
        var game = await client.GetFromJsonAsync<JsonElement>($"/api/games/{parentId}");
        Assert.Equal(new[] { first, second }, game.GetProperty("dlcs").EnumerateArray()
            .Select(dlc => dlc.GetProperty("id").GetInt32()).Order());
        using var unlinked = await client.PutAsJsonAsync($"/api/games/{second}/parent",
            new { expectedParentId = parentId, parentGameId = (int?)null });
        Assert.Equal(HttpStatusCode.NoContent, unlinked.StatusCode);
        var remaining = await client.GetFromJsonAsync<JsonElement[]>($"/api/games/{parentId}/dlcs");
        Assert.Equal(first, Assert.Single(remaining!).GetProperty("id").GetInt32());
    }

    [Fact]
    public async Task PrivilegedPolicy_RejectsAnExistingPrincipalAfterRoleRevocation()
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var users = scope.ServiceProvider.GetRequiredService<UserManager<LuminaUser>>();
        var roles = scope.ServiceProvider.GetRequiredService<RoleManager<IdentityRole>>();
        if (!await roles.RoleExistsAsync("Administrator"))
        {
            Assert.True((await roles.CreateAsync(new IdentityRole("Administrator"))).Succeeded);
        }

        var email = $"admin-{Guid.NewGuid():N}@example.com";
        var user = new LuminaUser { UserName = email, Email = email };
        Assert.True((await users.CreateAsync(user)).Succeeded);
        Assert.True((await users.AddToRoleAsync(user, "Administrator")).Succeeded);

        var principalFactory = scope.ServiceProvider.GetRequiredService<IUserClaimsPrincipalFactory<LuminaUser>>();
        var principal = await principalFactory.CreateAsync(user);
        var authorization = scope.ServiceProvider.GetRequiredService<IAuthorizationService>();
        Assert.True((await authorization.AuthorizeAsync(principal, AuthorizationPolicies.Administrators)).Succeeded);
        Assert.True((await authorization.AuthorizeAsync(principal, AuthorizationPolicies.CatalogEditors)).Succeeded);
        var previousStamp = await users.GetSecurityStampAsync(user);

        var userService = scope.ServiceProvider.GetRequiredService<LuminaUserService>();
        Assert.True((await userService.SetUserRole(user, null)).Succeeded);

        Assert.True(principal.IsInRole("Administrator"));
        Assert.NotEqual(previousStamp, await users.GetSecurityStampAsync(user));
        Assert.False((await authorization.AuthorizeAsync(principal, AuthorizationPolicies.Administrators)).Succeeded);
        Assert.False((await authorization.AuthorizeAsync(principal, AuthorizationPolicies.CatalogEditors)).Succeeded);
    }

    [Fact]
    public async Task RegisterConfirmation_UsesProductionApprovalMessageWithoutIssuingToken()
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var users = scope.ServiceProvider.GetRequiredService<UserManager<LuminaUser>>();
        var email = $"pending-{Guid.NewGuid():N}@example.com";
        Assert.True((await users.CreateAsync(new LuminaUser { UserName = email, Email = email, IsActive = false })).Succeeded);
        using var client = factory.CreateClient();

        using var response = await client.GetAsync($"/Account/RegisterConfirmation?email={Uri.EscapeDataString(email)}");
        var html = await response.Content.ReadAsStringAsync();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Contains("awaiting administrator approval", html);
        Assert.DoesNotContain("Click here to confirm your account", html);
        Assert.DoesNotContain("Account/ConfirmEmail", html);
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
