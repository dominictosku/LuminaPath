using System.Reflection;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Models;
using LuminaPath.Core.Models.ThirdParty;
using LuminaPath.Features.Media;
using LuminaPath.Features.Media.Components;
using LuminaPath.Features.Media.Models;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace LuminaPath.Tests.Features;

public class MediaPresentationTests
{
    [Fact]
    public void ProgressReflectsRecordedHoursAndEpisodesWithoutInventingAMinimum()
    {
        var playing = new UnifiedMediaItem { UserMediaId = 1, GameStatus = GameStatus.Playing, Rating = 8 };
        var watching = new UnifiedMediaItem
        {
            Kind = "series", UserMediaId = 2, MediaStatus = MediaStatus.Watching,
            CurrentEpisode = 1, TotalEpisodes = 100
        };

        Assert.Equal(0, playing.ProgressPercent);
        Assert.Equal("—", playing.ProgressLabel);
        Assert.Equal("0h logged", playing.ProgressText);
        Assert.Equal("Ep 1/100", watching.ProgressText);
        Assert.Equal(1, watching.ProgressPercent);
    }

    [Theory]
    [InlineData(typeof(Library), "/library", "/Media/Library", "/Media/MyGames", "/Media/MyAnimes", "/Media/MyMovies", "/Media/MySeries")]
    [InlineData(typeof(Catalog), "/catalog", "/Media/Catalog", "/Media/Games", "/Media/Animes", "/Media/Movies", "/Media/Series")]
    [InlineData(typeof(LuminaPath.Features.Admin.Settings), "/Admin/Settings", "/settings")]
    public void AuthenticatedRoutesResolveToOnePage(Type page, params string[] routes)
    {
        Assert.NotEmpty(page.GetCustomAttributes<AuthorizeAttribute>());
        Assert.Empty(page.GetCustomAttributes<AllowAnonymousAttribute>());
        var registrations = page.Assembly.GetTypes()
            .SelectMany(type => type.GetCustomAttributes<RouteAttribute>().Select(route => (type, route.Template)))
            .ToLookup(pair => pair.Template, pair => pair.type, StringComparer.OrdinalIgnoreCase);
        foreach (var route in routes)
        {
            Assert.Equal(page, Assert.Single(registrations[route]));
        }
    }

    [Fact]
    public void AssetsDirectory_DoesNotContainHardcodedCopyrightImages()
    {
        var root = FindRepositoryRoot();
        var assetsDir = Path.Combine(root, "src", "LuminaPath", "wwwroot", "assets");
        if (Directory.Exists(assetsDir))
        {
            var files = Directory.GetFiles(assetsDir, "*.jpg");
            Assert.Empty(files);
        }
    }

    [Fact]
    public void UnifiedMediaItem_FromGame_PreservesStrictSeparationBetweenManualAndTrackedHours()
    {
        var game = new Game
        {
            Id = 1,
            Name = "Chrono Odyssey",
            Playtime = 80
        };

        var myGame = new MyGame
        {
            Id = 10,
            GameId = 1,
            Game = game,
            Status = GameStatus.Playing,
            TimeSpend = 14.5, // Manual logged hours
            MyGameInfo = new MyGameInfo
            {
                TrackedHours = 32.0 // Imported Steam/PSN hours
            }
        };

        var item = UnifiedMediaItem.FromGame(game, myGame);

        Assert.Equal(14.5, item.ManualHours);
        Assert.Equal(32.0, item.TrackedHours);
        Assert.Equal(46.5, item.TotalHours);
        Assert.Equal(80.0, item.EstimatedHours);
        Assert.Equal("14.5h", UnifiedMediaItem.FormatHours(item.ManualHours));
        Assert.Equal("32h", UnifiedMediaItem.FormatHours(item.TrackedHours));
        Assert.Equal("46.5h", UnifiedMediaItem.FormatHours(item.TotalHours));
    }

