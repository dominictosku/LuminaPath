using System.Security.Claims;
using LuminaPath.Api.Controllers;
using LuminaPath.Core.Dtos;
using LuminaPath.Core.Entities;
using LuminaPath.Core.Entities.Results;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Interfaces;
using LuminaPath.Core.Mapping;
using LuminaPath.Core.Models;
using LuminaPath.Core.Models.Base;
using LuminaPath.Core.Models.ThirdParty;
using LuminaPath.Infrastructure;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.Documents;
using LuminaPath.Infrastructure.Services.Media;
using LuminaPath.Infrastructure.Services.Quests;
using LuminaPath.Tests.Utilities;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace LuminaPath.Tests.Infrastructure;

public sealed class DomainModelAndConcurrencyRegressionTests
{
    [Fact]
    public void DbContextModel_ConsolidatesAnimeAndSeriesOntoEpisodicMedia_AndConfiguresXminConcurrencyTokens()
    {
        var options = LuminaPath.Tests.Utilities.DbContext.TestDbContextOptions();
        using var dbContext = new LuminaPathDbContext(options);

        var episodicType = dbContext.Model.FindEntityType(typeof(EpisodicMedia));
        var animeType = dbContext.Model.FindEntityType(typeof(Anime));
        var seriesType = dbContext.Model.FindEntityType(typeof(Series));

        Assert.NotNull(episodicType);
        Assert.Same(episodicType, animeType!.BaseType);
        Assert.Same(episodicType, seriesType!.BaseType);

        // Both properties must be declared once on EpisodicMedia rather than duplicated on Anime and Series.
        Assert.Same(episodicType, animeType.FindProperty(nameof(EpisodicMedia.EpisodeCount))!.DeclaringType);
        Assert.Same(episodicType, seriesType.FindProperty(nameof(EpisodicMedia.EpisodeCount))!.DeclaringType);
        Assert.Same(episodicType, animeType.FindProperty(nameof(EpisodicMedia.ExpectedWatchTimePerEpisodeMinutes))!.DeclaringType);
        Assert.Same(episodicType, seriesType.FindProperty(nameof(EpisodicMedia.ExpectedWatchTimePerEpisodeMinutes))!.DeclaringType);

        foreach (var entityType in new[]
                 {
                     typeof(Media),
                     typeof(MyGame),
                     typeof(MyAnime),
                     typeof(MyMovie),
                     typeof(MySeries),
                     typeof(Quest),
                     typeof(QuestProfile),
                     typeof(BackgroundJobRecord)
                 })
        {
            var meta = dbContext.Model.FindEntityType(entityType);
            Assert.NotNull(meta);
            var xmin = meta!.FindProperty("xmin");
            Assert.NotNull(xmin);
            Assert.Equal(typeof(uint), xmin!.ClrType);
            Assert.True(xmin.IsConcurrencyToken, $"{entityType.Name} must have xmin configured as a concurrency token.");
        }
    }

    [Fact]
    public async Task SeriesService_PutAsync_RecalculatesPersistedUserWatchTimesInSameUnitOfWork()
    {
        var options = LuminaPath.Tests.Utilities.DbContext.TestDbContextOptions();
        const string userId = "user-1";
        int seriesId;

        await using (var seed = new LuminaPathDbContext(options))
        {
            seed.Users.Add(new LuminaUser { Id = userId, UserName = "u@example.test", Email = "u@example.test" });
            var series = new Series
            {
                Name = "Andor",
                EpisodeCount = 12,
                ExpectedWatchTimePerEpisodeMinutes = 40
            };
            seed.Series.Add(series);
            seed.MySeries.Add(new MySeries
            {
                Series = series,
                LuminaUserId = userId,
                Status = MediaStatus.Watching,
                Priority = 2,
                CurrentEpisode = 6,
                CurrentWatchTimeMinutes = 240,
                TimeSpend = 4
            });
            await seed.SaveChangesAsync();
            seriesId = series.Id;
        }

        var factory = new TestDbContextFactory(options);
        var documentService = new DocumentService(factory, new Mock<IStorageService>().Object, NullLogger<DocumentService>.Instance);
        var service = new SeriesService(factory, documentService, new ObjectMapper());

        // Update via detached entity (without MySeries populated, matching REST PUT behavior).
        var result = await service.PutAsync(new Series
        {
            Id = seriesId,
            Name = "Andor",
            EpisodeCount = 12,
            ExpectedWatchTimePerEpisodeMinutes = 50
        });

        Assert.True(result.IsSuccess);

        await using var assertContext = new LuminaPathDbContext(options);
        var userEntry = await assertContext.MySeries.SingleAsync();
        Assert.Equal(300, userEntry.CurrentWatchTimeMinutes);
        Assert.Equal(5d, userEntry.TimeSpend);
    }

