using System.Net;
using System.Net.Http.Json;
using LuminaPath.Core.Dtos;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Models;
using LuminaPath.Infrastructure;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.Imports;
using LuminaPath.Infrastructure.Services.Integrations;
using LuminaPath.Infrastructure.Services.Settings;
using LuminaPath.Tests.Utilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;
using static LuminaPath.Core.Entities.PSN.PSNTitles;

namespace LuminaPath.Tests.Services
{
    public class PsnImportServiceTests
    {
        [Fact]
        public async Task PreviewGames_MarksExistingPsnLibraryEntry_AsUnchangedWhenNothingDiffers_AndTracksExactFieldChanges()
        {
            var options = CreateOptions();
            var user = new LuminaUser { Id = "user-1", UserName = "test@example.com" };
            var firstPlayed = new DateTime(2025, 1, 10, 12, 0, 0, DateTimeKind.Utc);
            var lastPlayed = new DateTime(2025, 2, 15, 18, 30, 0, DateTimeKind.Utc);

            await using (var context = new LuminaPathDbContext(options))
            {
                context.Users.Add(user);
                var unchangedGame = new Game
                {
                    Name = "Astro Bot",
                    Source = "PSN",
                    Platforms = Platforms.Playstation5,
                    ExternalIds = [new MediaExternalId { Provider = ExternalMediaProvider.Psn, ExternalId = "NPWR-123" }]
                };
                context.Games.Add(unchangedGame);
                context.MyGames.Add(new MyGame
                {
                    Game = unchangedGame,
                    LuminaUserId = user.Id,
                    Status = GameStatus.Playing,
                    MyGameInfo = new()
                    {
                        FirstPlayed = firstPlayed,
                        LastPlayed = lastPlayed,
                        TrackedHours = 12.5
                    }
                });

                var updatedGame = new Game
                {
                    Name = "Elden Ring",
                    Source = "Manual",
                    Platforms = Platforms.Playstation4,
                    ExternalIds = []
                };
                context.Games.Add(updatedGame);
                context.MyGames.Add(new MyGame
                {
                    Game = updatedGame,
                    LuminaUserId = user.Id,
                    Status = GameStatus.Playing,
                    MyGameInfo = new()
                    {
                        FirstPlayed = firstPlayed,
                        LastPlayed = lastPlayed,
                        TrackedHours = 40
                    }
                });
                await context.SaveChangesAsync();
            }

            var service = CreateService(options);
            var preview = await service.PreviewGames(user,
            [
                new MyGameDto
                {
                    Game = new GamesNoIncludeDto
                    {
                        Name = "Astro Bot",
                        Source = "PSN",
                        Platforms = Platforms.Playstation5,
                        PsnId = "NPWR-123"
                    },
                    MyGameInfo = new()
                    {
                        FirstPlayed = firstPlayed,
                        LastPlayed = lastPlayed,
                        TrackedHours = 12.5
                    }
                },
                new MyGameDto
                {
                    Game = new GamesNoIncludeDto
                    {
                        Name = "Elden Ring",
                        Source = "PSN",
                        Platforms = Platforms.Playstation5,
                        PsnId = "PPSA-999"
                    },
                    MyGameInfo = new()
                    {
                        FirstPlayed = firstPlayed,
                        LastPlayed = lastPlayed.AddDays(2),
                        TrackedHours = 47.25
                    }
                },
                new MyGameDto
                {
                    Game = new GamesNoIncludeDto
                    {
                        Name = "Returnal",
                        Source = "PSN",
                        Platforms = Platforms.Playstation5,
                        PsnId = "PPSA-456"
                    },
                    MyGameInfo = new()
                    {
                        FirstPlayed = firstPlayed,
                        LastPlayed = lastPlayed,
                        TrackedHours = 8.5
                    }
                }
            ]);

            Assert.Equal(1, preview.CreatedMyGames);
            Assert.Equal(1, preview.UpdatedMyGames);
            Assert.Equal(1, preview.UnchangedRows);

            var unchangedRow = Assert.Single(preview.Rows, r => r.Name == "Astro Bot");
            Assert.Equal("Unchanged", unchangedRow.ChangeType);
            Assert.Equal("Astro Bot", unchangedRow.MatchedGameName);
            Assert.Empty(unchangedRow.Changes);

            var updatedRow = Assert.Single(preview.Rows, r => r.Name == "Elden Ring");
            Assert.Equal("Updated", updatedRow.ChangeType);
            Assert.Equal("Update", updatedRow.GameAction);
            Assert.Equal("Update", updatedRow.LibraryAction);
            Assert.Contains(updatedRow.Changes, c => c.Field == "Platforms" && c.PreviousValue == "PlayStation 4" && c.NewValue == "PlayStation 4, PlayStation 5");
            Assert.Contains(updatedRow.Changes, c => c.Field == "PSN ID" && c.PreviousValue is null && c.NewValue == "PPSA-999");
            Assert.Contains(updatedRow.Changes, c => c.Field == "Last played" && c.PreviousValue == "2025-02-15 18:30 UTC" && c.NewValue == "2025-02-17 18:30 UTC");
            Assert.Contains(updatedRow.Changes, c => c.Field == "Tracked hours" && c.PreviousValue == "40 h" && c.NewValue == "47.25 h");
            Assert.DoesNotContain(updatedRow.Changes, c => c.Field == "First played");
            Assert.DoesNotContain(updatedRow.Changes, c => c.Field == "Source");

            var newRow = Assert.Single(preview.Rows, r => r.Name == "Returnal");
            Assert.Equal("New", newRow.ChangeType);
            Assert.Equal("Create", newRow.GameAction);
            Assert.Equal("Create", newRow.LibraryAction);
            Assert.Contains(newRow.Changes, c => c.Field == "Title" && c.PreviousValue is null && c.NewValue == "Returnal");
            Assert.Contains(newRow.Changes, c => c.Field == "PSN ID" && c.NewValue == "PPSA-456");
            Assert.Contains(newRow.Changes, c => c.Field == "Status" && c.NewValue == "Planned");
            Assert.Contains(newRow.Changes, c => c.Field == "Tracked hours" && c.NewValue == "8.5 h");
        }

