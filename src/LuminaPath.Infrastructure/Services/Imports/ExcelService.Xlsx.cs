using ClosedXML.Excel;
using LuminaPath.Core.Enums;
using LuminaPath.Infrastructure.Helper;
using LuminaPath.Infrastructure.Services.Imports;
using System.Globalization;

namespace LuminaPath.Infrastructure.Services.Imports;

public partial class ExcelService
{
    private static Dictionary<string, int> BuildHeaderMap(IXLWorksheet worksheet)
    {
        var map = new Dictionary<string, int>();
        foreach (var cell in worksheet.Row(1).CellsUsed())
        {
            if (cell.HasFormula || cell.DataType == XLDataType.Error)
                throw new WorkbookValidationException($"{worksheet.Name}: Use plain text column headings.");

            var header = NormalizeToken(cell.GetString());
            if (header == "timespend") header = "timespent";
            if (header.Length > 0 && !map.TryAdd(header, cell.Address.ColumnNumber))
                throw new WorkbookValidationException($"{worksheet.Name}: Duplicate column '{cell.GetString()}'.");
        }

        if (!map.ContainsKey("name"))
            throw new WorkbookValidationException($"{worksheet.Name}: The worksheet needs a 'Name' column.");

        return map;
    }

    private sealed class WorkbookRow(IXLRow row, Dictionary<string, int> headers)
    {
        public int Number => row.RowNumber();

        private IXLCell? Cell(string header)
        {
            if (!headers.TryGetValue(NormalizeToken(header), out var column)) return null;
            var cell = row.Cell(column);
            if (cell.HasFormula || cell.DataType == XLDataType.Error)
                throw new FormatException($"{header} must contain a value. Replace formulas or Excel errors before importing.");
            return cell.IsEmpty() ? null : cell;
        }

        public string? Text(string header, bool trim = true)
        {
            var cell = Cell(header);
            if (cell is null) return null;
            var value = cell.DataType == XLDataType.Text ? cell.GetString() : cell.GetFormattedString(CultureInfo.InvariantCulture);
            return string.IsNullOrWhiteSpace(value) ? null : trim ? value.Trim() : value;
        }

        public string Name()
        {
            var name = Text("Name") ?? throw new FormatException("Name is required.");
            if (name.Length > 100) throw new FormatException("Name exceeds 100 characters.");
            return name;
        }

        public double? Hours(string header)
        {
            var number = NumericValue(header);
            if (number < 0) throw new FormatException($"{header} cannot be negative.");
            return number;
        }

        public int? Integer(string header, int minimum = 0, int maximum = int.MaxValue)
        {
            if (NumericValue(header) is not double number) return null;
            if (number != Math.Truncate(number) || number < minimum || number > maximum)
                throw new FormatException($"{header} must be a whole number between {minimum} and {maximum}.");
            return (int)number;
        }

        private double? NumericValue(string header)
        {
            var cell = Cell(header);
            if (cell is null) return null;
            if (cell.DataType == XLDataType.Number) return cell.GetDouble();
            if (cell.DataType == XLDataType.Text)
            {
                var text = cell.GetString().Trim();
                if (text.Length == 0) return null;
                // Accept a decimal comma, but never interpret it as a thousands separator.
                if (double.TryParse(text.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var number)
                    && double.IsFinite(number)) return number;
            }
            throw new FormatException($"{header} must be a number.");
        }

        public DateTime? Date(string header)
        {
            var cell = Cell(header);
            if (cell is null) return null;
            if (cell.DataType == XLDataType.DateTime) return UtcDateTime.Normalize(cell.GetDateTime());
            if (cell.DataType == XLDataType.Number && cell.GetDouble() is >= 1 and < 2958466)
            {
                var serial = cell.GetDouble();
                if (row.Worksheet.Workbook.Use1904DateSystem) serial += 1462;
                if (serial < 2958466) return UtcDateTime.Normalize(DateTime.FromOADate(serial < 60 ? serial + 1 : serial));
            }
            if (cell.DataType == XLDataType.Text)
            {
                var text = cell.GetString().Trim();
                if (text.Length == 0) return null;
                string[] formats = ["yyyy-MM-dd", "d.M.yyyy", "M/d/yyyy", "d.M.yyyy HH:mm", "d.M.yyyy HH:mm:ss",
                    "yyyy-MM-dd HH:mm", "yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd'T'HH:mm:ss.FFFFFFFK"];
                if (DateTime.TryParseExact(text, formats, CultureInfo.InvariantCulture,
                        DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var date)) return date;
            }
            throw new FormatException($"{header} must be an Excel date or a date such as 2025-01-31.");
        }

        public void AddId(Dictionary<ExternalMediaProvider, string> ids, ExternalMediaProvider provider, string header)
        {
            var cell = Cell(header);
            if (cell is null) return;
            string? id;
            if (cell.DataType == XLDataType.Number)
            {
                var number = cell.GetDouble();
                if (number < 0 || number >= 1e15 || number != Math.Truncate(number))
                    throw new FormatException($"{header} must be text or a whole number with at most 15 digits.");

                var format = cell.Style.NumberFormat.Format;
                id = number.ToString(format.Length > 0 && format.All(c => c == '0') ? format : "0", CultureInfo.InvariantCulture);
            }
            else if (cell.DataType == XLDataType.Text)
            {
                id = Text(header);
            }
            else
            {
                throw new FormatException($"{header} must be text or a whole number.");
            }
            if (id?.Length > 128) throw new FormatException($"{header} exceeds 128 characters.");
            if (id is not null) ids.Add(provider, id);
        }
    }

    private static GameImportItem BuildGameItem(WorkbookRow row, string name)
    {
        var ids = new Dictionary<ExternalMediaProvider, string>();
        row.AddId(ids, ExternalMediaProvider.Psn, "PSNId");
        row.AddId(ids, ExternalMediaProvider.Steam, "SteamId");
        row.AddId(ids, ExternalMediaProvider.Igdb, "IGDBId");
        row.AddId(ids, ExternalMediaProvider.Rawg, "RAWGId");
        return new GameImportItem
        {
            RowNumber = row.Number,
            ExportedId = row.Integer("Id", 1),
            Name = name,
            Description = row.Text("Description", trim: false),
            Source = row.Text("Source") ?? string.Empty,
            ReleaseDate = row.Date("Release Date"),
            Platforms = ParsePlatforms(row.Text("Platform") ?? string.Empty),
            Genres = ParseGenres(row.Text("Genre")),
            Playtime = row.Integer("Playtime"),
            ParentGameId = row.Integer("Parent Game Id", 1),
            ExternalIds = ids,
            Status = row.Text("Status") is { } status ? ParseStatus(status) : null,
            Priority = row.Integer("Priority", 0, 4),
            Rating = (short?)row.Integer("Rating", 1, 10),
            StartDate = row.Date("Start Date"),
            EndDate = row.Date("End Date"),
            TimeSpend = row.Hours("Time Spent"),
            FirstPlayed = row.Date("First Played"),
            LastPlayed = row.Date("Last Played"),
            TrackedHours = row.Hours("Tracked Hours"),
            PersonalNotes = row.Text("Personal Notes", trim: false)
        };
    }
}
