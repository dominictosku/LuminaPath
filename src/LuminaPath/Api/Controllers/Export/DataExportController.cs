using LuminaPath.Api.Controllers.Base;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services;
using LuminaPath.Infrastructure.Services.Imports;
using LuminaPath.Infrastructure.Services.ModelServices;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;

namespace LuminaPath.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/export")]
public sealed class DataExportController : AuthorizedControllerBase
{
    public const string ExportFileNameHeader = "X-LuminaPath-Export-Filename";

    private const string LibraryWorkbookFileName = "LuminaLibrary.xlsx";
    private const string LibraryWorkbookContentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

    private readonly IUserDataExportService _exportService;
    private readonly IExcelExportService _excelService;

    public DataExportController(
        IUserDataExportService exportService,
        IExcelExportService excelService,
        UserManager<LuminaUser> userManager)
        : base(userManager)
    {
        _exportService = exportService;
        _excelService = excelService;
    }

    [HttpGet("json")]
    public async Task<IActionResult> ExportJson(CancellationToken cancellationToken)
    {
        var userId = CurrentUserId;
        if (string.IsNullOrWhiteSpace(userId))
        {
            return LoginRequired();
        }

        var export = await _exportService.ExportAsync(userId, cancellationToken);
        Response.Headers.TryAdd(ExportFileNameHeader, export.FileName);

        return File(export.Content, "application/json", export.FileName);
    }

    [HttpGet("library.xlsx")]
    public async Task<IActionResult> ExportLibraryWorkbook()
    {
        var (user, _) = await GetCurrentUserWithIdAsync();
        if (user is null)
        {
            return LoginRequired();
        }

        byte[] workbook;
        try
        {
            workbook = await _excelService.ExportLibraryWorkbookAsync(user);
        }
        catch (WorkbookValidationException ex)
        {
            return BadRequest(new { message = ex.Message });
        }

        Response.Headers.TryAdd(ExportFileNameHeader, LibraryWorkbookFileName);

        return File(workbook, LibraryWorkbookContentType, LibraryWorkbookFileName);
    }
}