        [Fact]
        public async Task RepeatImport_MatchesByTitleIdAndPreservesUserProgressAndMissingPlaytime()
        {
            var options = CreateOptions();
            var user = new LuminaUser { Id = "owner" };
            var service = CreateService(options);
            var played = new DateTime(2025, 7, 9, 12, 34, 56, DateTimeKind.Utc);
            var title = new Title
            {
                Name = "Console game", Category = "ps5_native_game", TitleId = "PPSA123",
                FirstPlayedDateTime = played, LastPlayedDateTime = played, PlayDuration = "PT228H56M33S"
            };
            var initial = service.ConvertPSNTitles(new GameData { Titles = [title, title] });
            var preview = await service.PreviewGames(user, initial);
            Assert.Equal(1, preview.DuplicateRows);
            Assert.Equal(1, preview.CreatedMyGames);
            var imported = await service.ImportGames(user, initial);
            Assert.Equal(1, imported.RowsImported);
            Assert.Single(imported.Errors);

            await using (var db = new LuminaPathDbContext(options))
            {
                var saved = await db.MyGames.Include(g => g.Game).Include(g => g.MyGameInfo).SingleAsync();
                Assert.Equal(GameStatus.Planned, saved.Status);
                Assert.Equal(228.94, saved.MyGameInfo!.TrackedHours);
                saved.Game!.Source = "Manual";
                saved.Status = GameStatus.Completed;
                saved.Priority = 4;
                saved.Rating = 9;
                saved.PersonalNotes = "Keep me";
                saved.TimeSpend = 100;
                await db.SaveChangesAsync();
            }

            title.Name = "Localized game";
            title.FirstPlayedDateTime = null;
            title.LastPlayedDateTime = played.AddDays(1);
            title.PlayDuration = "invalid";
            var repeated = await service.ImportGames(user, service.ConvertPSNTitles(new GameData { Titles = [title] }));
            Assert.Empty(repeated.Errors);
            Assert.Equal(1, repeated.UpdatedMyGames);
            await using var check = new LuminaPathDbContext(options);
            var entry = await check.MyGames.Include(g => g.MyGameInfo).SingleAsync();
            Assert.Equal(GameStatus.Completed, entry.Status);
            Assert.Equal(4, entry.Priority);
            Assert.Equal((short)9, entry.Rating);
            Assert.Equal(100d, entry.TimeSpend);
            Assert.Equal("Keep me", entry.PersonalNotes);
            Assert.Equal(228.94, entry.MyGameInfo!.TrackedHours);
            Assert.Equal(played, entry.MyGameInfo.FirstPlayed);
            Assert.Equal(played.AddDays(1), entry.MyGameInfo.LastPlayed);
            Assert.Equal("PPSA123", (await check.MediaExternalIds.SingleAsync()).ExternalId);
            Assert.Equal("Manual", (await check.Games.SingleAsync()).Source);
        }

