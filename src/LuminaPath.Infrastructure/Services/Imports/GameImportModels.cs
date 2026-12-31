using LuminaPath.Core.Enums;

namespace LuminaPath.Infrastructure.Services.Imports;

public sealed class GameImportItem
{
    public int? RowNumber { get; set; }

    public int? ExportedId { get; set; }

    public string Name { get; set; } = string.Empty;

    public string Source { get; set; } = "Import";

    public string? Description { get; set; }

    public List<string> Genres { get; set; } = new();

    public DateTime? ReleaseDate { get; set; }

    public Platforms Platforms { get; set; }

    public int? Playtime { get; set; }

    public int? ParentGameId { get; set; }

    public ExternalMediaProvider? ExternalProvider { get; set; }

    public string? ExternalId { get; set; }

    public Dictionary<ExternalMediaProvider, string> ExternalIds { get; set; } = new();

    public GameStatus? Status { get; set; } = GameStatus.Planned;

    public int? Priority { get; set; } = 0;

    public short? Rating { get; set; }

    public DateTime? StartDate { get; set; }

    public DateTime? EndDate { get; set; }

    public double? TimeSpend { get; set; }

    public DateTime? FirstPlayed { get; set; }

    public DateTime? LastPlayed { get; set; }

    public double? TrackedHours { get; set; }

    public string? PersonalNotes { get; set; }
}

public sealed class GameImportResult
{
    public bool SaveFailed { get; set; }

    public int RowsImported { get; set; }

    public int CreatedGames { get; set; }

    public int UpdatedGames { get; set; }

    public int CreatedMyGames { get; set; }

    public int UpdatedMyGames { get; set; }

    public List<string> Errors { get; } = new();
}

public sealed class GameImportPreviewResult
{
    public int RowsDetected { get; set; }

    public int DuplicateRows { get; set; }

    public int UnchangedRows { get; set; }

    public int CreatedGames { get; set; }

    public int UpdatedGames { get; set; }

    public int CreatedMyGames { get; set; }

    public int UpdatedMyGames { get; set; }

    public List<GameImportPreviewItem> Rows { get; } = new();

    public List<string> Errors { get; } = new();
}

public sealed class GameImportPreviewItem
{
    public int RowNumber { get; set; }

    public string Name { get; set; } = string.Empty;

    public string? MatchedGameName { get; set; }

    public string Source { get; set; } = string.Empty;

    public string ExternalId { get; set; } = string.Empty;

    public string GameAction { get; set; } = string.Empty;

    public string LibraryAction { get; set; } = string.Empty;

    public string ChangeType { get; set; } = string.Empty;

    public string Error { get; set; } = string.Empty;

    public List<GameImportFieldChange> Changes { get; } = new();
}

public sealed class GameImportFieldChange
{
    public string Field { get; set; } = string.Empty;

    public string Scope { get; set; } = string.Empty;

    public string? PreviousValue { get; set; }

    public string? NewValue { get; set; }
}
