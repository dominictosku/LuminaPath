using LuminaPath.Core.Enums;
using LuminaPath.Core.Models;
using LuminaPath.Infrastructure.Identity;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.Imports;

public sealed partial class GameImportPipeline(IDbContextFactory<LuminaPathDbContext> dbContextFactory)
{
    public async Task<GameImportPreviewResult> PreviewAsync(
        LuminaUser user,
        IEnumerable<GameImportItem> items,
        CancellationToken cancellationToken = default)
    {
        await using var context = await dbContextFactory.CreateDbContextAsync(cancellationToken);
        return await StageAsync(context, user, items.ToList(), cancellationToken);
    }

    public async Task<GameImportResult> ImportAsync(
        LuminaUser user,
        IEnumerable<GameImportItem> items,
        CancellationToken cancellationToken = default)
    {
        await using var context = await dbContextFactory.CreateDbContextAsync(cancellationToken);
        var staged = await StageAsync(context, user, items.ToList(), cancellationToken);
        var result = new GameImportResult();
        result.Errors.AddRange(staged.Errors);
        foreach (var row in staged.Rows.Where(row => row.ChangeType == "Duplicate"))
            result.Errors.Add($"Row {row.RowNumber}: duplicate import row skipped.");

        try
        {
            await context.SaveChangesAsync(cancellationToken);
            result.RowsImported = staged.Rows.Count(row => row.ChangeType is "New" or "Updated");
            result.CreatedGames = staged.CreatedGames;
            result.UpdatedGames = staged.UpdatedGames;
            result.CreatedMyGames = staged.CreatedMyGames;
            result.UpdatedMyGames = staged.UpdatedMyGames;
        }
        catch (DbUpdateException)
        {
            result.SaveFailed = true;
            result.Errors.Insert(0, "Database save failed. No games were imported.");
        }
        return result;
    }

    // The caller owns the context so a workbook can save all sheets together.
    internal async Task<GameImportPreviewResult> StageAsync(
        LuminaPathDbContext context, LuminaUser user, IReadOnlyList<GameImportItem> rows,
        CancellationToken cancellationToken = default)
    {
        var result = new GameImportPreviewResult();
        if (rows.Count == 0) return result;

        var candidateIds = await ImportCandidates.ForAsync(context.Games, rows.Select(i => i.Name.Trim()),
            rows.SelectMany(i => GetExternalIds(i).Select(id => id.Value)), cancellationToken);
        var games = await LoadGames(context, user.Id).Where(g => candidateIds.Contains(g.Id)).ToListAsync(cancellationToken);
        var index = new MediaImportIndex<Game>(games);
        var seen = new HashSet<Game>();
        var importedByExportedId = new Dictionary<int, Game>();
        var parentLinks = new List<(Game Game, int ParentExportedId)>();

        foreach (var item in rows)
        {
            var preview = new GameImportPreviewItem
            {
                RowNumber = item.RowNumber ?? result.Rows.Count + 2,
                Name = item.Name,
                Source = item.Source,
                ExternalId = item.ExternalId ?? string.Empty
            };
            result.Rows.Add(preview);
            Game? game;
            try
            {
                if (string.IsNullOrWhiteSpace(item.Name)) throw new FormatException("Name is required.");
                if (item.Name.Trim().Length > 100) throw new FormatException("Game name exceeds 100 characters.");
                if (item.ExternalProvider == ExternalMediaProvider.Psn &&
                    (string.IsNullOrWhiteSpace(item.ExternalId) || item.ExternalId.Length > 128))
                    throw new FormatException("A valid PlayStation title ID is required.");
                game = index.Find(item.Name.Trim(), GetExternalIds(item));
            }
            catch (FormatException ex)
            {
                preview.Error = ex.Message;
                preview.ChangeType = "Error";
                result.Errors.Add($"Row {preview.RowNumber}: {ex.Message}");
                continue;
            }

            result.RowsDetected++;
            if (game is not null && seen.Contains(game))
            {
                preview.MatchedGameName = game.Name;
                preview.GameAction = preview.ChangeType = "Duplicate";
                preview.LibraryAction = "Skip";
                result.DuplicateRows++;
                continue;
            }

            var isNewGame = game is null;
            bool gameChanged;
            if (isNewGame)
            {
                game = new Game { Name = item.Name.Trim(), Source = string.IsNullOrWhiteSpace(item.Source) ? "Excel" : item.Source };
                context.Games.Add(game);
                preview.GameAction = "Create";
                result.CreatedGames++;
                ApplyNewGameValues(game, item, preview.Changes);
                gameChanged = true;
            }
            else
            {
                preview.MatchedGameName = game!.Name;
                preview.GameAction = "Update";
                gameChanged = ApplyGameChanges(game, item, preview.Changes);
            }

            seen.Add(game);
            if (EnsureExternalId(game, item, preview.Changes))
            {
                gameChanged = true;
            }
            index.Register(game);

            var myGame = game.MyGames?.FirstOrDefault(entry => entry.LuminaUserId == user.Id);
            var isNewMyGame = myGame is null;
            bool myGameChanged;
            if (isNewMyGame)
            {
                myGame = new MyGame { Game = game, LuminaUserId = user.Id, Status = GameStatus.Planned };
                context.MyGames.Add(myGame);
                preview.LibraryAction = "Create";
                result.CreatedMyGames++;
                ApplyNewMyGameValues(myGame, item, preview.Changes);
                myGameChanged = true;
            }
            else
            {
                preview.LibraryAction = "Update";
                myGameChanged = ApplyMyGameChanges(myGame!, item, preview.Changes);
            }

            if (isNewGame || isNewMyGame)
            {
                preview.ChangeType = "New";
                if (!isNewGame && gameChanged)
                {
                    result.UpdatedGames++;
                }
            }
            else if (gameChanged || myGameChanged)
            {
                preview.ChangeType = "Updated";
                if (gameChanged)
                {
                    result.UpdatedGames++;
                }
                result.UpdatedMyGames++;
            }
            else
            {
                preview.ChangeType = "Unchanged";
                result.UnchangedRows++;
            }

            preview.Source = game.Source;
            if (item.ExportedId is int id) importedByExportedId[id] = game;
            if (item.ParentGameId is int parentId) parentLinks.Add((game, parentId));
        }

        foreach (var (game, parentExportedId) in parentLinks)
        {
            if (importedByExportedId.TryGetValue(parentExportedId, out var parent) && parent != game)
                game.ParentGame = parent;
        }
        return result;
    }
}
