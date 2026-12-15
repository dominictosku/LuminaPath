using ClosedXML.Excel;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Models;
using LuminaPath.Core.Models.Base;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.Imports;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services;

public partial class ExcelService
{
    private static readonly string[] LibraryWorksheetNames = ["Games", "Animes", "Movies", "Series"];

    public async Task<LibraryExcelImportResult> ImportLibraryWorkbookAsync(Stream stream, LuminaUser user)
    {
        using var workbook = await OpenValidatedWorkbookAsync(stream);
        var result = new LibraryExcelImportResult();

        await ImportGameWorksheetAsync(workbook, user, result);
        await ImportMediaWorksheetAsync(workbook, user, result, CreateAnimeImportSpec());
        await ImportMediaWorksheetAsync(workbook, user, result, CreateMovieImportSpec());
        await ImportMediaWorksheetAsync(workbook, user, result, CreateSeriesImportSpec());

        if (!result.Sheets.Any())
        {
            throw new WorkbookValidationException("The workbook does not contain a supported library worksheet.");
        }

        return result;
    }

    public async Task<LibraryExcelPreviewResult> PreviewLibraryWorkbookAsync(Stream stream, LuminaUser user)
    {
        using var workbook = await OpenValidatedWorkbookAsync(stream);
        var result = new LibraryExcelPreviewResult();

        await PreviewGameWorksheetAsync(workbook, user, result);
        await PreviewMediaWorksheetAsync(workbook, user, result, CreateAnimeImportSpec());
        await PreviewMediaWorksheetAsync(workbook, user, result, CreateMovieImportSpec());
        await PreviewMediaWorksheetAsync(workbook, user, result, CreateSeriesImportSpec());

        if (!result.Sheets.Any())
        {
            throw new WorkbookValidationException("The workbook does not contain a supported library worksheet.");
        }

        return result;
    }

    private async Task ImportGameWorksheetAsync(
        XLWorkbook workbook,
        LuminaUser user,
        LibraryExcelImportResult result)
    {
        var worksheet = FindLibraryWorksheet(workbook, "Games", allowFallback: true);
        if (worksheet is null)
        {
            return;
        }

        var items = ReadGameItems(worksheet, result.Errors);
        var importResult = await _importPipeline.ImportAsync(user, items);
        var sheet = new LibraryExcelSheetResult
        {
            SheetName = worksheet.Name,
            MediaType = "Game",
            Rows = importResult.RowsImported,
            CreatedMedia = importResult.CreatedGames,
            UpdatedMedia = importResult.UpdatedGames,
            CreatedLibraryItems = importResult.CreatedMyGames,
            UpdatedLibraryItems = importResult.UpdatedMyGames
        };

        result.RowsImported += importResult.RowsImported;
        result.CreatedMedia += importResult.CreatedGames;
        result.UpdatedMedia += importResult.UpdatedGames;
        result.CreatedLibraryItems += importResult.CreatedMyGames;
        result.UpdatedLibraryItems += importResult.UpdatedMyGames;
        result.Errors.AddRange(importResult.Errors.Select(error => $"{worksheet.Name}: {error}"));
        result.Sheets.Add(sheet);
    }

    private async Task PreviewGameWorksheetAsync(
        XLWorkbook workbook,
        LuminaUser user,
        LibraryExcelPreviewResult result)
    {
        var worksheet = FindLibraryWorksheet(workbook, "Games", allowFallback: true);
        if (worksheet is null)
        {
            return;
        }

        var previewRows = new List<LibraryExcelPreviewRow>();
        var items = ReadGameItems(worksheet, result.Errors, previewRows);
        var pipelinePreview = await _importPipeline.PreviewAsync(user, items);
        var sheet = new LibraryExcelSheetResult
        {
            SheetName = worksheet.Name,
            MediaType = "Game",
            Rows = pipelinePreview.RowsDetected,
            DuplicateRows = pipelinePreview.DuplicateRows,
            CreatedMedia = pipelinePreview.CreatedGames,
            UpdatedMedia = pipelinePreview.UpdatedGames,
            CreatedLibraryItems = pipelinePreview.CreatedMyGames,
            UpdatedLibraryItems = pipelinePreview.UpdatedMyGames
        };

        result.RowsDetected += pipelinePreview.RowsDetected;
        result.DuplicateRows += pipelinePreview.DuplicateRows;
        result.CreatedMedia += pipelinePreview.CreatedGames;
        result.UpdatedMedia += pipelinePreview.UpdatedGames;
        result.CreatedLibraryItems += pipelinePreview.CreatedMyGames;
        result.UpdatedLibraryItems += pipelinePreview.UpdatedMyGames;
        result.Errors.AddRange(pipelinePreview.Errors.Select(error => $"{worksheet.Name}: {error}"));
        result.Sheets.Add(sheet);

        var pipelineRowsByNumber = pipelinePreview.Rows.ToDictionary(row => row.RowNumber);
        foreach (var previewRow in previewRows)
        {
            pipelineRowsByNumber.TryGetValue(previewRow.RowNumber, out var pipelineRow);
            previewRow.MediaAction = pipelineRow?.GameAction ?? previewRow.MediaAction;
            previewRow.LibraryAction = pipelineRow?.LibraryAction ?? previewRow.LibraryAction;
            previewRow.ChangeType = pipelineRow?.ChangeType ?? previewRow.ChangeType;
            previewRow.Error = string.IsNullOrWhiteSpace(previewRow.Error)
                ? pipelineRow?.Error ?? string.Empty
                : previewRow.Error;
            result.Rows.Add(previewRow);
        }
    }