    [Fact]
    public void UnifiedMediaItem_ResolveCoverUrl_UsesUploadedDocumentOrFallbackPlaceholder()
    {
        // 1. With uploaded document image URL
        var gameWithDoc = new Game
        {
            Id = 1,
            Name = "Baldur's Gate 3",
            Image = new MediaDocument { StorageName = "guid_cover.jpg" }
        };
        var itemWithDoc = UnifiedMediaItem.FromGame(gameWithDoc);
        Assert.Equal("/api/files/guid_cover.jpg", itemWithDoc.CoverUrl);

        // 2. Without document image -> fallback placeholder, never hardcoded /assets/*.jpg
        var gameWithoutDoc = new Game
        {
            Id = 2,
            Name = "Expedition 33"
        };
        var itemWithoutDoc = UnifiedMediaItem.FromGame(gameWithoutDoc);
        Assert.Equal("/Images/Placeholder.png", itemWithoutDoc.CoverUrl);
        Assert.DoesNotContain("expedition", itemWithoutDoc.CoverUrl, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("baldur", itemWithoutDoc.CoverUrl, StringComparison.OrdinalIgnoreCase);

        // 3. Absolute HTTP URL
        var externalUrl = UnifiedMediaItem.ResolveCoverUrl("https://example.com/artwork.webp");
        Assert.Equal("https://example.com/artwork.webp", externalUrl);
    }

    [Fact]
    public void UnifiedMediaItem_ProgressCalculations_AreAccurateForDifferentMediaTypes()
    {
        // Game with playtime estimate
        var game = new Game { Id = 1, Name = "RPG", Playtime = 100 };
        var myGame = new MyGame { Id = 1, GameId = 1, Game = game, Status = GameStatus.Playing, TimeSpend = 25 };
        var gameItem = UnifiedMediaItem.FromGame(game, myGame);
        Assert.Equal(25, gameItem.ProgressPercent);

        // Completed game is always 100%
        gameItem.GameStatus = GameStatus.Completed;
        Assert.Equal(100, gameItem.ProgressPercent);

        // Series with episodes
        var series = new Core.Models.Series { Id = 2, Name = "Show", EpisodeCount = 20 };
        var mySeries = new Core.Models.MySeries { Id = 2, SeriesId = 2, Series = series, CurrentEpisode = 10, Status = MediaStatus.Watching };
        var seriesItem = UnifiedMediaItem.FromSeries(series, mySeries);
        Assert.Equal(50, seriesItem.ProgressPercent);

        // Anime with episodes
        var anime = new Anime { Id = 3, Name = "Animation", EpisodeCount = 24 };
        var myAnime = new MyAnime { Id = 3, AnimeId = 3, Anime = anime, CurrentEpisode = 12, Status = MediaStatus.Watching };
        var animeItem = UnifiedMediaItem.FromAnime(anime, myAnime);
        Assert.Equal(50, animeItem.ProgressPercent);

        // Movie with watch time minutes
        var movie = new Movie { Id = 4, Name = "Film", ExpectedWatchTimeMinutes = 120 };
        var myMovie = new MyMovie { Id = 4, MovieId = 4, Movie = movie, CurrentWatchTimeMinutes = 90, Status = MediaStatus.Watching };
        var movieItem = UnifiedMediaItem.FromMovie(movie, myMovie);
        Assert.Equal(75, movieItem.ProgressPercent);

        // Item not in library
        var catalogItem = UnifiedMediaItem.FromGame(game);
        Assert.Equal(0, catalogItem.ProgressPercent);
        Assert.False(catalogItem.InLibrary);
    }

    [Fact]
    public void UnifiedMediaItem_NormalizedStatus_MapsAccurately()
    {
        var game = new Game { Id = 1, Name = "Game" };
        var myGame = new MyGame { Id = 1, GameId = 1, Status = GameStatus.MainGame };
        var item = UnifiedMediaItem.FromGame(game, myGame);
        Assert.Equal("main-game", item.NormalizedStatus);
        Assert.True(item.IsActiveJourney);

        item.GameStatus = GameStatus.OnHold;
        Assert.Equal("backlog", item.NormalizedStatus);

        item.GameStatus = GameStatus.StoryComplete;
        Assert.Equal("completed", item.NormalizedStatus);
        Assert.True(item.IsCompleted);
    }

    [Fact]
    public void CatalogPage_DialogParameters_IncludeOnSubmitFileAndOnDeleteImage()
    {
        var source = ReadServerSource("Features", "Media", "Services", "CatalogDialogService.cs");

        Assert.Contains("{ x => x.OnSubmitFile", source);
        Assert.Contains("{ x => x.OnDeleteImage", source);
        Assert.Contains("HandleSubmitFileAsync", source);
        Assert.Contains("HandleDeleteImageAsync", source);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task MediaFilterBarOffersLayoutChoicesWhenEnabled(bool enabled)
    {
        var html = await RenderAsync<MediaFilterBar>(new()
        {
            [nameof(MediaFilterBar.Filter)] = new MediaBrowseFilter(),
            [nameof(MediaFilterBar.ViewMode)] = "table",
            [nameof(MediaFilterBar.ShowViewModeToggle)] = enabled,
            [nameof(MediaFilterBar.EnableAdvancedFilters)] = false,
        });

        Assert.Equal(enabled, html.Contains("View layout"));
        Assert.Equal(enabled, html.Contains("Table list"));
        Assert.Equal(enabled, html.Contains("Card grid"));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task MediaTableShowsProgressInLibraryAndAddActionInCatalog(bool library)
    {
        var html = await RenderAsync<MediaTable>(new()
        {
            [nameof(MediaTable.Items)] = new[] { new UnifiedMediaItem { Title = "Example" } },
            [nameof(MediaTable.IsLibrary)] = library,
        });

        Assert.Contains("Open details for Example", html);
        Assert.Equal(library, html.Contains("Progress / Time"));
        Assert.Equal(!library, html.Contains("Add Example to library"));
    }

    private static async Task<string> RenderAsync<T>(Dictionary<string, object?> parameters) where T : IComponent
    {
        await using var services = new ServiceCollection().AddLogging().BuildServiceProvider();
        await using var renderer = new HtmlRenderer(services, services.GetRequiredService<ILoggerFactory>());
        return await renderer.Dispatcher.InvokeAsync(async () =>
        {
            var view = await renderer.RenderComponentAsync<T>(ParameterView.FromDictionary(parameters));
            return view.ToHtmlString();
        });
    }

    private static string ReadServerSource(params string[] pathParts)
    {
        return File.ReadAllText(Path.Combine(FindRepositoryRoot(), "src", "LuminaPath", Path.Combine(pathParts)));
    }

    private static string FindRepositoryRoot()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null)
        {
            if (File.Exists(Path.Combine(directory.FullName, "src", "LuminaPath", "LuminaPath.csproj")))
            {
                return directory.FullName;
            }

            directory = directory.Parent;
        }

        throw new DirectoryNotFoundException("Could not locate the LuminaPath repository root.");
    }
}
