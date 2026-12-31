using LuminaPath.Components.Dialogs;
using LuminaPath.Core.Dtos;
using LuminaPath.Core.Models.ThirdParty;
using LuminaPath.Infrastructure.Services.Imports;
using LuminaPath.Infrastructure.Services.Integrations;
using Microsoft.AspNetCore.Components.Forms;
using Microsoft.JSInterop;
using MudBlazor;

namespace LuminaPath.Features.Pages;

public partial class Import
{
    const long MaxExcelFileSize = ExcelService.MaxWorkbookBytes;
    List<MyGameDto>? games;
    string psnOnlineId = string.Empty;
    bool psnBusy;
    bool PsnLinked => !string.IsNullOrWhiteSpace(model.PSNAccountId)
        && string.Equals(psnOnlineId.Trim(), model.PSNOnlineId, StringComparison.OrdinalIgnoreCase);
    bool PsnOperationRunning => psnBusy || psnAchievementSyncing;
    bool CanImportPsn => !PsnOperationRunning && PsnLinked && ImportedGameCount > 0;
    LuminaUserInfo model = new();
    SteamLibraryPreview? steamPreview;
    SteamImportResult? steamImportResult;
    AchievementSyncResult? steamAchievementSyncResult;
    AchievementSyncResult? psnAchievementSyncResult;
    PsnTrophyProgress? trophyProgress;
    string? trophySyncError;
    GameImportPreviewResult? psnPreview;
    readonly Dictionary<MyGameDto, GameImportPreviewItem> psnActions = new();
    ExcelService.LibraryExcelImportResult? _excelResult;
    ExcelService.LibraryExcelPreviewResult? _excelPreview;
    byte[]? _excelImportBytes;
    string? _excelFileName;
    bool _excelImporting;
    bool _excelSaving;
    bool _excelExporting;
    bool steamPreviewing;
    bool steamImporting;
    bool steamAchievementSyncing;
    bool psnAchievementSyncing;
    bool steamConfigured;
    string steamIdentifier = string.Empty;
    int ImportedGameCount => (psnPreview?.CreatedMyGames ?? 0) + (psnPreview?.UpdatedMyGames ?? 0);
    string TrophyLevelLabel => model.PSNTrophyLevel > 0 ? model.PSNTrophyLevel.ToString() : "-";
    string ProfileAccountLabel => string.IsNullOrWhiteSpace(model.PSNAccountId) ? "Not connected" : model.PSNAccountId;
    string SteamConfiguredLabel => steamConfigured ? "Configured" : "Missing";
    string SteamGameCountLabel => steamPreview is null ? "-" : steamPreview.GameCount.ToString();
    string SteamIdLabel => !string.IsNullOrWhiteSpace(steamPreview?.Profile.SteamId)
        ? steamPreview.Profile.SteamId
        : string.IsNullOrWhiteSpace(model.SteamId) ? "Not connected" : model.SteamId;
    string SteamProfileLabel => !string.IsNullOrWhiteSpace(steamPreview?.Profile.PersonaName)
        ? steamPreview.Profile.PersonaName
        : string.IsNullOrWhiteSpace(model.SteamPersonaName) ? "Steam profile" : model.SteamPersonaName;
    string SteamAvatarUrl => !string.IsNullOrWhiteSpace(steamPreview?.Profile.AvatarUrl)
        ? steamPreview.Profile.AvatarUrl!
        : model.SteamAvatarUrl;
    IEnumerable<SteamOwnedGame> SteamPreviewGames => steamPreview?.Games ?? Enumerable.Empty<SteamOwnedGame>();
    bool CanImportSteam => steamConfigured
        && !steamImporting
        && !steamPreviewing
        && !string.IsNullOrWhiteSpace(steamIdentifier);
    string ExcelFileLabel => string.IsNullOrWhiteSpace(_excelFileName) ? "No file loaded" : _excelFileName;
    string ExcelRowsLabel => _excelPreview is null ? "-" : _excelPreview.RowsDetected.ToString();
    string ExcelWarningsLabel => _excelPreview is null ? "-" : _excelPreview.Errors.Count.ToString();
    bool CanSaveExcelImport => !_excelImporting
        && !_excelSaving
        && _excelImportBytes is not null
        && _excelPreview is { CreatedLibraryItems: > 0 } or { UpdatedLibraryItems: > 0 };
    IEnumerable<string> ExcelErrors => (_excelPreview?.Errors ?? Enumerable.Empty<string>())
        .Concat(_excelResult?.Errors ?? Enumerable.Empty<string>()).Distinct();

