using LuminaPath.Infrastructure.Identity;

namespace LuminaPath.Infrastructure.Services.Imports;

public interface IExcelImportService
{
    Task<ExcelService.LibraryExcelPreviewResult> PreviewLibraryWorkbookAsync(Stream stream, LuminaUser user);
    Task<ExcelService.LibraryExcelImportResult> ImportLibraryWorkbookAsync(Stream stream, LuminaUser user);
}

public interface IExcelExportService
{
    Task<byte[]> ExportLibraryWorkbookAsync(LuminaUser user);
}