    [Fact]
    public async Task MyGameService_PutAsync_PreservesServerOwnedFieldsAndMyGameInfo()
    {
        var options = LuminaPath.Tests.Utilities.DbContext.TestDbContextOptions();
        const string userId = "owner-1";
        int gameId;
        int myGameId;

        await using (var seed = new LuminaPathDbContext(options))
        {
            seed.Users.Add(new LuminaUser { Id = userId, UserName = "owner@example.test", Email = "owner@example.test" });
            var game = new Game { Name = "Elden Ring" };
            seed.Games.Add(game);
            var myGame = new MyGame
            {
                Game = game,
                LuminaUserId = userId,
                Status = GameStatus.Playing,
                Priority = 1,
                MyGameInfo = new MyGameInfo
                {
                    TrackedHours = 84.5,
                    FirstPlayed = new DateTime(2025, 1, 1, 0, 0, 0, DateTimeKind.Utc),
                    LastPlayed = new DateTime(2025, 6, 1, 0, 0, 0, DateTimeKind.Utc)
                }
            };
            seed.MyGames.Add(myGame);
            await seed.SaveChangesAsync();
            gameId = game.Id;
            myGameId = myGame.Id;
        }

        var service = new MyGameService(new TestDbContextFactory(options), new ObjectMapper());

        // Attempt to tamper with LuminaUserId and omit MyGameInfo.
        var result = await service.PutAsync(
            new MyGame
            {
                Id = myGameId,
                GameId = gameId,
                LuminaUserId = "attacker-2",
                Status = GameStatus.Completed,
                Priority = 2,
                Rating = 10,
                MyGameInfo = null
            },
            new LuminaUser { Id = userId });

        Assert.True(result.IsSuccess);

        await using var assertContext = new LuminaPathDbContext(options);
        var updated = await assertContext.MyGames.Include(x => x.MyGameInfo).SingleAsync();
        Assert.Equal(userId, updated.LuminaUserId);
        Assert.Equal(GameStatus.Completed, updated.Status);
        Assert.Equal((short)10, updated.Rating);
        Assert.NotNull(updated.MyGameInfo);
        Assert.Equal(84.5, updated.MyGameInfo!.TrackedHours);
    }

    [Fact]
    public async Task MediaModelService_DeleteAsync_DeletesMediaAndDocumentThenCleansUpUnreferencedBlob()
    {
        var options = LuminaPath.Tests.Utilities.DbContext.TestDbContextOptions();
        int gameId;

        await using (var seed = new LuminaPathDbContext(options))
        {
            var game = new Game
            {
                Name = "Silksong",
                Image = new MediaDocument
                {
                    Name = "cover.png",
                    StorageName = "silksong-cover.png",
                    ContentType = "image/png"
                }
            };
            seed.Games.Add(game);
            await seed.SaveChangesAsync();
            gameId = game.Id;
        }

        var storage = new Mock<IStorageService>();
        storage.Setup(s => s.DeleteAsync("silksong-cover.png"))
            .ReturnsAsync(new BlobResponseDto { Error = false, Status = "Deleted" });

        var factory = new TestDbContextFactory(options);
        var documentService = new DocumentService(factory, storage.Object, NullLogger<DocumentService>.Instance);
        var service = new GameService(factory, documentService, new ObjectMapper());

        var deleteResult = await service.DeleteAsync(gameId);

        Assert.True(deleteResult.IsSuccess);
        storage.Verify(s => s.DeleteAsync("silksong-cover.png"), Times.Once);

        await using var assertContext = new LuminaPathDbContext(options);
        Assert.Empty(await assertContext.Games.ToListAsync());
        Assert.Empty(await assertContext.MediaDocuments.ToListAsync());
    }