    protected override async Task OnInitializedAsync()
    {
        await base.OnInitializedAsync();
        if (User?.LuminaUserInfo != null)
        {
            model = User.LuminaUserInfo;
        }
        if (!string.IsNullOrWhiteSpace(UserId))
        {
            model.UserId = UserId;
        }
        steamIdentifier = model.SteamId;
        steamConfigured = await steamService.IsConfiguredAsync();

        psnOnlineId = model.PSNOnlineId;
    }

    void ClearPsnPreview()
    {
        games = null;
        psnPreview = null;
        psnActions.Clear();
    }

    async Task ImportProfile()
    {
        if (User is null || PsnOperationRunning || string.IsNullOrWhiteSpace(psnOnlineId)) return;
        psnBusy = true;
        ClearPsnPreview();
        psnAchievementSyncResult = null;
        trophyProgress = null;
        trophySyncError = null;
        try
        {
            var bearer = await applicationSettingsService.GetPsnBearerTokenAsync();
            var profile = await psnService.LoadProfileAsync(User.Id, psnOnlineId, bearer, model);
            if (!(await userService.UpdateThirdParty(User.Id, profile)).Succeeded)
            {
                Snackbar.Add("Could not save the PlayStation profile.", Severity.Error);
                return;
            }

            User.LuminaUserInfo = model = profile;
            psnOnlineId = profile.PSNOnlineId;
            Snackbar.Add("Imported PlayStation profile", Severity.Success);
        }
        catch (PsnRequestException ex)
        {
            Snackbar.Add(ex.Message, Severity.Warning);
        }
        catch (Exception ex)
        {
            Logger.LogWarning(ex, "Failed to import PSN profile");
            Snackbar.Add("Could not import the PlayStation profile.", Severity.Error);
        }
        finally
        {
            psnBusy = false;
        }
    }

    async Task AddGamesToLibrary()
    {
        if (User is null || games is null || !CanImportPsn) return;
        psnBusy = true;
        try
        {
            if (!await ConfirmAsync("Add to Library",
                    $"Apply {ImportedGameCount} change{(ImportedGameCount == 1 ? string.Empty : "s")} ({psnPreview?.CreatedMyGames ?? 0} new, {psnPreview?.UpdatedMyGames ?? 0} updated) from {model.PSNOnlineId}?",
                    "Import Games", Icons.Material.Filled.LibraryAdd)) return;

            var result = await psnService.ImportGames(User, games);
            if (result.Errors.Count > 0)
                Snackbar.Add($"Imported {result.RowsImported} games. {result.Errors[0]}", Severity.Warning);
            else
                Snackbar.Add($"Imported {result.RowsImported} games.", Severity.Success);
            if (result.RowsImported > 0) ClearPsnPreview();
        }
        catch (Exception ex)
        {
            Logger.LogError(ex, "Failed to save PSN games");
            Snackbar.Add("Could not save the PlayStation games.", Severity.Error);
        }
        finally
        {
            psnBusy = false;
        }
    }

    async Task ImportGames()
    {
        if (User is null || PsnOperationRunning || !PsnLinked) return;
        psnBusy = true;
        ClearPsnPreview();
        try
        {
            var bearer = await applicationSettingsService.GetPsnBearerTokenAsync();
            var titles = await psnService.LoadGamesAsync(model.PSNAccountId, bearer);
            psnPreview = await psnService.PreviewGames(User, titles);
            games = titles;
            foreach (var (game, action) in titles.Zip(psnPreview.Rows))
                psnActions[game] = action;
            if (titles.Count == 0) Snackbar.Add("No played games were returned by PlayStation.", Severity.Info);
        }
        catch (PsnRequestException ex)
        {
            Snackbar.Add(ex.Message, Severity.Warning);
        }
        catch (Exception ex)
        {
            Logger.LogWarning(ex, "Failed to load PSN games");
            Snackbar.Add("Could not preview PlayStation games.", Severity.Error);
        }
        finally
        {
            psnBusy = false;
        }
    }

