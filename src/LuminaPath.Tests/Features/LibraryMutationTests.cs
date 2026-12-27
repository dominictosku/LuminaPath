using LuminaPath.Components.Dialogs;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Mapping;
using LuminaPath.Core.Models;
using LuminaPath.Features.Media;
using LuminaPath.Features.Media.Models;
using LuminaPath.Infrastructure;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.ModelServices;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Moq;
using MudBlazor;
using Test.Utilities;

namespace LuminaPath.Tests.Features;

public sealed class LibraryMutationTests
{
    [Theory]
    [InlineData(2, 3, 5, 3, MediaStatus.Completed)]
    [InlineData(0, 12, 1, 1, MediaStatus.Watching)]
    [InlineData(4, null, 2, 6, MediaStatus.Watching)]
    public void EpisodeProgressMaintainsLimits(int current, int? total, int amount, int next, MediaStatus expected)
    {
        Assert.Equal((next, expected), EpisodeProgress.Advance(current, MediaStatus.Planned, total, amount));
    }

    [Theory]
    [InlineData("priority")]
    [InlineData("rating")]
    [InlineData("status")]
    [InlineData("session")]
    [InlineData("remove")]
    public async Task LibraryWriteConflict_LeavesTheDisplayedItemUnchanged(string action)
    {
        var interceptor = new RejectWritesInterceptor();
        var options = new DbContextOptionsBuilder<LuminaPathDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .AddInterceptors(interceptor)
            .Options;
        var user = new LuminaUser { Id = "viewer" };
        var movie = new MyMovie
        {
            LuminaUserId = user.Id,
            Movie = new Movie { Name = "Film" },
            Rating = 4,
            Status = MediaStatus.Planned,
            TimeSpend = 1,
            CurrentWatchTimeMinutes = 60
        };
        await using (var db = new LuminaPathDbContext(options))
        {
            db.MyMovies.Add(movie);
            await db.SaveChangesAsync();
        }

        interceptor.RejectWrites = true;
        var item = new UnifiedMediaItem
        {
            Kind = "movie",
            UserMediaId = movie.Id,
            Rating = 4,
            MediaStatus = MediaStatus.Planned,
            ManualHours = 1,
            CurrentWatchTimeMinutes = 60
        };
        var snackbar = new Mock<ISnackbar>();
        var confirmation = new Mock<IDialogReference>();
        confirmation.SetupGet(dialog => dialog.Result).Returns(Task.FromResult<DialogResult?>(DialogResult.Ok(true)));
        var dialogs = new Mock<IDialogService>();
        dialogs.Setup(service => service.ShowAsync<ConfirmationDialog>(
                It.IsAny<string>(), It.IsAny<DialogParameters>(), It.IsAny<DialogOptions>()))
            .ReturnsAsync(confirmation.Object);
        var service = new MyMovieService(new TestDbContextFactory(options), new ObjectMapper());
        var page = new TestLibraryPage(user, service, snackbar.Object, dialogs.Object);

        await page.ApplyAsync(action, item);

        Assert.Equal(0, item.Priority);
        Assert.Equal<short?>(4, item.Rating);
        Assert.Equal(MediaStatus.Planned, item.MediaStatus);
        Assert.Equal(1, item.ManualHours);
        Assert.Equal(60, item.CurrentWatchTimeMinutes);
        Assert.Equal(movie.Id, item.UserMediaId);
        Assert.Equal(0, page.RefreshCount);
        Assert.Contains(snackbar.Invocations, call => call.Arguments.Contains(Severity.Error));
        Assert.DoesNotContain(snackbar.Invocations, call => call.Arguments.Contains(Severity.Success));
    }

    [Fact]
    public async Task QuickPriorityUpdatesOnlyTheOwnersPriorityAndSupportsUnset()
    {
        var options = new DbContextOptionsBuilder<LuminaPathDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        var owner = new LuminaUser { Id = "owner" };
        var game = new MyGame
        {
            Game = new Game { Name = "Title" }, LuminaUserId = owner.Id,
            Status = GameStatus.Playing, Priority = 3, Rating = 7, TimeSpend = 13
        };
        await using var db = new LuminaPathDbContext(options);
        db.MyGames.Add(game);
        await db.SaveChangesAsync();
        var service = new MyGameService(new TestDbContextFactory(options), new ObjectMapper());

        Assert.True((await service.UpdatePriorityAsync(game.Id, 2, new LuminaUser { Id = "other" })).IsError);
        Assert.True((await service.UpdatePriorityAsync(game.Id, 5, owner)).IsError);
        Assert.Equal(3, (await service.GetById(game.Id, owner.Id)).Priority);
        foreach (var priority in new[] { 1, 0 })
        {
            Assert.True((await service.UpdatePriorityAsync(game.Id, priority, owner)).IsSuccess);
            var saved = await service.GetById(game.Id, owner.Id);
            Assert.Equal(priority, saved.Priority);
            Assert.Equal(GameStatus.Playing, saved.Status);
            Assert.Equal<short?>(7, saved.Rating);
            Assert.Equal(13, saved.TimeSpend);
        }
    }

    private sealed class TestLibraryPage : UnifiedMediaPageBase
    {
        public TestLibraryPage(LuminaUser user, MyMovieService movies, ISnackbar snackbar, IDialogService dialogs)
        {
            User = user;
            UserId = user.Id;
            MyMovieService = movies;
            Snackbar = snackbar;
            DialogService = dialogs;
        }

        public int RefreshCount { get; private set; }

        public Task ApplyAsync(string action, UnifiedMediaItem item) => action switch
        {
            "priority" => HandleUpdatePriorityAsync((item, 1)),
            "rating" => HandleUpdateRatingAsync((item, 9)),
            "status" => HandleUpdateMediaStatusAsync((item, MediaStatus.Completed)),
            "session" => HandleLogSessionAsync((item, 1.5)),
            "remove" => HandleRemoveFromLibraryAsync(item),
            _ => throw new ArgumentOutOfRangeException(nameof(action))
        };

        protected override Task OnMediaDataMutatedAsync()
        {
            RefreshCount++;
            return Task.CompletedTask;
        }
    }

    private sealed class RejectWritesInterceptor : SaveChangesInterceptor
    {
        public bool RejectWrites { get; set; }

        public override ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            if (RejectWrites)
            {
                throw new DbUpdateConcurrencyException("Record changed during the update.");
            }

            return base.SavingChangesAsync(eventData, result, cancellationToken);
        }
    }
}
