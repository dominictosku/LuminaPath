namespace LuminaPath.Infrastructure.Services.ModelServices;

public interface IUserDataExportService
{
    Task<UserDataExportFile> ExportAsync(string userId, CancellationToken cancellationToken = default);
}
