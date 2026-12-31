using LuminaPath.Api.Controllers;
using LuminaPath.Core.Dtos;
using LuminaPath.Core.Entities;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Interfaces;
using LuminaPath.Core.Mapping;
using LuminaPath.Core.Models;
using LuminaPath.Infrastructure;
using LuminaPath.Infrastructure.Services.Documents;
using LuminaPath.Infrastructure.Services.Integrations;
using LuminaPath.Infrastructure.Services.Media;
using LuminaPath.Infrastructure.Services.Settings;
using LuminaPath.Tests.Utilities;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.Extensions.Caching.Distributed;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;

namespace LuminaPath.Tests.Controller
{
    public class GamesControllerTest
	{
		[Fact]
		public async Task GetAsync_GetAllGamesWithMyGames_WhenLoggedIn()
		{
			var dbOptions = Utilities.DbContext.TestDbContextOptions();
			using (var db = new LuminaPathDbContext(dbOptions))
			{
				// Arrange
				string[] names = new string[] {
					"Apex",
					"God of War"
				};
				var filter = new MediaFilter();
				var dbContextFactory = new Mock<IDbContextFactory<LuminaPathDbContext>>();
				dbContextFactory.Setup(f => f.CreateDbContextAsync(It.IsAny<CancellationToken>()))
					.ReturnsAsync(() => new LuminaPathDbContext(dbOptions));
				var azure = new Mock<IStorageService>().Object;
				var mapper = db.GetService<IObjectMapper>();
				var documentService = new DocumentService(dbContextFactory.Object, azure, new Mock<ILogger<DocumentService>>().Object);
				var gameService = new GameService(dbContextFactory.Object, documentService, mapper);
				var settingsService = new ApplicationSettingsService(dbContextFactory.Object);
				var cache = new MemoryDistributedCache(Options.Create(new MemoryDistributedCacheOptions()));
				var gameNewsService = new GameNewsService(
					new HttpClient(),
					dbContextFactory.Object,
					cache,
					settingsService,
					Options.Create(new GameNewsOptions()),
					new Mock<ILogger<GameNewsService>>().Object);
				var games = Seeding.SeedGames(names);
				db.Games.AddRange(games);
				await db.SaveChangesAsync();

				GamesController controller = new GamesController(gameService, mapper, new NewsAggregationService(gameNewsService));
				var expectedGames = await db.Games.ToListAsync();

				// Act
				var actualGames = await controller.Get(filter);
				var okResult = Assert.IsType<OkObjectResult>(actualGames.Result);
				var paginatedResult = Assert.IsType<PaginatedResult<GamesDto>>(okResult.Value);

				// Assert
				Assert.Equal(
					expectedGames.OrderBy(m => m.Id).Select(m => m.Id),
					paginatedResult.Data.OrderBy(g => g.Id).Select(g => g.Id));
			}
		}

		[Fact]
		public async Task GetAsync_IncludesTrackedHoursForLoggedInUsersLibrary()
		{
			var dbOptions = Utilities.DbContext.TestDbContextOptions();
			const string userId = "user-1";

			await using (var db = new LuminaPathDbContext(dbOptions))
			{
				db.Users.Add(new LuminaPath.Infrastructure.Identity.LuminaUser
				{
					Id = userId,
					UserName = "user-1@example.test",
					Email = "user-1@example.test"
				});
				var game = new Game { Name = "Control", Description = "Action", Playtime = 20 };
				db.Games.Add(game);
				db.MyGames.Add(new MyGame
				{
					Game = game,
					LuminaUserId = userId,
					Status = GameStatus.Playing,
					TimeSpend = 5,
					Priority = 1,
					MyGameInfo = new LuminaPath.Core.Models.ThirdParty.MyGameInfo
					{
						TrackedHours = 7.5
					}
				});
				await db.SaveChangesAsync();
			}

			await using (var db = new LuminaPathDbContext(dbOptions))
			{
				var dbContextFactory = new Mock<IDbContextFactory<LuminaPathDbContext>>();
				dbContextFactory.Setup(f => f.CreateDbContextAsync(It.IsAny<CancellationToken>()))
					.ReturnsAsync(() => new LuminaPathDbContext(dbOptions));
				var mapper = db.GetService<IObjectMapper>();
				var documentService = new DocumentService(
					dbContextFactory.Object,
					new Mock<IStorageService>().Object,
					new Mock<ILogger<DocumentService>>().Object);
				var gameNewsService = CreateGameNewsService(dbContextFactory.Object);
				var controller = new GamesController(
					new GameService(dbContextFactory.Object, documentService, mapper),
					mapper,
					new NewsAggregationService(gameNewsService))
				{
					ControllerContext = MockServices.ControllerContextWithUser(userId)
				};

				var filter = new MediaFilter { MyMedia = true };
				var actualGames = await controller.Get(filter);

				var okResult = Assert.IsType<OkObjectResult>(actualGames.Result);
				var paginatedResult = Assert.IsType<PaginatedResult<GamesDto>>(okResult.Value);
				var gameDto = Assert.Single(paginatedResult.Data);
				Assert.NotNull(gameDto.MyGames);
				Assert.Equal(5, gameDto.MyGames!.TimeSpend);
				Assert.Equal(7.5, gameDto.MyGames.MyGameInfo?.TrackedHours);
			}
		}

