using LuminaPath.Api.Controllers;
using LuminaPath.Core.Dtos;
using LuminaPath.Core.Interfaces;
using LuminaPath.Infrastructure;
using LuminaPath.Infrastructure.Services.Auditing;
using LuminaPath.Tests.Utilities;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Moq;

namespace LuminaPath.Tests.Controller;

public class FilesControllerAuditTests
{
    [Fact]
    public async Task GetImage_WithDownloadQuery_RecordsDocumentDownloadedAudit()
    {
        var options = Utilities.DbContext.TestDbContextOptions();
        var storage = new Mock<IStorageService>();
        storage
            .Setup(service => service.DownloadAsync("guide.pdf"))
            .ReturnsAsync(new BlobDto
            {
                Content = new MemoryStream([1, 2, 3]),
                ContentType = "application/pdf"
            });

        var controller = CreateController(options, storage);
        controller.ControllerContext.HttpContext.Request.QueryString = new QueryString("?download=true");

        var result = await controller.GetImage("guide.pdf");

        Assert.IsType<FileStreamResult>(result);
        await using var assertContext = new LuminaPathDbContext(options);
        var auditLog = Assert.Single(await assertContext.AuditLogs
            .Where(log => log.Action == AuditActions.DocumentDownloaded)
            .ToListAsync());
        Assert.Equal(AuditCategories.Document, auditLog.Category);
        Assert.Equal(AuditOutcomes.Success, auditLog.Outcome);
        Assert.Equal("guide.pdf", auditLog.TargetName);
    }

    [Fact]
    public async Task GetImage_ForImagePreviewWithoutDownloadQuery_DoesNotRecordAudit()
    {
        var options = Utilities.DbContext.TestDbContextOptions();
        var storage = new Mock<IStorageService>();
        storage
            .Setup(service => service.DownloadAsync("cover.png"))
            .ReturnsAsync(new BlobDto
            {
                Content = new MemoryStream([1, 2, 3]),
                ContentType = "image/png"
            });

        var controller = CreateController(options, storage);

        var result = await controller.GetImage("cover.png");

        Assert.IsType<FileStreamResult>(result);
        Assert.Equal("private, max-age=31536000, immutable", controller.Response.Headers.CacheControl.ToString());
        Assert.Equal("nosniff", controller.Response.Headers.XContentTypeOptions.ToString());
        await using var assertContext = new LuminaPathDbContext(options);
        Assert.Empty(await assertContext.AuditLogs.ToListAsync());
    }

    [Fact]
    public async Task GetImage_RejectsPathTraversalFileName()
    {
        var options = Utilities.DbContext.TestDbContextOptions();
        var storage = new Mock<IStorageService>(MockBehavior.Strict);
        var controller = CreateController(options, storage);

        var result = await controller.GetImage("../secret.txt");

        Assert.IsType<BadRequestObjectResult>(result);
    }

    [Fact]
    public async Task GetImage_DowngradesLegacySvgToAttachment()
    {
        var options = Utilities.DbContext.TestDbContextOptions();
        var storage = new Mock<IStorageService>();
        storage
            .Setup(service => service.DownloadAsync("legacy.svg"))
            .ReturnsAsync(new BlobDto
            {
                Content = new MemoryStream(System.Text.Encoding.UTF8.GetBytes("<svg></svg>")),
                ContentType = "image/svg+xml"
            });

        var controller = CreateController(options, storage);
        var result = await controller.GetImage("legacy.svg");

        var fileResult = Assert.IsType<FileStreamResult>(result);
        Assert.Equal("application/octet-stream", fileResult.ContentType);
        Assert.Contains("attachment", controller.Response.Headers.ContentDisposition.ToString());
    }

    [Fact]
    public async Task GetImage_WhenFileNotFound_ReturnsPlaceholderResult()
    {
        var options = Utilities.DbContext.TestDbContextOptions();
        var storage = new Mock<IStorageService>();
        storage
            .Setup(service => service.DownloadAsync("missing.png"))
            .ReturnsAsync((BlobDto?)null);

        var controller = CreateController(options, storage);

        var result = await controller.GetImage("missing.png");

        var fileResult = Assert.IsType<VirtualFileResult>(result);
        Assert.Equal("/Images/Placeholder.png", fileResult.FileName);
    }

    private static FilesController CreateController(
        DbContextOptions<LuminaPathDbContext> options,
        Mock<IStorageService> storage)
    {
        return new FilesController(
            storage.Object,
            new AuditLogService(new TestDbContextFactory(options)))
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext()
            }
        };
    }
}
