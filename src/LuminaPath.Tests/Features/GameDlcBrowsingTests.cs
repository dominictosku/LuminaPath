using LuminaPath.Core.Enums;
using LuminaPath.Core.Mapping;
using LuminaPath.Core.Models;
using LuminaPath.Features.Media.Models;
using LuminaPath.Features.Media.Services;
using LuminaPath.Infrastructure.Services.Media;
using LuminaPath.Tests.Utilities;

namespace LuminaPath.Tests.Features;

public sealed class GameDlcBrowsingTests
{
    private static async Task<TestDbContextFactory> SeedAsync()
    {
        var factory = new TestDbContextFactory(DbContext.TestDbContextOptions());
        await using var db = factory.CreateDbContext();
        var parent = new Game { Name = "Base" };
        var child = new Game { Name = "Expansion", ParentGame = parent };
        var other = new Game { Name = "Bonus", ParentGame = parent };
        db.MyGames.AddRange(
            new MyGame { Game = parent, LuminaUserId = "player", Status = GameStatus.Playing, TimeSpend = 4 },
            new MyGame { Game = child, LuminaUserId = "player", Status = GameStatus.Completed, TimeSpend = 2, Priority = 1 },
            new MyGame { Game = child, LuminaUserId = "other", Status = GameStatus.Planned },
            new MyGame { Game = other, LuminaUserId = "other", Status = GameStatus.Playing });
        db.Movies.Add(new Movie { Name = "Film" });
        await db.SaveChangesAsync();
        return factory;
    }

    [Fact]
    public async Task DiscoverSeparatesDlcsAndScopesTrackingToTheViewer()
    {
        var reader = new CatalogReader(await SeedAsync());
        var all = await reader.ReadAsync("player", new(), 1);
        Assert.Equal(2, all.Counts["all"]);
        Assert.Equal(1, all.Counts["game"]);
        Assert.Equal(2, all.Counts["dlc"]);
        Assert.Equal(2, all.Pagination.Total);
        Assert.DoesNotContain(all.Items, item => item.IsDlc);
        var game = Assert.Single(all.Items, item => item.Kind == "game");
        Assert.Equal(2, game.DlcCount);
        Assert.Equal(GameStatus.Playing, game.GameStatus);

        var filter = new MediaBrowseFilter { Kind = "dlc", Search = "base", Sort = "title" };
        var dlcs = await reader.ReadAsync("player", filter, 1, counts: all.Counts);
        Assert.Equal(["Bonus", "Expansion"], dlcs.Items.Select(item => item.Title));
        Assert.All(dlcs.Items, item =>
        {
            Assert.Equal("DLC", item.KindLabel);
            Assert.Equal("Base", item.ParentTitle);
            Assert.Equal("game", item.Kind);
        });
        Assert.False(dlcs.Items[0].InLibrary);
        Assert.Equal(GameStatus.Completed, dlcs.Items[1].GameStatus);
        var mine = await reader.ReadAsync("player", filter with { Ownership = "mine", Search = "expan" }, 1);
        Assert.Equal("Expansion", Assert.Single(mine.Items).Title);
        var unowned = await reader.ReadAsync("player", filter with { Ownership = "unowned", Search = "" }, 1);
        Assert.Equal("Bonus", Assert.Single(unowned.Items).Title);
    }

    [Fact]
    public async Task LibraryCountsBaseGamesOnceAndKeepsDlcsWithoutOwnedParentsAccessible()
    {
        var factory = await SeedAsync();
        var mapper = new ObjectMapper();
        Task<LibraryReader> Load(string user) => LibraryReader.LoadAsync(user,
            new MyGameService(factory, mapper), new MyMovieService(factory, mapper),
            new MySeriesService(factory, mapper), new MyAnimeService(factory, mapper), default);

        var library = await Load("player");
        var all = library.Read(new(), 1);
        Assert.Equal(1, all.Counts["all"]);
        Assert.Equal(1, all.Counts["game"]);
        Assert.Equal(1, all.Counts["dlc"]);
        Assert.Equal(1, Assert.Single(all.Items).DlcCount);
        Assert.Equal(4, library.ManualHours);
        Assert.Equal(0, library.Completed);
        var filter = new MediaBrowseFilter { Kind = "dlc", Search = "Base", Status = "completed", Priorities = [1] };
        var dlc = Assert.Single(library.Read(filter, 1).Items);
        Assert.Equal("Expansion", dlc.Title);
        Assert.Equal(2, library.ManualHours);
        Assert.Equal(1, library.Completed);
        Assert.Same(dlc, library.Find(dlc.MediaId));
        Assert.Empty(library.Read(filter with { Kind = "game" }, 1).Items);

        var other = await Load("other");
        Assert.Empty(other.Read(new(), 1).Items);
        var otherDlcs = other.Read(new() { Kind = "dlc" }, 1);
        Assert.Equal(2, otherDlcs.Pagination.Total);
        Assert.All(otherDlcs.Items, item => Assert.Equal("Base", item.ParentTitle));
    }
}