		[Fact]
		public async Task LinkAndUnlinkDlc_PreservesCatalogAndTrackingAndOnlyShowsCurrentUserStatus()
		{
			var options = Utilities.DbContext.TestDbContextOptions();
			var factory = new TestDbContextFactory(options);
			await using var db = new LuminaPathDbContext(options);
			var parent = new Game { Name = "Base" };
			var child = new Game
			{
				Name = "Expansion", Source = "Steam", Playtime = 12,
				Image = new MediaDocument { StorageName = "cover.jpg" }
			};
			db.Games.AddRange(parent, child);
			db.MyGames.AddRange(
				new MyGame { Game = child, LuminaUserId = "other", Status = GameStatus.Playing },
				new MyGame { Game = child, LuminaUserId = "owner", Status = GameStatus.OnHold });
			await db.SaveChangesAsync();

			var mapper = db.GetService<IObjectMapper>();
			var documents = new DocumentService(factory, Mock.Of<IStorageService>(), Mock.Of<ILogger<DocumentService>>());
			var service = new GameService(factory, documents, mapper);
			var controller = new GamesController(service, mapper, new NewsAggregationService(CreateGameNewsService(factory)))
			{
				ControllerContext = MockServices.ControllerContextWithUser("owner")
			};

			Assert.IsType<NoContentResult>(await controller.SetParent(child.Id, new(null, parent.Id)));
			Assert.IsType<ConflictObjectResult>(await controller.SetParent(child.Id, new(null, parent.Id)));
			var result = Assert.IsType<OkObjectResult>((await controller.GetById(parent.Id)).Result);
			var summary = Assert.Single(Assert.IsType<GamesDto>(result.Value).Dlcs!);
			Assert.Equal(child.Id, summary.Id);
			Assert.Equal("cover.jpg", summary.Image?.StorageName);
			Assert.Equal(GameStatus.OnHold, summary.LibraryStatus);
			Assert.Null(Assert.Single(await service.GetDlcsAsync(parent.Id, "visitor")).LibraryStatus);
			Assert.Equal(GameStatus.Playing, Assert.Single(await service.GetDlcsAsync(parent.Id, "other")).LibraryStatus);
			var candidates = new MediaFilter { SmartFilter = "dlc-candidates" };
			Assert.Empty(await service.GetAllPaginated(candidates, "owner"));
			Assert.True((await service.SetParentAsync(parent.Id, null, child.Id)).IsError);
			Assert.True((await service.PostAsync(new Game { Name = "Nested", ParentGameId = child.Id })).IsError);
			Assert.True((await service.SetParentAsync(parent.Id, null, parent.Id)).IsError);
			Assert.True((await service.SetParentAsync(parent.Id, null, int.MaxValue)).IsError);

			Assert.IsType<NoContentResult>(await controller.SetParent(child.Id, new(parent.Id, null)));
			Assert.Empty(await service.GetDlcsAsync(parent.Id, "owner"));
			Assert.Equal(2, (await service.GetAllPaginated(candidates, "owner")).Count);
			await db.Entry(child).ReloadAsync();
			Assert.Null(child.ParentGameId);
			Assert.Equal("Steam", child.Source);
			Assert.Equal(12, child.Playtime);
			Assert.Equal(2, await db.MyGames.CountAsync(x => x.GameId == child.Id));
		}

		private static GameNewsService CreateGameNewsService(IDbContextFactory<LuminaPathDbContext> dbContextFactory)
		{
			var settingsService = new ApplicationSettingsService(dbContextFactory);
			var cache = new MemoryDistributedCache(Options.Create(new MemoryDistributedCacheOptions()));
			return new GameNewsService(
				new HttpClient(),
				dbContextFactory,
				cache,
				settingsService,
				Options.Create(new GameNewsOptions()),
				new Mock<ILogger<GameNewsService>>().Object);
		}
	}
}
