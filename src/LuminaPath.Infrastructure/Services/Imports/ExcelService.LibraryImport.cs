using ClosedXML.Excel;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Models;
using LuminaPath.Core.Models.Base;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.Imports;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.Imports;

public partial class ExcelService
{
    public async Task<LibraryExcelPreviewResult> PreviewLibraryWorkbookAsync(Stream stream, LuminaUser user)
    {
        await using var context = await _dbContextFactory.CreateDbContextAsync();
        return await StageWorkbookAsync(context, stream, user);
    }

    public async Task<LibraryExcelImportResult> ImportLibraryWorkbookAsync(Stream stream, LuminaUser user)
    {
        await using var context = await _dbContextFactory.CreateDbContextAsync();
        var staged = await StageWorkbookAsync(context, stream, user);
        var result = new LibraryExcelImportResult { DuplicateRows = staged.DuplicateRows };
        result.Errors.AddRange(staged.Errors);
        foreach (var row in staged.Rows.Where(r => r.ChangeType == "Duplicate"))
            result.Errors.Add($"{row.SheetName} row {row.RowNumber}: duplicate import row skipped.");

        // Keep every sheet in the same SaveChanges transaction. Only report committed counts.
        try
        {
            await context.SaveChangesAsync();
        }
        catch (DbUpdateException)
        {
            result.Errors.Insert(0, "The database could not save this workbook. No rows were imported.");
            return result;
        }

        foreach (var sheet in staged.Sheets)
        {
            sheet.Rows = sheet.CreatedMedia + sheet.UpdatedMedia;
            result.Sheets.Add(sheet);
            result.RowsImported += sheet.Rows;
        }
        result.CreatedMedia = staged.CreatedMedia;
        result.UpdatedMedia = staged.UpdatedMedia;
        result.CreatedLibraryItems = staged.CreatedLibraryItems;
        result.UpdatedLibraryItems = staged.UpdatedLibraryItems;
        return result;
    }

    private async Task<LibraryExcelPreviewResult> StageWorkbookAsync(
        LuminaPathDbContext context, Stream stream, LuminaUser user)
    {
        using var workbook = await OpenValidatedWorkbookAsync(stream);
        var result = new LibraryExcelPreviewResult();
        if (workbook.TryGetWorksheet("Games", out var games))
        {
            var items = ReadRows(games, "Game", result, BuildGameItem);
            ValidateParentLinks(games.Name, items.Select(i => (i.Item.ExportedId, i.Item.ParentGameId)));
            var staged = await _importPipeline.StageAsync(context, user, items.Select(i => i.Item).ToList());
            foreach (var ((item, preview), action) in items.Zip(staged.Rows))
            {
                preview.Source = action.Source;
                preview.Status = item.Status.HasValue ? FormatStatus(item.Status.Value) : string.Empty;
                preview.ExternalId = FormatExternalId(item.ExternalIds);
                preview.MediaAction = action.GameAction;
                preview.LibraryAction = action.LibraryAction;
                preview.ChangeType = action.ChangeType;
                preview.Error = action.Error;
            }
            result.Errors.AddRange(staged.Errors.Select(error => $"{games.Name}: {error}"));
        }

        await StageMediaAsync(context, workbook, user, result, AnimeSheet);
        await StageMediaAsync(context, workbook, user, result, MovieSheet);
        await StageMediaAsync(context, workbook, user, result, SeriesSheet);
        if (result.Sheets.Count == 0)
            throw new WorkbookValidationException("Use a library worksheet named Games, Animes, Movies or Series.");

        foreach (var sheet in result.Sheets)
        {
            var rows = result.Rows.Where(r => r.SheetName == sheet.SheetName).ToList();
            sheet.Rows = rows.Count;
            sheet.DuplicateRows = rows.Count(r => r.ChangeType == "Duplicate");
            sheet.CreatedMedia = rows.Count(r => r.MediaAction == "Create");
            sheet.UpdatedMedia = rows.Count(r => r.MediaAction == "Update");
            sheet.CreatedLibraryItems = rows.Count(r => r.LibraryAction == "Create");
            sheet.UpdatedLibraryItems = rows.Count(r => r.LibraryAction == "Update");
            result.RowsDetected += sheet.Rows;
            result.DuplicateRows += sheet.DuplicateRows;
            result.CreatedMedia += sheet.CreatedMedia;
            result.UpdatedMedia += sheet.UpdatedMedia;
            result.CreatedLibraryItems += sheet.CreatedLibraryItems;
            result.UpdatedLibraryItems += sheet.UpdatedLibraryItems;
        }
        return result;
    }

    private static List<(T Item, LibraryExcelPreviewRow Preview)> ReadRows<T>(
        IXLWorksheet sheet, string mediaType, LibraryExcelPreviewResult result, Func<WorkbookRow, string, T> read)
    {
        ValidateImportRowCount((sheet.LastRowUsed()?.RowNumber() ?? 1) - 1);
        var headers = BuildHeaderMap(sheet);
        result.Sheets.Add(new LibraryExcelSheetResult { SheetName = sheet.Name, MediaType = mediaType });
        var items = new List<(T, LibraryExcelPreviewRow)>();
        foreach (var source in sheet.RowsUsed().Where(r => r.RowNumber() > 1))
        {
            var row = new WorkbookRow(source, headers);
            var preview = new LibraryExcelPreviewRow { SheetName = sheet.Name, MediaType = mediaType, RowNumber = row.Number };
            result.Rows.Add(preview);
            try
            {
                preview.Name = row.Name();
                items.Add((read(row, preview.Name), preview));
            }
            catch (FormatException ex)
            {
                SetRowError(result, preview, ex.Message);
            }
        }
        return items;
    }