    private static List<GameImportItem> ReadGameItems(
        IXLWorksheet worksheet,
        List<string> errors,
        List<LibraryExcelPreviewRow>? previewRows = null)
    {
        var headerMap = BuildHeaderMap(worksheet);
        if (!headerMap.ContainsKey("name"))
        {
            errors.Add($"{worksheet.Name}: The worksheet needs a 'Name' column.");
            return new List<GameImportItem>();
        }

        var lastRow = worksheet.LastRowUsed()?.RowNumber() ?? 1;
        ValidateImportRowCount(lastRow - 1);
        var items = new List<GameImportItem>();

        for (var row = 2; row <= lastRow; row++)
        {
            var name = GetText(worksheet, row, headerMap, "name");
            if (string.IsNullOrWhiteSpace(name))
            {
                continue;
            }

            var externalIds = GetGameExternalIds(worksheet, row, headerMap);
            var previewRow = new LibraryExcelPreviewRow
            {
                SheetName = worksheet.Name,
                MediaType = "Game",
                RowNumber = row,
                Name = name,
                Status = GetText(worksheet, row, headerMap, "status") ?? string.Empty,
                Source = GetText(worksheet, row, headerMap, "source") ?? "Excel",
                ExternalId = FormatExternalId(externalIds)
            };

            try
            {
                items.Add(BuildImportItem(worksheet, row, headerMap, name));
            }
            catch (Exception ex)
            {
                previewRow.Error = ex.Message;
                previewRow.ChangeType = "Error";
                errors.Add($"{worksheet.Name} row {row}: {ex.Message}");
            }

            previewRows?.Add(previewRow);
        }

        return items;
    }