    async Task PreviewSteamLibrary()
    {
        if (!ValidateSteamInput())
        {
            return;
        }

        steamPreviewing = true;
        steamImportResult = null;

        try
        {
            steamPreview = await steamService.PreviewLibraryAsync(steamIdentifier, CancellationToken.None);
            if (steamPreview is null)
            {
                Snackbar.Add("Steam profile not found", Severity.Warning);
                return;
            }

            await SaveSteamProfile(steamPreview.Profile);
            steamIdentifier = steamPreview.Profile.SteamId;

            if (steamPreview.GameCount == 0)
            {
                Snackbar.Add("Steam profile found, but no public games were returned", Severity.Info);
                return;
            }

            Snackbar.Add($"Loaded {steamPreview.GameCount} Steam games", Severity.Success);
        }
        catch (Exception ex)
        {
            Logger.LogWarning(ex, "Failed to preview Steam library for {Identifier}", steamIdentifier);
            Snackbar.Add("Steam library could not be loaded", Severity.Warning);
        }
        finally
        {
            steamPreviewing = false;
        }
    }

    async Task ImportSteamLibrary()
    {
        if (!ValidateSteamInput() || User is null)
        {
            return;
        }

        if (!await ConfirmAsync("Import Steam", "Import this Steam library?", "Import Steam", Icons.Material.Filled.LibraryAdd))
        {
            return;
        }

        steamImporting = true;

        try
        {
            steamImportResult = await steamService.ImportLibraryAsync(User, steamIdentifier, CancellationToken.None);
            if (string.IsNullOrWhiteSpace(steamImportResult.SteamId))
            {
                Snackbar.Add("Steam profile not found", Severity.Warning);
                return;
            }

            steamIdentifier = steamImportResult.SteamId;
            if (steamPreview?.Profile.SteamId == steamImportResult.SteamId)
            {
                await SaveSteamProfile(steamPreview.Profile);
            }
            else
            {
                model.SteamId = steamImportResult.SteamId;
                await userService.UpdateThirdParty(UserId!, model);
            }

            if (steamImportResult.Total == 0)
            {
                Snackbar.Add("Steam profile found, but no public games were returned", Severity.Info);
                return;
            }

            Snackbar.Add($"Imported {steamImportResult.Total} Steam games", Severity.Success);
        }
        catch (Exception ex)
        {
            Logger.LogError(ex, "Steam library import failed for {Identifier}", steamIdentifier);
            Snackbar.Add("Steam import failed", Severity.Error);
        }
        finally
        {
            steamImporting = false;
        }
    }

    async Task SyncSteamAchievements()
    {
        if (!ValidateSteamInput() || User is null)
        {
            return;
        }

        steamAchievementSyncing = true;
        steamAchievementSyncResult = null;

        try
        {
            steamAchievementSyncResult = await achievementSyncService.SyncSteamAsync(User, CancellationToken.None);
            foreach (var warning in steamAchievementSyncResult.Warnings)
            {
                Snackbar.Add(warning, Severity.Warning);
            }

            Snackbar.Add(
                $"Synced Steam achievements: {steamAchievementSyncResult.UnlocksAdded} new unlocks",
                Severity.Success);
        }
        catch (Exception ex)
        {
            Logger.LogError(ex, "Steam achievement sync failed");
            Snackbar.Add("Steam achievement sync failed", Severity.Error);
        }
        finally
        {
            steamAchievementSyncing = false;
        }
    }

    Task ReportTrophyProgress(PsnTrophyProgress progress) => InvokeAsync(() =>
    {
        trophyProgress = progress;
        StateHasChanged();
    });

    async Task SyncPsnAchievements()
    {
        if (PsnOperationRunning) return;
        if (User is null || !PsnLinked)
        {
            Snackbar.Add("Please import your PSN profile first", Severity.Info);
            return;
        }

        psnAchievementSyncing = true;
        psnAchievementSyncResult = null;
        trophyProgress = null;
        trophySyncError = null;

        try
        {
            psnAchievementSyncResult = await achievementSyncService.SyncPsnAsync(User, onProgress: ReportTrophyProgress);
            foreach (var warning in psnAchievementSyncResult.Warnings)
            {
                Snackbar.Add(warning, Severity.Warning);
            }

            if (psnAchievementSyncResult.Warnings.Count > 0) return;
            Snackbar.Add(
                $"Synced PSN trophies: {psnAchievementSyncResult.UnlocksAdded} new unlocks",
                Severity.Success);
        }
        catch (PsnRequestException ex)
        {
            trophySyncError = ex.Message;
        }
        catch (Exception ex)
        {
            Logger.LogError(ex, "PSN trophy sync failed for account {AccountId}", model.PSNAccountId);
            trophySyncError = "PSN trophy sync failed. Please try again later.";
        }
        finally
        {
            psnAchievementSyncing = false;
        }
    }

