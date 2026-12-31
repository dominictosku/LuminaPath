namespace LuminaPath.Infrastructure.Services.Accounts;

public interface IUserDataExportService
{
    Task<UserDataExportFile> ExportAsync(string userId, CancellationToken cancellationToken = default);
}