        [Fact]
        public async Task InvalidPsnRows_AreSkippedWithoutPreventingOtherTitlesFromSaving()
        {
            var options = CreateOptions();
            var service = CreateService(options);
            var user = new LuminaUser { Id = "owner" };
            var games = service.ConvertPSNTitles(new GameData { Titles = [
                new Title { Name = "Missing ID" },
                new Title { TitleId = "no-title", Category = "ps4_game" },
                new Title { Name = new string('a', 101), TitleId = "too-long" },
                new Title { Name = "Good title", TitleId = "PPSA42" }
            ] });
            var preview = await service.PreviewGames(user, games);
            Assert.Equal(3, preview.Errors.Count);
            var result = await service.ImportGames(user, games);
            Assert.Equal(preview.Errors, result.Errors);
            Assert.Equal(1, result.RowsImported);
            await using var db = new LuminaPathDbContext(options);
            Assert.Equal("Good title", (await db.Games.SingleAsync()).Name);
        }

        [Fact]
        public async Task LoadGames_FollowsServerOffsetsBeyondOldPageCapsAndHandlesPartialMetadata()
        {
            var page = 0;
            var service = CreateService(CreateOptions(), uri =>
            {
                Assert.Equal("/api/gamelist/v2/users/account/titles", uri.AbsolutePath);
                Assert.Equal($"?limit=200&offset={page * 7}", uri.Query);
                page++;
                return Json(new
                {
                    titles = new[] { new {
                        titleId = $"id-{page}", name = (string?)null, localizedName = $"Game {page}",
                        category = page switch { 1 => "ps4_game", 2 => "pspc_game", _ => (string?)null },
                        firstPlayedDateTime = (string?)null, playDuration = page == 1 ? "P1DT30M" : null
                    } },
                    totalItemCount = 12, nextOffset = page == 12 ? (int?)null : page * 7
                });
            });
            var titles = await service.LoadGamesAsync("account", "Bearer token");
            Assert.Equal(12, titles.Count);
            Assert.Equal("Game 1 PS4", titles[0].Game!.Name);
            Assert.Equal(24.5, titles[0].MyGameInfo!.TrackedHours);
            Assert.Equal(Platforms.PC, titles[1].Game!.Platforms);
            Assert.Equal((Platforms)0, titles[2].Game!.Platforms);
        }

        [Theory]
        [InlineData(401, "unauthorized")]
        [InlineData(403, "forbidden")]
        [InlineData(429, "rate limited")]
        [InlineData(500, "unavailable")]
        [InlineData(200, "broken json")]
        [InlineData(200, "{}")]
        [InlineData(200, "{\"titles\":null}")]
        [InlineData(200, "{\"titles\":[{}],\"nextOffset\":4}")]
        [InlineData(200, "{\"titles\":[],\"totalItemCount\":5}")]
        public async Task LoadGames_DoesNotReturnPartialResultsWhenALaterPageFails(int status, string body)
        {
            var service = CreateService(CreateOptions(), uri => uri.Query.EndsWith("offset=0", StringComparison.Ordinal)
                ? Json(new { titles = new[] { new { titleId = "a", name = "Game" } }, nextOffset = 4 })
                : new HttpResponseMessage((HttpStatusCode)status) { Content = new StringContent(body) });
            await Assert.ThrowsAsync<PsnRequestException>(() => service.LoadGamesAsync("user", "token"));
        }

        [Fact]
        public async Task LoadGames_PropagatesCancellationAndAcceptsAnEmptyLibrary()
        {
            var service = CreateService(CreateOptions(), _ => Json(new { titles = Array.Empty<object>() }));
            Assert.Empty(await service.LoadGamesAsync("account", "token"));
            using var cancellation = new CancellationTokenSource();
            cancellation.Cancel();
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
                service.LoadGamesAsync("account", "token", cancellation.Token));
        }

