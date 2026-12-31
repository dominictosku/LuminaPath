using LuminaPath.Components.Dialogs;
using LuminaPath.Core.Entities.Results;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Mapping;
using LuminaPath.Core.Models;
using LuminaPath.Features.Media;
using LuminaPath.Features.Media.Components;
using LuminaPath.Features.Media.Models;
using LuminaPath.Infrastructure;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.Media;
using LuminaPath.Tests.Utilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Moq;
using MudBlazor;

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

    [Fact]
    public async Task SaveFailureKeepsDraftOpenAndAllowsOneRetry()
    {
        var dialog = new Mock<IMudDialogInstance>();
        var attempt = new TaskCompletionSource<FailedResult?>();
        var calls = 0;
        var form = new TestForm(dialog.Object, _ => ++calls == 1 ? attempt.Task : Task.FromResult<FailedResult?>(null));
        var submit = form.Submit();
        await form.Submit();
        form.Cancel();
        Assert.Equal(1, calls);
        attempt.SetResult(FailedResult.Conflict("Already in your library."));
        await submit;
        Assert.Equal("Already in your library.", form.Error);
        Assert.Empty(dialog.Invocations);

        await form.Submit();
        await form.Submit();
        Assert.Equal(2, calls);
        Assert.Null(form.Error);
        dialog.Verify(instance => instance.Close(It.IsAny<DialogResult>()), Times.Once);
    }

    [Fact]
    public async Task MovieSession_PreservesPreviousWatchMinutesAndStartsWatching()
    {
        var options = new DbContextOptionsBuilder<LuminaPathDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        var user = new LuminaUser { Id = "viewer" };
        var movie = new MyMovie
        {
            LuminaUserId = user.Id, Movie = new Movie { Name = "Film" },
            Status = MediaStatus.Planned, TimeSpend = null, CurrentWatchTimeMinutes = 45
        };
        await using var db = new LuminaPathDbContext(options);
        db.MyMovies.Add(movie);
        await db.SaveChangesAsync();
        var service = new MyMovieService(new TestDbContextFactory(options), new ObjectMapper());
        var page = new TestLibraryPage(user, service, Mock.Of<ISnackbar>(), Mock.Of<IDialogService>());
        var item = UnifiedMediaItem.FromMyMovie(movie);

        await page.ApplyAsync("session", item);

        var saved = await service.GetById(movie.Id, user.Id);
        Assert.Equal(135, saved.CurrentWatchTimeMinutes);
        Assert.Equal(2.25, saved.TimeSpend);
        Assert.Equal(MediaStatus.Watching, saved.Status);
        Assert.Equal(saved.Status, item.MediaStatus);
        Assert.Equal(saved.CurrentWatchTimeMinutes, item.CurrentWatchTimeMinutes);
        Assert.Equal(1, page.RefreshCount);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task RemovalConfirmsOnceAndClosesOnlyTheRemovedDetail(bool changeSelection)
    {
        var options = new DbContextOptionsBuilder<LuminaPathDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        var user = new LuminaUser { Id = "viewer" };
        var movie = new MyMovie { LuminaUserId = user.Id, Movie = new Movie { Name = "Film" } };
        await using var db = new LuminaPathDbContext(options);
        db.MyMovies.Add(movie);
        await db.SaveChangesAsync();
        var pending = new TaskCompletionSource<DialogResult?>();
        var confirmation = new Mock<IDialogReference>();
        confirmation.SetupGet(dialog => dialog.Result).Returns(pending.Task);
        var dialogs = new Mock<IDialogService>();
        dialogs.Setup(service => service.ShowAsync<ConfirmationDialog>(
                It.IsAny<string>(), It.IsAny<DialogParameters>(), It.IsAny<DialogOptions>()))
            .ReturnsAsync(confirmation.Object);
        var service = new MyMovieService(new TestDbContextFactory(options), new ObjectMapper());
        var page = new TestLibraryPage(user, service, Mock.Of<ISnackbar>(), dialogs.Object);
        var item = UnifiedMediaItem.FromMyMovie(movie);
        var other = new UnifiedMediaItem { Kind = "game", MediaId = item.MediaId };
        page.Open(item);
        var remove = page.ApplyAsync("remove", item);
        await page.ApplyAsync("remove", item);
        Assert.Single(dialogs.Invocations);
        if (changeSelection) page.Open(other);
        pending.SetResult(DialogResult.Ok(true));
        await remove;

        Assert.Same(changeSelection ? other : null, page.Selected);
        Assert.False(item.InLibrary);
        Assert.Equal(1, page.RefreshCount);
        Assert.False(await db.MyMovies.AnyAsync());
    }

    [Fact]
    public async Task MissingMovieClosesStaleDetailAndRefreshesTheLibrary()
    {
        var options = new DbContextOptionsBuilder<LuminaPathDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        var service = new MyMovieService(new TestDbContextFactory(options), new ObjectMapper());
        var page = new TestLibraryPage(new LuminaUser { Id = "viewer" }, service, Mock.Of<ISnackbar>(), Mock.Of<IDialogService>());
        var stale = new UnifiedMediaItem { Kind = "movie", MediaId = 5, UserMediaId = 1 };
        page.Open(stale);

        await page.ApplyAsync("priority", stale);

        Assert.Null(page.Selected);
        Assert.Equal(1, page.RefreshCount);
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

    private sealed class TestForm : BaseFormDialog<object>
    {
        public TestForm(IMudDialogInstance dialog, Func<object, Task<FailedResult?>> save)
        {
            MudDialog = dialog;
            SaveAsync = save;
            Model = new object();
        }

        public string? Error => ErrorMessage;
        protected override Task<bool> PrepareForSaveAsync() => Task.FromResult(true);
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
        public UnifiedMediaItem? Selected => ActiveDetailItem;
        public void Open(UnifiedMediaItem item) => OpenDetail(item);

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