    bool ValidateSteamInput()
    {
        if (!steamConfigured)
        {
            Snackbar.Add("Steam API key is not configured", Severity.Warning);
            return false;
        }

        if (string.IsNullOrWhiteSpace(UserId))
        {
            Snackbar.Add("Please sign in before importing a Steam library", Severity.Info);
            return false;
        }

        if (string.IsNullOrWhiteSpace(steamIdentifier))
        {
            Snackbar.Add("Enter a Steam ID, vanity name, or profile URL", Severity.Info);
            return false;
        }

        return true;
    }

    async Task SaveSteamProfile(SteamProfile profile)
    {
        if (string.IsNullOrWhiteSpace(UserId))
        {
            return;
        }

        model.SteamId = profile.SteamId;
        model.SteamPersonaName = profile.PersonaName;
        model.SteamProfileUrl = profile.ProfileUrl ?? string.Empty;
        model.SteamAvatarUrl = profile.AvatarUrl ?? string.Empty;
        await userService.UpdateThirdParty(UserId, model);
    }

    async Task DownloadExcel()
    {
        if (User is null)
        {
            Snackbar.Add("Please sign in before exporting your library", Severity.Info);
            return;
        }

        if (_excelExporting) return;
        _excelExporting = true;
        try
        {
            await using var fileStream = new MemoryStream(await excelService.ExportLibraryWorkbookAsync(User));
            using var streamRef = new DotNetStreamReference(stream: fileStream);
            await JS.InvokeVoidAsync("downloadFileFromStream", "LuminaLibrary.xlsx", streamRef);
        }
        catch (Exception ex)
        {
            Snackbar.Add($"Excel export failed: {ex.Message}", Severity.Error);
        }
        finally
        {
            _excelExporting = false;
        }
    }

    async Task PreviewExcel(IBrowserFile file)
    {
        if (User is null)
        {
            Snackbar.Add("Please sign in before importing your library", Severity.Info);
            return;
        }

        _excelImporting = true;
        _excelResult = null;
        _excelPreview = null;
        _excelImportBytes = null;
        _excelFileName = file.Name;

        try
        {
            using var importStream = await CopyToMemoryStream(file);
            _excelImportBytes = importStream.ToArray();
            importStream.Position = 0;
            _excelPreview = await excelService.PreviewLibraryWorkbookAsync(importStream, User);
            ShowExcelPreviewResult(_excelPreview);
        }
        catch (Exception ex)
        {
            _excelImportBytes = null;
            _excelFileName = null;
            Snackbar.Add($"Excel preview failed: {ex.Message}", Severity.Error);
        }
        finally
        {
            _excelImporting = false;
        }
    }

    async Task SaveExcelImport()
    {
        if (User is null)
        {
            Snackbar.Add("Please sign in before importing your library", Severity.Info);
            return;
        }

        if (!CanSaveExcelImport || _excelImportBytes is null)
        {
            Snackbar.Add("Preview an Excel file before importing it", Severity.Info);
            return;
        }

        _excelSaving = true;
        try
        {
            if (!await ConfirmExcelImport()) return;
            _excelResult = null;
            using var importStream = new MemoryStream(_excelImportBytes);
            _excelResult = await excelService.ImportLibraryWorkbookAsync(importStream, User);
            _excelImportBytes = null;
            ShowExcelImportResult(_excelResult);
        }
        catch (Exception ex)
        {
            Snackbar.Add($"Excel import failed: {ex.Message}", Severity.Error);
        }
        finally
        {
            _excelSaving = false;
        }
    }

    private async Task<bool> ConfirmAsync(string title, string content, string confirmText, string icon)
    {
        var parameters = new DialogParameters<ConfirmationDialog>
        {
            { dialog => dialog.TitleText, title },
            { dialog => dialog.ContentText, content },
            { dialog => dialog.ConfirmText, confirmText },
            { dialog => dialog.Icon, icon },
            { dialog => dialog.ConfirmColor, Color.Secondary },
            { dialog => dialog.Severity, Severity.Info }
        };

        var options = new DialogOptions
        {
            CloseButton = true,
            CloseOnEscapeKey = true,
            MaxWidth = MaxWidth.ExtraSmall,
            FullWidth = true
        };
        var dialog = await DialogService.ShowAsync<ConfirmationDialog>(title, parameters, options);
        var result = await dialog.Result;
        return result is { Canceled: false };
    }