    private static void SetRowError(LibraryExcelPreviewResult result, LibraryExcelPreviewRow preview, string message)
    {
        preview.ChangeType = "Error";
        preview.Error = message;
        result.Errors.Add($"{preview.SheetName} row {preview.RowNumber}: {message}");
    }

    private static void ValidateParentLinks(string sheetName, IEnumerable<(int? Id, int? Parent)> rows)
    {
        var parents = new Dictionary<int, int?>();
        foreach (var (id, parent) in rows)
        {
            if (id.HasValue && !parents.TryAdd(id.Value, parent))
                throw new WorkbookValidationException($"{sheetName}: Duplicate Id {id}. Use unique IDs for parent links.");
        }

        var checkedIds = new HashSet<int>();
        foreach (var id in parents.Keys)
        {
            var path = new HashSet<int>();
            int? next = id;
            while (next is int current && !checkedIds.Contains(current) && parents.TryGetValue(current, out next))
            {
                if (!path.Add(current))
                    throw new WorkbookValidationException($"{sheetName}: Circular parent link at Id {current}.");
            }
            checkedIds.UnionWith(path);
        }
    }

    private static async Task StageMediaAsync<TMedia, TMyMedia>(
        LuminaPathDbContext context, XLWorkbook workbook, LuminaUser user, LibraryExcelPreviewResult result,
        LibrarySheetImportSpec<TMedia, TMyMedia> spec)
        where TMedia : Core.Models.Base.Media, new()
        where TMyMedia : MyMedia
    {
        if (!workbook.TryGetWorksheet(spec.SheetName, out var worksheet)) return;
        var items = ReadRows(worksheet, typeof(TMedia).Name, result, LibraryWorkbookItem.Read<TMedia>);
        if (items.Count == 0) return;
        ValidateParentLinks(worksheet.Name, items.Select(i => (i.Item.ExportedId, i.Item.ParentMediaId)));

        var candidateIds = await ImportCandidates.ForAsync(context.Set<TMedia>(), items.Select(i => i.Item.Name),
            items.SelectMany(i => i.Item.ExternalIds.Values));
        var mediaItems = await spec.LoadMedia(context, user.Id).Include(m => m.ExternalIds).AsSplitQuery()
            .Where(m => candidateIds.Contains(m.Id)).ToListAsync();
        var index = new MediaImportIndex<TMedia>(mediaItems);

        // Movies and series share a unique (provider, external ID) index in the database.
        var tmdbIds = items.Select(i => i.Item.ExternalIds.GetValueOrDefault(ExternalMediaProvider.Tmdb))
            .OfType<string>().ToArray();
        var otherTypeIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (tmdbIds.Length > 0)
        {
            var conflicts = await context.MediaExternalIds
                .Where(e => e.Provider == ExternalMediaProvider.Tmdb && tmdbIds.Contains(e.ExternalId) && !(e.Media is TMedia))
                .Select(e => e.ExternalId).ToListAsync();
            otherTypeIds.UnionWith(conflicts);
            otherTypeIds.UnionWith(context.MediaExternalIds.Local
                .Where(e => e.Provider == ExternalMediaProvider.Tmdb && e.Media is not TMedia).Select(e => e.ExternalId));
        }
        var seen = new HashSet<TMedia>();
        var importedByExportedId = new Dictionary<int, TMedia>();
        var parentLinks = new List<(TMedia Media, int ParentExportedId)>();

        foreach (var (item, preview) in items)
        {
            preview.ExternalId = FormatExternalId(item.ExternalIds);
            preview.Status = item.Status.HasValue ? FormatStatus(item.Status.Value) : string.Empty;
            if (item.ExternalIds.TryGetValue(ExternalMediaProvider.Tmdb, out var tmdbId) && otherTypeIds.Contains(tmdbId))
            {
                SetRowError(result, preview, $"TMDBId {tmdbId} already belongs to a different media type.");
                continue;
            }
            TMedia? media;
            try
            {
                media = index.Find(item.Name, item.ExternalIds);
            }
            catch (FormatException ex)
            {
                SetRowError(result, preview, ex.Message);
                continue;
            }

            if (media is not null && seen.Contains(media))
            {
                preview.MediaAction = preview.ChangeType = "Duplicate";
                preview.LibraryAction = "Skip";
                continue;
            }

            if (media is null)
            {
                media = new TMedia { Name = item.Name, Source = item.Source ?? "Excel" };
                context.Set<TMedia>().Add(media);
                preview.MediaAction = "Create";
                preview.ChangeType = "New";
            }
            else
            {
                preview.MediaAction = "Update";
                preview.ChangeType = "Updated";
            }

            seen.Add(media);
            foreach (var (provider, id) in item.ExternalIds)
            {
                if (!media.ExternalIds.Any(e => e.Provider == provider))
                    media.ExternalIds.Add(new MediaExternalId { Provider = provider, ExternalId = id });
            }
            index.Register(media);

            var entry = spec.LibraryItems(media)?.FirstOrDefault(e => e.LuminaUserId == user.Id);
            if (entry is null)
            {
                entry = spec.CreateLibraryItem(media);
                entry.LuminaUserId = user.Id;
                context.Set<TMyMedia>().Add(entry);
                preview.LibraryAction = "Create";
            }
            else
            {
                preview.LibraryAction = "Update";
            }

            item.Apply(media, entry);
            preview.Source = media.Source;
            if (item.ExportedId is int idValue) importedByExportedId[idValue] = media;
            if (item.ParentMediaId is int parentId) parentLinks.Add((media, parentId));
        }

        foreach (var (media, parentExportedId) in parentLinks)
        {
            if (importedByExportedId.TryGetValue(parentExportedId, out var parent) && parent != media)
                spec.SetParent?.Invoke(media, parent);
        }
    }
}
