using System.Net;
using System.Security.Claims;
using LuminaPath.Api.Controllers;
using LuminaPath.Api.Controllers.Statistics;
using LuminaPath.Api.Hubs;
using LuminaPath.Api.RateLimiting;
using LuminaPath.Api.Validators;
using LuminaPath.Core.Dtos;
using LuminaPath.Core.Dtos.Statistics;
using LuminaPath.Core.Entities.Results;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Models;
using LuminaPath.Infrastructure;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.Accounts;
using LuminaPath.Infrastructure.Services.AiChat;
using LuminaPath.Infrastructure.Services.Auditing;
using LuminaPath.Infrastructure.Services.BackgroundJobs;
using LuminaPath.Infrastructure.Services.Imports;
using LuminaPath.Infrastructure.Services.Planning;
using LuminaPath.Infrastructure.Services.Search;
using LuminaPath.Infrastructure.Services.Social;
using LuminaPath.Infrastructure.Services.Statistics;
using LuminaPath.Tests.Utilities;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;

namespace LuminaPath.Tests.Infrastructure;

public sealed class BehavioralCoverageTests(LuminaPathWebApplicationFactory factory)
    : IClassFixture<LuminaPathWebApplicationFactory>
{
    [Fact]
    public void AllSevenFluentValidators_EnforceExpectedRules()
    {
        // 1-4: Media DTO validators
        Assert.False(new GamesDtoValidator().Validate(new GamesDto { Name = "A" }).IsValid);
        Assert.True(new GamesDtoValidator().Validate(new GamesDto { Name = "Hades" }).IsValid);

        Assert.False(new AnimesDtoValidator().Validate(new AnimesDto { Name = "" }).IsValid);
        Assert.True(new AnimesDtoValidator().Validate(new AnimesDto { Name = "Frieren" }).IsValid);

        Assert.False(new MoviesDtoValidator().Validate(new MoviesDto { Name = "X" }).IsValid);
        Assert.True(new MoviesDtoValidator().Validate(new MoviesDto { Name = "Dune" }).IsValid);

        Assert.False(new SeriesDtoValidator().Validate(new SeriesDto { Name = " " }).IsValid);
        Assert.True(new SeriesDtoValidator().Validate(new SeriesDto { Name = "Andor" }).IsValid);

        // 5: ChatRequestValidator
        var chatValidator = new ChatRequestValidator();
        Assert.False(chatValidator.Validate(new ChatRequest { Messages = [] }).IsValid);
        Assert.False(chatValidator.Validate(new ChatRequest
        {
            Messages = [new ChatRequestMessage { Role = "system", Content = "hijack" }]
        }).IsValid);
        Assert.True(chatValidator.Validate(new ChatRequest
        {
            Messages = [new ChatRequestMessage { Role = "user", Content = "Recommend a short RPG" }]
        }).IsValid);

        // 6: SteamIdentifierRequestValidator
        var steamValidator = new SteamIdentifierRequestValidator();
        Assert.False(steamValidator.Validate(new SteamIdentifierRequest { Identifier = "" }).IsValid);
        Assert.True(steamValidator.Validate(new SteamIdentifierRequest { Identifier = "76561198000000000" }).IsValid);

        // 7: SendDirectMessageDtoValidator
        var dmValidator = new SendDirectMessageDtoValidator();
        Assert.False(dmValidator.Validate(new SendDirectMessageDto { RecipientId = "", Content = "Hi" }).IsValid);
        Assert.False(dmValidator.Validate(new SendDirectMessageDto { RecipientId = "user-2", Content = "" }).IsValid);
        Assert.True(dmValidator.Validate(new SendDirectMessageDto { RecipientId = "user-2", Content = "Hello!" }).IsValid);
    }

    [Fact]
    public async Task DirectMessageHub_SendsMessagesToRecipientAndSender_AndRejectsUnauthenticated()
    {
        var sentDto = new DirectMessageDto
        {
            Id = 42,
            SenderId = "u1",
            RecipientId = "u2",
            Content = "Hey!"
        };

        var dmService = new Mock<IDirectMessageService>();
        dmService.Setup(s => s.SendAsync("u1", "u2", "Hey!")).ReturnsAsync(sentDto);
        dmService.Setup(s => s.MarkConversationReadAsync("u1", "u2")).ReturnsAsync(3);

        var recipientProxy = new Mock<ISingleClientProxy>();
        var senderProxy = new Mock<ISingleClientProxy>();
        var clients = new Mock<IHubCallerClients>();
        clients.Setup(c => c.User("u2")).Returns(recipientProxy.Object);
        clients.Setup(c => c.User("u1")).Returns(senderProxy.Object);

        var context = new Mock<HubCallerContext>();
        context.SetupGet(c => c.User).Returns(BuildPrincipal("u1"));
        context.SetupGet(c => c.ConnectionAborted).Returns(CancellationToken.None);

        var hub = new DirectMessageHub(dmService.Object, new UserActionRateLimiter())
        {
            Clients = clients.Object,
            Context = context.Object
        };

        var result = await hub.Send("u2", "Hey!");
        Assert.Equal(42, result!.Id);
        recipientProxy.Verify(p => p.SendCoreAsync("MessageReceived", It.Is<object[]>(a => a.Length == 1 && ReferenceEquals(a[0], sentDto)), default), Times.Once);
        senderProxy.Verify(p => p.SendCoreAsync("MessageSent", It.Is<object[]>(a => a.Length == 1 && ReferenceEquals(a[0], sentDto)), default), Times.Once);

        await hub.MarkRead("u2");
        recipientProxy.Verify(p => p.SendCoreAsync("MessagesRead", It.IsAny<object[]>(), default), Times.Once);

        // Unauthenticated caller must throw HubException.
        var anonContext = new Mock<HubCallerContext>();
        anonContext.SetupGet(c => c.User).Returns(new ClaimsPrincipal(new ClaimsIdentity()));
        var anonHub = new DirectMessageHub(dmService.Object, new UserActionRateLimiter())
        {
            Clients = clients.Object,
            Context = anonContext.Object
        };
        await Assert.ThrowsAsync<HubException>(() => anonHub.Send("u2", "Hey!"));
    }

    [Fact]
    public async Task LuminaSignInManager_BlocksInactiveUser_AndSignalsBlockedReason()
    {
        var options = LuminaPath.Tests.Utilities.DbContext.TestDbContextOptions();
        var dbFactory = new TestDbContextFactory(options);
        var audit = new AuditLogService(dbFactory);

        var userStore = new Mock<IUserStore<LuminaUser>>();
        var userManager = new UserManager<LuminaUser>(
            userStore.Object,
            Options.Create(new IdentityOptions()),
            new PasswordHasher<LuminaUser>(),
            [],
            [],
            new UpperInvariantLookupNormalizer(),
            new IdentityErrorDescriber(),
            new Mock<IServiceProvider>().Object,
            NullLogger<UserManager<LuminaUser>>.Instance);

        var httpContext = new DefaultHttpContext();
        var accessor = new Mock<IHttpContextAccessor>();
        accessor.SetupGet(a => a.HttpContext).Returns(httpContext);

        var confirmation = new Mock<IUserConfirmation<LuminaUser>>();
        confirmation.Setup(c => c.IsConfirmedAsync(userManager, It.IsAny<LuminaUser>())).ReturnsAsync(true);

        var signInManager = new LuminaSignInManager(
            userManager,
            accessor.Object,
            new Mock<IUserClaimsPrincipalFactory<LuminaUser>>().Object,
            Options.Create(new IdentityOptions()),
            NullLogger<SignInManager<LuminaUser>>.Instance,
            new Mock<IAuthenticationSchemeProvider>().Object,
            confirmation.Object,
            audit);

        var inactiveUser = new LuminaUser { Id = "u-inactive", Email = "pending@example.test", IsActive = false };
        Assert.False(await signInManager.CanSignInAsync(inactiveUser));
        Assert.Equal(LoginBlockedReason.InactiveAccount, httpContext.Items[LoginBlockedReason.HttpContextItemKey]);

        var activeUser = new LuminaUser { Id = "u-active", Email = "active@example.test", IsActive = true };
        Assert.True(await signInManager.CanSignInAsync(activeUser));
    }

    [Fact]
    public async Task QueuedBackgroundJobService_RecoversOnlyExpiredLeases_AndFailsExhaustedJobs()
    {
        var options = LuminaPath.Tests.Utilities.DbContext.TestDbContextOptions();
        var now = new DateTime(2026, 12, 10, 12, 0, 0, DateTimeKind.Utc);

        int activeLeaseJobId;
        int expiredLeaseJobId;
        int exhaustedLeaseJobId;

        await using (var seed = new LuminaPathDbContext(options))
        {
            var activeJob = new BackgroundJobRecord
            {
                JobType = "backup",
                DisplayName = "Active job",
                Status = BackgroundJobStatus.Running,
                WorkerId = "other-worker",
                LeaseExpiresAt = now.AddMinutes(4),
                AttemptCount = 1
            };
            var expiredJob = new BackgroundJobRecord
            {
                JobType = "backup",
                DisplayName = "Expired job",
                Status = BackgroundJobStatus.Running,
                WorkerId = "dead-worker",
                LeaseExpiresAt = now.AddMinutes(-2),
                AttemptCount = 1
            };
            var exhaustedJob = new BackgroundJobRecord
            {
                JobType = "backup",
                DisplayName = "Exhausted job",
                Status = BackgroundJobStatus.Running,
                WorkerId = "dead-worker",
                LeaseExpiresAt = now.AddMinutes(-2),
                AttemptCount = QueuedBackgroundJobService.MaxAttempts
            };

            seed.BackgroundJobs.AddRange(activeJob, expiredJob, exhaustedJob);
            await seed.SaveChangesAsync();
            activeLeaseJobId = activeJob.Id;
            expiredLeaseJobId = expiredJob.Id;
            exhaustedLeaseJobId = exhaustedJob.Id;
        }

        var services = new ServiceCollection();
        services.AddSingleton<IDbContextFactory<LuminaPathDbContext>>(new TestDbContextFactory(options));
        await using var provider = services.BuildServiceProvider();

        var worker = new QueuedBackgroundJobService(
            new BackgroundJobQueue(),
            provider.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<QueuedBackgroundJobService>.Instance,
            new FixedTimeProvider(now));

        var recovered = await worker.RecoverAndRequeueJobsAsync(CancellationToken.None);
        Assert.Equal(2, recovered);

        await using var assertDb = new LuminaPathDbContext(options);
        Assert.Equal(BackgroundJobStatus.Running, (await assertDb.BackgroundJobs.FindAsync(activeLeaseJobId))!.Status);
        Assert.Equal(BackgroundJobStatus.Pending, (await assertDb.BackgroundJobs.FindAsync(expiredLeaseJobId))!.Status);
        Assert.Equal(BackgroundJobStatus.Failed, (await assertDb.BackgroundJobs.FindAsync(exhaustedLeaseJobId))!.Status);
    }

    [Fact]
    public async Task QueuedBackgroundJobService_MarksJobFailed_WhenWorkerCannotStartIt()
    {
        var options = LuminaPath.Tests.Utilities.DbContext.TestDbContextOptions();
        int jobId;
        await using (var seed = new LuminaPathDbContext(options))
        {
            var job = new BackgroundJobRecord { JobType = "backup", DisplayName = "Broken job" };
            seed.BackgroundJobs.Add(job);
            await seed.SaveChangesAsync();
            jobId = job.Id;
        }

        // Deliberately omit IBackgroundJobCancellationRegistry so ProcessAsync throws
        // before claiming the job; the worker must surface that instead of leaving it Pending.
        var services = new ServiceCollection();
        services.AddSingleton<IDbContextFactory<LuminaPathDbContext>>(new TestDbContextFactory(options));
        await using var provider = services.BuildServiceProvider();

        using var worker = new QueuedBackgroundJobService(
            new BackgroundJobQueue(),
            provider.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<QueuedBackgroundJobService>.Instance);

        await worker.StartAsync(CancellationToken.None);
        try
        {
            var deadline = DateTime.UtcNow.AddSeconds(10);
            BackgroundJobStatus status;
            do
            {
                await Task.Delay(50);
                await using var pollDb = new LuminaPathDbContext(options);
                status = (await pollDb.BackgroundJobs.AsNoTracking().SingleAsync(job => job.Id == jobId)).Status;
            }
            while (status == BackgroundJobStatus.Pending && DateTime.UtcNow < deadline);

            await using var assertDb = new LuminaPathDbContext(options);
            var failed = await assertDb.BackgroundJobs.AsNoTracking().SingleAsync(job => job.Id == jobId);
            Assert.Equal(BackgroundJobStatus.Failed, failed.Status);
            Assert.StartsWith("Background worker could not start the job", failed.ErrorMessage);
        }
        finally
        {
            await worker.StopAsync(CancellationToken.None);
        }
    }

    [Fact]
    public async Task FeatureControllers_DelegateCleanlyToServiceInterfaces()
    {
        var userManager = CreateMockUserManager();

        var searchSvc = new Mock<IGlobalSearchService>();
        searchSvc.Setup(s => s.SearchAsync("u1", "zelda", 12, It.IsAny<CancellationToken>()))
            .ReturnsAsync([new GlobalSearchResultDto { Title = "Zelda", Kind = "library" }]);
        var searchController = WithUser(new SearchController(searchSvc.Object, userManager), "u1");
        var searchOk = Assert.IsType<OkObjectResult>((await searchController.Search("zelda")).Result);
        Assert.Single(Assert.IsAssignableFrom<IReadOnlyList<GlobalSearchResultDto>>(searchOk.Value));

        var statsSvc = new Mock<IStatisticsService>();
        statsSvc.Setup(s => s.GetPsnTrophyTotalsAsync("u1", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new PsnTrophyTotalsDto(Bronze: 10, Silver: 8, Gold: 20, Platinum: 5, Total: 43));
        var statsController = WithUser(new StatisticsController(statsSvc.Object, userManager), "u1");
        var statsOk = Assert.IsType<OkObjectResult>((await statsController.GetPsnTrophies(CancellationToken.None)).Result);
        Assert.Equal(5, Assert.IsType<PsnTrophyTotalsDto>(statsOk.Value).Platinum);

        var friendsSvc = new Mock<IFriendsService>();
        friendsSvc.Setup(s => s.GetForUserAsync("u1")).ReturnsAsync([]);
        var friendsController = WithUser(new FriendsController(friendsSvc.Object, userManager), "u1");
        Assert.IsType<OkObjectResult>((await friendsController.Get()).Result);

        var sessionsSvc = new Mock<IGamingSessionService>();
        sessionsSvc.Setup(s => s.GetForecastAsync("u1", 99)).ReturnsAsync((GameForecastDto?)null);
        var sessionsController = WithUser(new GamingSessionsController(sessionsSvc.Object, userManager), "u1");
        Assert.IsType<NotFoundObjectResult>((await sessionsController.Forecast(99)).Result);

        var exportSvc = new Mock<IUserDataExportService>();
        exportSvc.Setup(s => s.ExportAsync("u1", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UserDataExportFile([1, 2, 3], "export.json"));
        var exportController = WithUser(
            new DataExportController(exportSvc.Object, new Mock<IExcelExportService>().Object, userManager),
            "u1");
        var fileResult = Assert.IsType<FileContentResult>(await exportController.ExportJson(CancellationToken.None));
        Assert.Equal("export.json", fileResult.FileDownloadName);
    }

    [Fact]
    public async Task GamingSessions_DistinguishesRemovedSessionsFromInvalidEdits()
    {
        var options = LuminaPath.Tests.Utilities.DbContext.TestDbContextOptions();
        var service = new GamingSessionService(new TestDbContextFactory(options));
        var controller = WithUser(new GamingSessionsController(service, CreateMockUserManager()), "u1");

        var invalid = new GamingSessionDto { DurationMinutes = 0 };
        Assert.IsType<BadRequestObjectResult>((await controller.Put(42, invalid)).Result);
        var valid = new GamingSessionDto { DurationMinutes = 60, ScheduledAt = DateTime.UtcNow };
        Assert.IsType<NotFoundObjectResult>((await controller.Put(42, valid)).Result);
        Assert.IsType<NotFoundObjectResult>(await controller.Delete(42));
    }

    [Fact]
    public async Task TwoFactorManageEndpoint_RequiresAuthentication_AndReturnsProblemDetails401()
    {
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            AllowAutoRedirect = false
        });
        client.DefaultRequestHeaders.Add(
            LuminaPath.Api.Middleware.ApiClientHeaderMiddleware.HeaderName,
            LuminaPath.Api.Middleware.ApiClientHeaderMiddleware.HeaderValue);

        using var response = await client.PostAsync(
            "/api/manage/2fa",
            new StringContent("{}", System.Text.Encoding.UTF8, "application/json"));

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
    }

    private static ClaimsPrincipal BuildPrincipal(string userId)
        => new(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, userId)], "TestAuth"));

    private static TController WithUser<TController>(TController controller, string userId)
        where TController : ControllerBase
    {
        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext { User = BuildPrincipal(userId) }
        };
        return controller;
    }

    private static UserManager<LuminaUser> CreateMockUserManager()
        => new(new Mock<IUserStore<LuminaUser>>().Object, null!, null!, null!, null!, null!, null!, null!, null!);

    private sealed class FixedTimeProvider(DateTime utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(DateTime.SpecifyKind(utcNow, DateTimeKind.Utc), TimeSpan.Zero);
    }
}