    async Task<bool> ConfirmExcelImport()
    {
        var detail = _excelPreview is null
            ? null
            : $"Rows: {_excelPreview.RowsDetected}. Media: {_excelPreview.CreatedMedia} created, {_excelPreview.UpdatedMedia} updated. "
                + $"Library entries: {_excelPreview.CreatedLibraryItems} created, {_excelPreview.UpdatedLibraryItems} updated. "
                + $"Duplicates skipped: {_excelPreview.DuplicateRows}. Warnings: {_excelPreview.Errors.Count}.";

        var parameters = new DialogParameters<ConfirmationDialog>
        {
            { dialog => dialog.TitleText, "Import Excel" },
            { dialog => dialog.SubtitleText, ExcelFileLabel },
            { dialog => dialog.ContentText, "Import the previewed workbook rows into your LuminaPath library?" },
            { dialog => dialog.DetailText, detail },
            { dialog => dialog.ConfirmText, "Import Library" },
            { dialog => dialog.Icon, Icons.Material.Filled.TableView },
            { dialog => dialog.ConfirmIcon, Icons.Material.Filled.LibraryAdd },
            { dialog => dialog.ConfirmColor, Color.Secondary },
            { dialog => dialog.Severity, Severity.Info }
        };

        var options = new DialogOptions
        {
            CloseButton = true,
            CloseOnEscapeKey = true,
            MaxWidth = MaxWidth.ExtraSmall,
            FullWidth = true
        };
        var dialog = await DialogService.ShowAsync<ConfirmationDialog>("Import Excel", parameters, options);
        var result = await dialog.Result;
        return result is { Canceled: false };
    }

    static async Task<MemoryStream> CopyToMemoryStream(IBrowserFile file)
    {
        await using var uploadStream = file.OpenReadStream(MaxExcelFileSize);
        var importStream = new MemoryStream();
        await uploadStream.CopyToAsync(importStream);
        importStream.Position = 0;
        return importStream;
    }

    GameImportPreviewItem? GetPsnPreviewItem(MyGameDto game)
        => psnActions.TryGetValue(game, out var action) ? action : null;

    string GetPsnChangeType(MyGameDto game)
        => GetPsnPreviewItem(game)?.ChangeType ?? string.Empty;

    async Task OnPsnRowClick(DataGridRowClickEventArgs<MyGameDto> args)
    {
        var preview = GetPsnPreviewItem(args.Item);
        if (preview is null) return;

        var parameters = new DialogParameters<ImportChangeDetailsDialog>
        {
            { dialog => dialog.PreviewItem, preview },
            { dialog => dialog.IncomingGame, args.Item },
            { dialog => dialog.ChangeColor, GetImportChangeColor(preview.ChangeType) }
        };

        var options = new DialogOptions
        {
            CloseButton = true,
            CloseOnEscapeKey = true,
            MaxWidth = MaxWidth.Medium,
            FullWidth = true
        };

        await DialogService.ShowAsync<ImportChangeDetailsDialog>(preview.Name, parameters, options);
    }

    Color GetImportChangeColor(string? changeType)
    {
        return (changeType ?? string.Empty).ToLowerInvariant() switch
        {
            "new" or "create" => Color.Success,
            "updated" or "update" => Color.Info,
            "unchanged" => Color.Default,
            "duplicate" => Color.Warning,
            "error" => Color.Error,
            _ => Color.Default
        };
    }

    static int GetImportChangeSortOrder(string? changeType)
    {
        return (changeType ?? string.Empty).ToLowerInvariant() switch
        {
            "new" or "create" => 0,
            "updated" or "update" => 1,
            "error" => 2,
            "duplicate" => 3,
            "unchanged" => 4,
            _ => 5
        };
    }

    void ShowExcelImportResult(ExcelService.LibraryExcelImportResult result)
    {
        if (result.Errors.Any())
        {
            Snackbar.Add($"Imported {result.RowsImported} rows with {result.Errors.Count} warnings", Severity.Warning);
            return;
        }

        Snackbar.Add($"Imported {result.RowsImported} rows", Severity.Success);
    }

    void ShowExcelPreviewResult(ExcelService.LibraryExcelPreviewResult result)
    {
        if (result.Errors.Any())
        {
            Snackbar.Add($"Previewed {result.RowsDetected} rows with {result.Errors.Count} warnings", Severity.Warning);
            return;
        }

        Snackbar.Add($"Previewed {result.RowsDetected} rows", Severity.Success);
    }
}