    [Fact]
    public async Task GameService_Search_IsCaseInsensitive()
    {
        var options = LuminaPath.Tests.Utilities.DbContext.TestDbContextOptions();
        await using (var seed = new LuminaPathDbContext(options))
        {
            seed.Games.AddRange(
                new Game { Name = "Elden Ring", Description = "Open World RPG", Genres = ["Action RPG"] },
                new Game { Name = "Balatro", Description = "Poker Roguelike", Genres = ["Deckbuilder"] });
            await seed.SaveChangesAsync();
        }

        var factory = new TestDbContextFactory(options);
        var documentService = new DocumentService(factory, new Mock<IStorageService>().Object, NullLogger<DocumentService>.Instance);
        var service = new GameService(factory, documentService, new ObjectMapper());

        var page = await service.GetAndMapEntities<Game>(
            new MediaFilter { SearchString = "elden", Paging = new Paging(1, 10) },
            [],
            userId: null);

        var match = Assert.Single(page);
        Assert.Equal("Elden Ring", match.Name);

        var genrePage = await service.GetAndMapEntities<Game>(
            new MediaFilter { SearchString = "deckbuilder", Paging = new Paging(1, 10) },
            [],
            userId: null);
        Assert.Equal("Balatro", Assert.Single(genrePage).Name);

        var dropdown = await service.GetDropdownGames("BALATRO");
        var dropdownMatch = Assert.Single(dropdown);
        Assert.Equal("Balatro", dropdownMatch.Name);
    }

    [Fact]
    public async Task QuestsController_MapsValidationErrorsToBadRequest_AndMissingEntitiesToNotFound()
    {
        var options = LuminaPath.Tests.Utilities.DbContext.TestDbContextOptions();
        const string userId = "user-1";
        var factory = new TestDbContextFactory(options);
        var questService = new QuestService(factory);

        var created = await questService.CreateAsync(userId, new QuestCreateDto { Title = "Finish Raid" });
        var questId = created.Match(m => m.Quest!.Id, _ => throw new InvalidOperationException());

        var folderCreated = await new QuestFolderService(factory).CreateFolderAsync(userId, new QuestFolderCreateDto { Name = "Main" });
        var folderId = folderCreated.Match(f => f.Id, _ => throw new InvalidOperationException());

        var controller = CreateQuestsController(questService, factory, userId);

        // Validation failure on existing quest -> 400 BadRequest (not 404).
        var invalidUpdate = await controller.Update(questId, new QuestUpdateDto { Title = "   " });
        Assert.IsType<BadRequestObjectResult>(invalidUpdate.Result);

        // Missing quest -> 404 NotFound.
        var missingUpdate = await controller.Update(999999, new QuestUpdateDto { Title = "Updated" });
        Assert.IsType<NotFoundObjectResult>(missingUpdate.Result);

        // Validation failure on existing folder -> 400 BadRequest.
        var invalidFolderUpdate = await controller.UpdateFolder(folderId, new QuestFolderUpdateDto { Name = " " });
        Assert.IsType<BadRequestObjectResult>(invalidFolderUpdate.Result);

        // Missing folder -> 404 NotFound.
        var missingFolderUpdate = await controller.UpdateFolder(999999, new QuestFolderUpdateDto { Name = "Renamed" });
        Assert.IsType<NotFoundObjectResult>(missingFolderUpdate.Result);

        // Validation failure adding subtask -> 400 BadRequest.
        var invalidSubtask = await controller.AddSubtask(questId, new QuestSubtaskCreateDto { Title = "" });
        Assert.IsType<BadRequestObjectResult>(invalidSubtask.Result);

        // Missing quest adding subtask -> 404 NotFound.
        var missingSubtaskParent = await controller.AddSubtask(999999, new QuestSubtaskCreateDto { Title = "Step 1" });
        Assert.IsType<NotFoundObjectResult>(missingSubtaskParent.Result);
    }

    private static QuestsController CreateQuestsController(QuestService questService, TestDbContextFactory factory, string userId)
    {
        var userStore = new Mock<IUserStore<LuminaUser>>();
        var userManager = new UserManager<LuminaUser>(
            userStore.Object,
            null!,
            null!,
            null!,
            null!,
            null!,
            null!,
            null!,
            null!);

        return new QuestsController(questService, new QuestFolderService(factory), new QuestSubtaskService(factory, TimeProvider.System), userManager)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                    [
                        new Claim(ClaimTypes.NameIdentifier, userId)
                    ], "TestAuth"))
                }
            }
        };
    }
}
