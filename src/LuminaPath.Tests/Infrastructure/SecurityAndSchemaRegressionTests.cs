using System.Security.Claims;
using LuminaPath.Api.Controllers;
using LuminaPath.Core.Dtos;
using LuminaPath.Core.Interfaces;
using LuminaPath.Core.Models;
using LuminaPath.Core.Models.Base;
using LuminaPath.Infrastructure;
using LuminaPath.Infrastructure.Configuration;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.Auditing;
using LuminaPath.Tests.Utilities;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;

namespace LuminaPath.Tests.Infrastructure;

public sealed class SecurityAndSchemaRegressionTests
{
    [Fact]
    public async Task LuminaUserManager_RequireAdminApproval_LocksNewUsersCreatedByNonAdminAuthenticatedCallers()
    {
        var regularUserContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity(
            [
                new Claim(ClaimTypes.NameIdentifier, "user-1"),
                new Claim(ClaimTypes.Role, "Editor")
            ], "TestAuth"))
        };

        var userManager = CreateUserManager(requireAdminApproval: true, httpContext: regularUserContext);
        var newUser = new LuminaUser { UserName = "new@example.test", Email = "new@example.test", IsActive = true };

        var result = await userManager.CreateAsync(newUser);

        Assert.True(result.Succeeded);
        Assert.False(newUser.IsActive);
    }

    [Fact]
    public async Task LuminaUserManager_RequireAdminApproval_AllowsAdministratorToCreateActiveUsers()
    {
        var adminContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity(
            [
                new Claim(ClaimTypes.NameIdentifier, "admin-1"),
                new Claim(ClaimTypes.Role, "Administrator")
            ], "TestAuth"))
        };

        var userManager = CreateUserManager(requireAdminApproval: true, httpContext: adminContext, currentAdmin: true);
        var newUser = new LuminaUser { UserName = "approved@example.test", Email = "approved@example.test", IsActive = true };

        var result = await userManager.CreateAsync(newUser);

        Assert.True(result.Succeeded);
        Assert.True(newUser.IsActive);
    }

    [Fact]
    public async Task FilesController_GetImage_BlocksOtherUsersFromPrivateUserDocument_AllowsOwnerAndAdmin()
    {
        var options = LuminaPath.Tests.Utilities.DbContext.TestDbContextOptions();
        await using (var seedContext = new LuminaPathDbContext(options))
        {
            seedContext.UserDocuments.Add(new UserDocument
            {
                Name = "private.png",
                StorageName = "private-secret.png",
                UserId = "owner-1",
                Album = "Private"
            });
            await seedContext.SaveChangesAsync();
        }

        var dbFactory = new TestDbContextFactory(options);
        var storage = new Mock<IStorageService>(MockBehavior.Strict);

        // Another signed-in regular user must receive 403 without touching storage.
        var intruderController = CreateFilesController(storage.Object, dbFactory, "other-user", role: null);
        var intruderResult = await intruderController.GetImage("private-secret.png");
        Assert.IsType<ForbidResult>(intruderResult);
        storage.Verify(s => s.DownloadAsync(It.IsAny<string>()), Times.Never);

        // Owner and Administrator are allowed.
        storage
            .Setup(s => s.DownloadAsync("private-secret.png"))
            .ReturnsAsync(() => new BlobDto
            {
                Content = new MemoryStream([1, 2, 3]),
                ContentType = "image/png"
            });

        var ownerController = CreateFilesController(storage.Object, dbFactory, "owner-1", role: null);
        Assert.IsType<FileStreamResult>(await ownerController.GetImage("private-secret.png"));

        var adminController = CreateFilesController(storage.Object, dbFactory, "admin-1", role: "Administrator", currentAdmin: true);
        Assert.IsType<FileStreamResult>(await adminController.GetImage("private-secret.png"));

        var formerAdmin = CreateFilesController(storage.Object, dbFactory, "admin-1", role: "Administrator");
        Assert.IsType<ForbidResult>(await formerAdmin.GetImage("private-secret.png"));
    }

    [Fact]
    public void DbContextModel_UsesCompositeMediaDiscriminatorNameIndex_AndUniqueUserLibraryIndexes()
    {
        var options = LuminaPath.Tests.Utilities.DbContext.TestDbContextOptions();
        using var dbContext = new LuminaPathDbContext(options);

        var mediaEntity = dbContext.Model.FindEntityType(typeof(Media))!;
        var mediaIndexes = mediaEntity.GetIndexes().ToList();
        Assert.Contains(mediaIndexes, index =>
            index.IsUnique
            && index.Properties.Select(p => p.Name).SequenceEqual(["Discriminator", nameof(Media.Name)]));
        Assert.DoesNotContain(mediaIndexes, index =>
            index.IsUnique
            && index.Properties.Select(p => p.Name).SequenceEqual([nameof(Media.Name)]));

        AssertHasUniqueCompositeIndex<MyGame>(dbContext, nameof(MyGame.LuminaUserId), nameof(MyGame.GameId));
        AssertHasUniqueCompositeIndex<MyAnime>(dbContext, nameof(MyAnime.LuminaUserId), nameof(MyAnime.AnimeId));
        AssertHasUniqueCompositeIndex<MyMovie>(dbContext, nameof(MyMovie.LuminaUserId), nameof(MyMovie.MovieId));
        AssertHasUniqueCompositeIndex<MySeries>(dbContext, nameof(MySeries.LuminaUserId), nameof(MySeries.SeriesId));
    }

    private static void AssertHasUniqueCompositeIndex<TEntity>(LuminaPathDbContext dbContext, params string[] propertyNames)
    {
        var entity = dbContext.Model.FindEntityType(typeof(TEntity))!;
        Assert.Contains(entity.GetIndexes(), index =>
            index.IsUnique
            && index.Properties.Select(p => p.Name).SequenceEqual(propertyNames));
    }

    private static FilesController CreateFilesController(
        IStorageService storage,
        TestDbContextFactory dbFactory,
        string userId,
        string? role,
        bool currentAdmin = false)
    {
        var claims = new List<Claim> { new(ClaimTypes.NameIdentifier, userId) };
        if (!string.IsNullOrWhiteSpace(role))
        {
            claims.Add(new Claim(ClaimTypes.Role, role));
        }

        return new FilesController(storage, new AuditLogService(dbFactory), dbFactory, AdministratorAuthorization(currentAdmin))
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
                }
            }
        };
    }

    private static LuminaUserManager CreateUserManager(bool requireAdminApproval, HttpContext? httpContext, bool currentAdmin = false)
    {
        var store = new Mock<IUserStore<LuminaUser>>();
        store
            .Setup(s => s.CreateAsync(It.IsAny<LuminaUser>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(IdentityResult.Success);
        store
            .Setup(s => s.GetUserNameAsync(It.IsAny<LuminaUser>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((LuminaUser u, CancellationToken _) => u.UserName);
        store
            .Setup(s => s.SetNormalizedUserNameAsync(It.IsAny<LuminaUser>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .Returns(Task.CompletedTask);
        store
            .Setup(s => s.GetUserIdAsync(It.IsAny<LuminaUser>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((LuminaUser u, CancellationToken _) => u.Id);

        var registrationMonitor = new Mock<IOptionsMonitor<AuthRegistrationOptions>>();
        registrationMonitor
            .SetupGet(m => m.CurrentValue)
            .Returns(new AuthRegistrationOptions { RequireAdminApproval = requireAdminApproval });

        var httpContextAccessor = new Mock<IHttpContextAccessor>();
        httpContextAccessor.SetupGet(a => a.HttpContext).Returns(httpContext);

        return new LuminaUserManager(
            store.Object,
            Options.Create(new IdentityOptions()),
            new PasswordHasher<LuminaUser>(),
            [],
            [],
            new UpperInvariantLookupNormalizer(),
            new IdentityErrorDescriber(),
            new Mock<IServiceProvider>().Object,
            NullLogger<UserManager<LuminaUser>>.Instance,
            httpContextAccessor.Object,
            registrationMonitor.Object,
            AdministratorAuthorization(currentAdmin));
    }

    private static IAuthorizationService AdministratorAuthorization(bool currentAdmin)
    {
        var authorization = new Mock<IAuthorizationService>();
        authorization.Setup(service => service.AuthorizeAsync(It.IsAny<ClaimsPrincipal>(), null, AuthorizationPolicies.Administrators))
            .ReturnsAsync(currentAdmin ? AuthorizationResult.Success() : AuthorizationResult.Failed());
        return authorization.Object;
    }
}