        [Fact]
        public async Task TrophySync_UsesCorrectPlatformAndLinksEarnedDlcTrophyWithoutGroupId()
        {
            var options = CreateOptions();
            var factory = new TestDbContextFactory(options);
            var settings = new ApplicationSettingsService(factory);
            await settings.SavePsnBearerTokenAsync("token");
            var user = new LuminaUser { Id = "owner", LuminaUserInfo = new() { PSNAccountId = "account" } };
            var service = CreateService(options, uri =>
            {
                if (uri.AbsolutePath.EndsWith("/trophyTitles", StringComparison.Ordinal))
                {
                    if (uri.Query == "?offset=0")
                        return Json(new { trophyTitles = new[] { new { trophyTitleName = "Unrelated" } }, nextOffset = 10 });
                    Assert.Equal("?offset=10", uri.Query);
                    return Json(new { trophyTitles = new[] { new { trophyTitleName = "Example", trophyTitlePlatform = "PS4",
                        npServiceName = "trophy", npCommunicationId = "NPWR00001_00" } } });
                }
                Assert.Contains("npServiceName=trophy", uri.Query);
                return uri.AbsolutePath.Contains("/users/", StringComparison.Ordinal)
                    ? Json(new { trophies = new[] { new { trophyId = 11, earned = true } } })
                    : Json(new { trophies = new[] { new { trophyId = 11, trophyGroupId = "001", trophyName = "Success" } } });
            });
            var games = service.ConvertPSNTitles(new GameData { Titles = [
                new Title { TitleId = "PPSA123", Name = "Example", Category = "ps5_native_game" },
                new Title { TitleId = "CUSA123", Name = "Example", Category = "ps4_game" }
            ] });
            Assert.Equal(2, (await service.ImportGames(user, games)).RowsImported);
            var sync = new AchievementSyncService(factory, Mock.Of<ISteamAchievementClient>(), service, settings,
                Mock.Of<ILogger<AchievementSyncService>>());
            Assert.Equal(1, (await sync.SyncPsnAsync(user)).UnlocksAdded);
            Assert.Equal(0, (await sync.SyncPsnAsync(user)).UnlocksAdded);
            await using var db = new LuminaPathDbContext(options);
            var unlock = await db.UserGameAchievements.Include(a => a.GameAchievement).ThenInclude(a => a!.Game).SingleAsync();
            Assert.Equal("Example PS4", unlock.GameAchievement!.Game!.Name);
            Assert.Equal("001:11", unlock.SourceAchievementId);
        }

        [Fact]
        public async Task TrophySync_OverlapsDownloadsAndReportsOnlyCommittedLibraryGames()
        {
            var options = CreateOptions();
            var fourStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var active = 0;
            var requests = 0;
            var (sync, user) = await CreateTrophySync(options, 6, async (uri, token) =>
            {
                if (uri.AbsolutePath.EndsWith("/trophyTitles", StringComparison.Ordinal))
                {
                    var titles = Enumerable.Range(1, 7)
                        .Select(i => new { npCommunicationId = $"set-{i}", trophyTitleName = $"Game {i}" })
                        .ToList();
                    titles.Add(titles[0]); // Duplicate page entry.
                    titles.Add(new { npCommunicationId = "bonus", trophyTitleName = "Game 1" });
                    return Json(new { trophyTitles = titles });
                }

                Interlocked.Increment(ref requests);
                var concurrent = Interlocked.Increment(ref active);
                Assert.InRange(concurrent, 1, 4);
                if (concurrent == 4) fourStarted.TrySetResult();
                await fourStarted.Task.WaitAsync(TimeSpan.FromSeconds(5), token);
                Interlocked.Decrement(ref active);
                return TrophyResponse(uri, uri.AbsolutePath.Contains("/bonus/", StringComparison.Ordinal) ? 2 : 1);
            });

            var progress = new List<PsnTrophyProgress>();
            var result = await sync.SyncPsnAsync(user, onProgress: async update =>
            {
                await using var db = new LuminaPathDbContext(options);
                var savedGames = await db.UserGameAchievements
                    .Select(unlock => unlock.GameAchievement!.GameId).Distinct().CountAsync();
                Assert.Equal(savedGames, update.CompletedGames);
                progress.Add(update);
            });

            Assert.Equal(Enumerable.Range(0, 7).Select(i => new PsnTrophyProgress(i, 6)), progress);
            Assert.Equal(6, result.GamesScanned);
            Assert.Equal(7, result.UnlocksAdded);
            Assert.Equal(14, requests);
        }

        [Fact]
        public Task TrophySync_LaterFailurePreservesSavedGameAndRetryDoesNotDuplicateUnlocks()
            => VerifyInterruptedTrophySyncAsync(CreateOptions());