    private async Task ImportMediaWorksheetAsync<TMedia, TMyMedia>(
        XLWorkbook workbook,
        LuminaUser user,
        LibraryExcelImportResult result,
        LibrarySheetImportSpec<TMedia, TMyMedia> spec)
        where TMedia : Media
        where TMyMedia : MyMedia
    {
        var worksheet = FindLibraryWorksheet(workbook, spec.SheetName);
        if (worksheet is null)
        {
            return;
        }

        var items = ReadMediaItems(worksheet, spec, result.Errors);
        var sheet = new LibraryExcelSheetResult
        {
            SheetName = worksheet.Name,
            MediaType = spec.MediaType
        };

        await using var context = await _dbContextFactory.CreateDbContextAsync();
        var candidates = await ImportCandidates.ForAsync(context.Set<TMedia>(), items.Select(i => i.Name),
            items.SelectMany(i => i.ExternalIds.Values));
        var mediaItems = await spec.LoadMedia(context, user.Id).Where(m => candidates.Ids.Contains(m.Id)).ToListAsync();
        var index = new MediaImportIndex<TMedia>(mediaItems);
        var names = candidates.Names;
        var seenRows = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var importedByExportedId = new Dictionary<int, TMedia>();
        var parentLinks = new List<(TMedia Media, int ParentExportedId)>();

        foreach (var item in items)
        {
            try
            {
                if (!seenRows.Add(GetLibraryImportKey(item)))
                {
                    result.DuplicateRows++;
                    sheet.DuplicateRows++;
                    result.Errors.Add($"{worksheet.Name} row {item.RowNumber}: duplicate import row skipped.");
                    continue;
                }

                var media = index.Find(item.Name, item.ExternalIds);
                if (media is null)
                {
                    media = spec.CreateMedia(ResolveUniqueMediaName(item.Name.Trim(), names, item));
                    spec.ApplyMediaValues(media, item);
                    context.Set<TMedia>().Add(media);
                    result.CreatedMedia++;
                    sheet.CreatedMedia++;
                }
                else
                {
                    spec.ApplyMediaValues(media, item);
                    result.UpdatedMedia++;
                    sheet.UpdatedMedia++;
                }

                EnsureExternalIds(media, item.ExternalIds);
                index.Register(media);

                var libraryItems = spec.EnsureLibraryItems(media);
                var libraryItem = libraryItems.FirstOrDefault(entry => entry.LuminaUserId == user.Id);
                if (libraryItem is null)
                {
                    libraryItem = spec.CreateLibraryItem(media);
                    libraryItem.LuminaUserId = user.Id;
                    libraryItems.Add(libraryItem);
                    context.Set<TMyMedia>().Add(libraryItem);
                    result.CreatedLibraryItems++;
                    sheet.CreatedLibraryItems++;
                }
                else
                {
                    result.UpdatedLibraryItems++;
                    sheet.UpdatedLibraryItems++;
                }

                spec.ApplyLibraryValues(libraryItem, item, media);

                if (item.ExportedId.HasValue)
                {
                    importedByExportedId[item.ExportedId.Value] = media;
                }

                if (item.ParentMediaId.HasValue && spec.SetParent is not null)
                {
                    parentLinks.Add((media, item.ParentMediaId.Value));
                }

                result.RowsImported++;
                sheet.Rows++;
            }
            catch (Exception ex)
            {
                result.Errors.Add($"{worksheet.Name} row {item.RowNumber}: {ex.Message}");
            }
        }

        foreach (var (media, parentExportedId) in parentLinks)
        {
            if (importedByExportedId.TryGetValue(parentExportedId, out var parent))
            {
                spec.SetParent?.Invoke(media, parent);
            }
        }

        if (sheet.Rows > 0 || sheet.DuplicateRows > 0)
        {
            try
            {
                await context.SaveChangesAsync();
            }
            catch (DbUpdateException ex)
            {
                result.Errors.Add($"{worksheet.Name}: Database save failed: {ex.InnerException?.Message ?? ex.Message}");
            }
        }

        result.Sheets.Add(sheet);
    }

    private async Task PreviewMediaWorksheetAsync<TMedia, TMyMedia>(
        XLWorkbook workbook,
        LuminaUser user,
        LibraryExcelPreviewResult result,
        LibrarySheetImportSpec<TMedia, TMyMedia> spec)
        where TMedia : Media
        where TMyMedia : MyMedia
    {
        var worksheet = FindLibraryWorksheet(workbook, spec.SheetName);
        if (worksheet is null)
        {
            return;
        }

        var items = ReadMediaItems(worksheet, spec, result.Errors);
        var sheet = new LibraryExcelSheetResult
        {
            SheetName = worksheet.Name,
            MediaType = spec.MediaType
        };

        await using var context = await _dbContextFactory.CreateDbContextAsync();
        var candidates = await ImportCandidates.ForAsync(context.Set<TMedia>(), items.Select(i => i.Name),
            items.SelectMany(i => i.ExternalIds.Values));
        var mediaItems = await spec.LoadMedia(context, user.Id).Where(m => candidates.Ids.Contains(m.Id)).AsNoTracking().ToListAsync();
        var index = new MediaImportIndex<TMedia>(mediaItems);
        var seenRows = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var item in items)
        {
            var previewRow = new LibraryExcelPreviewRow
            {
                SheetName = worksheet.Name,
                MediaType = spec.MediaType,
                RowNumber = item.RowNumber,
                Name = item.Name,
                Status = item.Status,
                Source = item.Source,
                ExternalId = FormatExternalId(item.ExternalIds)
            };

            try
            {
                if (!seenRows.Add(GetLibraryImportKey(item)))
                {
                    previewRow.MediaAction = "Duplicate";
                    previewRow.LibraryAction = "Skip";
                    previewRow.ChangeType = "Duplicate";
                    result.DuplicateRows++;
                    sheet.DuplicateRows++;
                    result.RowsDetected++;
                    sheet.Rows++;
                    result.Rows.Add(previewRow);
                    continue;
                }

                var media = index.Find(item.Name, item.ExternalIds);
                if (media is null)
                {
                    previewRow.MediaAction = "Create";
                    previewRow.LibraryAction = "Create";
                    previewRow.ChangeType = "New";
                    result.CreatedMedia++;
                    result.CreatedLibraryItems++;
                    sheet.CreatedMedia++;
                    sheet.CreatedLibraryItems++;
                }
                else
                {
                    previewRow.MediaAction = "Update";
                    previewRow.ChangeType = "Updated";
                    result.UpdatedMedia++;
                    sheet.UpdatedMedia++;

                    if (spec.GetLibraryItems(media).Any(entry => entry.LuminaUserId == user.Id))
                    {
                        previewRow.LibraryAction = "Update";
                        result.UpdatedLibraryItems++;
                        sheet.UpdatedLibraryItems++;
                    }
                    else
                    {
                        previewRow.LibraryAction = "Create";
                        result.CreatedLibraryItems++;
                        sheet.CreatedLibraryItems++;
                    }
                }

                result.RowsDetected++;
                sheet.Rows++;
            }
            catch (Exception ex)
            {
                previewRow.Error = ex.Message;
                previewRow.ChangeType = "Error";
                result.Errors.Add($"{worksheet.Name} row {item.RowNumber}: {ex.Message}");
            }

            result.Rows.Add(previewRow);
        }

