using LuminaPath.Core.Enums;
using Microsoft.VisualBasic.FileIO;
using System.Text.RegularExpressions;

namespace LuminaPath.Infrastructure.Services.Imports;

public partial class ExcelService
{
    private static void ValidateWorkbookSize(long bytes)
    {
        if (bytes > MaxWorkbookBytes)
        {
            throw new WorkbookValidationException($"Workbook is too large. Maximum allowed size is {MaxWorkbookBytes / (1024 * 1024)} MiB.");
        }
    }

    private static void ValidateImportRowCount(int dataRows)
    {
        if (dataRows > MaxImportRows)
        {
            throw new WorkbookValidationException($"A worksheet contains too many rows. Maximum allowed data rows per sheet: {MaxImportRows}.");
        }
    }

    private static IEnumerable<string> SplitList(string value)
    {
        return value.Split([',', ';', '|'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
    }

    private static string FormatGenres(IEnumerable<string> genres)
    {
        return string.Join(", ", genres.Select(genre => genre.IndexOfAny([',', ';', '|', '"', '\r', '\n']) < 0
            ? genre
            : "\"" + genre.Replace("\"", "\"\"") + "\""));
    }

    private static List<string> ParseGenres(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return [];
        if (!value.Contains('"')) return SplitList(value).ToList();

        using var parser = new TextFieldParser(new StringReader(value));
        parser.SetDelimiters(",", ";", "|");
        try
        {
            var fields = parser.ReadFields();
            if (!parser.EndOfData) throw new FormatException("Use commas between genres.");
            return fields?.Where(field => !string.IsNullOrWhiteSpace(field)).ToList() ?? [];
        }
        catch (MalformedLineException ex)
        {
            throw new FormatException("Check the quotation marks in Genre.", ex);
        }
    }

    private static string FormatExternalId(IReadOnlyDictionary<ExternalMediaProvider, string> externalIds)
    {
        if (externalIds.Count == 0) return string.Empty;
        var (provider, id) = externalIds.First();
        return $"{provider}:{id}";
    }

    private static string FormatStatus(GameStatus status)
    {
        return status switch
        {
            GameStatus.OnHold => "On-Hold",
            GameStatus.StoryComplete => "Story Complete",
            GameStatus.MainGame => "Main Game",
            _ => status.ToString()
        };
    }

    private static string FormatStatus(MediaStatus status)
    {
        return status switch
        {
            MediaStatus.OnHold => "On-Hold",
            _ => status.ToString()
        };
    }

    private static GameStatus ParseStatus(string value)
    {
        var normalized = NormalizeToken(value);
        return normalized switch
        {
            "onhold" => GameStatus.OnHold,
            "planned" => GameStatus.Planned,
            "playing" or "inprogress" => GameStatus.Playing,
            "storycomplete" => GameStatus.StoryComplete,
            "completed" or "complete" => GameStatus.Completed,
            "maingame" => GameStatus.MainGame,
            _ => throw new FormatException($"Unknown game status '{value}'.")
        };
    }

    private static MediaStatus ParseMediaStatus(string value)
    {
        var normalized = NormalizeToken(value);
        return normalized switch
        {
            "onhold" => MediaStatus.OnHold,
            "planned" => MediaStatus.Planned,
            "watching" or "playing" or "inprogress" => MediaStatus.Watching,
            "completed" or "complete" => MediaStatus.Completed,
            "dropped" => MediaStatus.Dropped,
            _ => throw new FormatException($"Unknown media status '{value}'.")
        };
    }

    private static string FormatPlatforms(Platforms platforms)
    {
        return platforms == 0
            ? string.Empty
            : string.Join(", ", Enum.GetValues<Platforms>().Where(platform => platforms.HasFlag(platform)));
    }

    private static Platforms ParsePlatforms(string value)
    {
        Platforms result = 0;

        foreach (var platform in SplitList(value))
        {
            var normalized = NormalizeToken(platform);
            result |= normalized switch
            {
                "playstation4" or "ps4" => Platforms.Playstation4,
                "playstation5" or "ps5" => Platforms.Playstation5,
                "switch" or "nintendoswitch" => Platforms.Switch,
                "pc" => Platforms.PC,
                "xbox" => Platforms.XBOX,
                _ => throw new FormatException($"Unknown platform '{platform}'.")
            };
        }

        return result;
    }

    private static string NormalizeToken(string value)
    {
        return Regex.Replace(value ?? string.Empty, "[^a-zA-Z0-9]", string.Empty).ToLowerInvariant();
    }
}