        internal static async Task VerifyInterruptedTrophySyncAsync(DbContextOptions<LuminaPathDbContext> options)
        {
            var saved = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var fail = true;
            var (sync, user) = await CreateTrophySync(options, 2, async (uri, token) =>
            {
                if (uri.AbsolutePath.EndsWith("/trophyTitles", StringComparison.Ordinal))
                    return Json(new { trophyTitles = new[] {
                        new { npCommunicationId = "first", trophyTitleName = "Game 1" },
                        new { npCommunicationId = "second", trophyTitleName = "Game 2" }
                    } });

                if (fail && uri.AbsolutePath.Contains("/second/", StringComparison.Ordinal)
                         && uri.AbsolutePath.Contains("/users/", StringComparison.Ordinal))
                {
                    await saved.Task.WaitAsync(TimeSpan.FromSeconds(5), token);
                    return new HttpResponseMessage(HttpStatusCode.TooManyRequests);
                }
                return TrophyResponse(uri);
            });

            var progress = new List<PsnTrophyProgress>();
            var error = await Assert.ThrowsAsync<PsnRequestException>(() => sync.SyncPsnAsync(user, onProgress: update =>
            {
                progress.Add(update);
                if (update.CompletedGames == 1) saved.TrySetResult();
                return Task.CompletedTask;
            }));
            Assert.Equal(HttpStatusCode.TooManyRequests, error.StatusCode);
            Assert.Equal([new PsnTrophyProgress(0, 2), new PsnTrophyProgress(1, 2)], progress);
            await using var db = new LuminaPathDbContext(options);
            Assert.Equal("Game 1", await db.GameAchievements.Select(a => a.Game!.Name).SingleAsync());
            Assert.Single(await db.UserGameAchievements.ToListAsync());

            fail = false;
            var retry = await sync.SyncPsnAsync(user);
            Assert.Equal(1, retry.UnlocksAdded);
            Assert.Equal(2, await db.UserGameAchievements.CountAsync());
        }

        private static async Task<(AchievementSyncService, LuminaUser)> CreateTrophySync(
            DbContextOptions<LuminaPathDbContext> options, int games,
            Func<Uri, CancellationToken, Task<HttpResponseMessage>> respond)
        {
            var user = new LuminaUser { Id = "owner", LuminaUserInfo = new() { PSNAccountId = "account" } };
            var factory = new TestDbContextFactory(options);
            var settings = new ApplicationSettingsService(factory);
            await settings.SavePsnBearerTokenAsync("token");
            await using var db = factory.CreateDbContext();
            db.Users.Add(user);
            for (var i = 1; i <= games; i++)
                db.MyGames.Add(new MyGame { Game = new Game { Name = $"Game {i}" }, LuminaUserId = user.Id });
            await db.SaveChangesAsync();

            var client = CreateService(options, respond);
            return (new AchievementSyncService(factory, Mock.Of<ISteamAchievementClient>(), client, settings,
                Mock.Of<ILogger<AchievementSyncService>>()), user);
        }

        private static HttpResponseMessage TrophyResponse(Uri uri, int trophyId = 1) =>
            uri.AbsolutePath.Contains("/users/", StringComparison.Ordinal)
                ? Json(new { trophies = new[] { new { trophyId, earned = true } } })
                : Json(new { trophies = new[] { new { trophyId, trophyName = $"Success {trophyId}" } } });

        private static HttpResponseMessage Json(object body) => new(HttpStatusCode.OK) { Content = JsonContent.Create(body) };

        private static DbContextOptions<LuminaPathDbContext> CreateOptions()
        {
            return new DbContextOptionsBuilder<LuminaPathDbContext>()
                .UseInMemoryDatabase(Guid.NewGuid().ToString())
                .Options;
        }

        private static PSNService CreateService(DbContextOptions<LuminaPathDbContext> options, Func<Uri, HttpResponseMessage>? respond = null)
            => CreateService(options, (uri, _) => Task.FromResult(respond!(uri)));

        private static PSNService CreateService(DbContextOptions<LuminaPathDbContext> options, Func<Uri, CancellationToken, Task<HttpResponseMessage>> respond)
        {
            var dbContextFactory = new TestDbContextFactory(options);
            return new PSNService(
                new HttpClient(new Handler(respond)),
                new GameImportPipeline(dbContextFactory),
                Options.Create(new PsnOptions()),
                new Mock<ILogger<PSNService>>().Object);
        }

        private sealed class Handler(Func<Uri, CancellationToken, Task<HttpResponseMessage>> respond) : HttpMessageHandler
        {
            protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
            {
                token.ThrowIfCancellationRequested();
                Assert.Equal("Bearer token", request.Headers.Authorization?.ToString());
                return respond(request.RequestUri!, token);
            }
        }
    }
}