        result.Sheets.Add(sheet);
    }

    private static List<LibraryWorkbookItem> ReadMediaItems<TMedia, TMyMedia>(
        IXLWorksheet worksheet,
        LibrarySheetImportSpec<TMedia, TMyMedia> spec,
        List<string> errors)
        where TMedia : Media
        where TMyMedia : MyMedia
    {
        var headerMap = BuildHeaderMap(worksheet);
        if (!headerMap.ContainsKey("name"))
        {
            errors.Add($"{worksheet.Name}: The worksheet needs a 'Name' column.");
            return new List<LibraryWorkbookItem>();
        }

        var lastRow = worksheet.LastRowUsed()?.RowNumber() ?? 1;
        ValidateImportRowCount(lastRow - 1);
        var items = new List<LibraryWorkbookItem>();

        for (var row = 2; row <= lastRow; row++)
        {
            var name = GetText(worksheet, row, headerMap, "name");
            if (string.IsNullOrWhiteSpace(name))
            {
                continue;
            }

            try
            {
                items.Add(spec.BuildItem(worksheet, row, headerMap, name));
            }
            catch (Exception ex)
            {
                errors.Add($"{worksheet.Name} row {row}: {ex.Message}");
            }
        }

        return items;
    }

    private static IXLWorksheet? FindLibraryWorksheet(
        XLWorkbook workbook,
        string sheetName,
        bool allowFallback = false)
    {
        var worksheet = workbook.Worksheets.FirstOrDefault(sheet =>
            sheet.Name.Equals(sheetName, StringComparison.OrdinalIgnoreCase));
        if (worksheet is not null || !allowFallback)
        {
            return worksheet;
        }

        var hasKnownSheet = workbook.Worksheets.Any(sheet =>
            LibraryWorksheetNames.Any(knownSheet =>
                knownSheet.Equals(sheet.Name, StringComparison.OrdinalIgnoreCase)));
        return hasKnownSheet ? null : workbook.Worksheets.FirstOrDefault();
    }

    private static void EnsureExternalIds(Media media, IReadOnlyDictionary<ExternalMediaProvider, string> externalIds)
    {
        foreach (var candidateExternalId in externalIds)
        {
            if (media.ExternalIds.Any(externalId =>
                    externalId.Provider == candidateExternalId.Key
                    && externalId.ExternalId.Equals(candidateExternalId.Value, StringComparison.OrdinalIgnoreCase)))
            {
                continue;
            }

            media.ExternalIds.Add(new MediaExternalId
            {
                Provider = candidateExternalId.Key,
                ExternalId = candidateExternalId.Value
            });
        }
    }

    private static string GetLibraryImportKey(LibraryWorkbookItem item)
    {
        var externalId = GetPrimaryExternalId(item.ExternalIds);
        return externalId.HasValue
            ? $"{item.MediaType}:{externalId.Value.Key}:{externalId.Value.Value}"
            : $"{item.MediaType}:name:{item.Name.Trim()}";
    }

    private static string ResolveUniqueMediaName(string desired, HashSet<string> names, LibraryWorkbookItem item)
    {
        if (!names.Contains(desired))
        {
            names.Add(desired);
            return desired;
        }

        var externalId = GetPrimaryExternalId(item.ExternalIds);
        var suffix = externalId.HasValue
            ? $"{externalId.Value.Key} {externalId.Value.Value}"
            : "Import";
        var resolved = $"{desired} ({suffix})";
        names.Add(resolved);
        return resolved;
    }
}
