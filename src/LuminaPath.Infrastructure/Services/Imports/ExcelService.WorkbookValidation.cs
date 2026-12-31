using ClosedXML.Excel;
using System.Buffers;
using System.Globalization;
using System.IO.Compression;
using System.Xml;

namespace LuminaPath.Infrastructure.Services.Imports;

public partial class ExcelService
{
    private const long MaxExpandedWorkbookBytes = 64L * 1024 * 1024;
    private const int MaxWorkbookPartBytes = 32 * 1024 * 1024;
    private const int MaxWorkbookParts = 256;
    private const int MaxWorksheetCount = 32;
    private const int MaxWorksheetRow = 25_000;
    private const int MaxWorkbookCells = 500_000;
    private const int MaxWorkbookXmlElements = 1_250_000;
    private const string ContentTypesPart = "[Content_Types].xml";
    private const string SpreadsheetNamespace = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    private const string StrictSpreadsheetNamespace = "http://purl.oclc.org/ooxml/spreadsheetml/main";
    private const string ContentTypesNamespace = "http://schemas.openxmlformats.org/package/2006/content-types";

    private static async Task<XLWorkbook> OpenValidatedWorkbookAsync(Stream stream)
    {
        if (stream.CanSeek)
        {
            ValidateWorkbookSize(stream.Length);
            return OpenValidatedWorkbook(stream);
        }

        using var copy = new MemoryStream();
        var buffer = ArrayPool<byte>.Shared.Rent(64 * 1024);
        try
        {
            int read;
            while ((read = await stream.ReadAsync(buffer.AsMemory())) > 0)
            {
                ValidateWorkbookSize(copy.Length + read);
                copy.Write(buffer, 0, read);
            }
        }
        finally
        {
            ArrayPool<byte>.Shared.Return(buffer, clearArray: true);
        }

        return OpenValidatedWorkbook(copy);
    }

    private static XLWorkbook OpenValidatedWorkbook(Stream stream)
    {
        try
        {
            stream.Position = 0;
            using (var archive = new ZipArchive(stream, ZipArchiveMode.Read, leaveOpen: true))
            {
                ValidateWorkbookArchive(archive);
            }

            stream.Position = 0;
            return new XLWorkbook(stream);
        }
        catch (Exception ex) when (ex is InvalidDataException or XmlException or FormatException or ArgumentException
            or DocumentFormat.OpenXml.Packaging.OpenXmlPackageException or FileFormatException
            or KeyNotFoundException or OverflowException or IndexOutOfRangeException
            || ex is InvalidOperationException and not WorkbookValidationException)
        {
            throw new WorkbookValidationException("The file could not be read as an Excel workbook.", ex);
        }
    }

    private static void ValidateWorkbookArchive(ZipArchive archive)
    {
        var entries = archive.Entries;
        if (entries.Count > MaxWorkbookParts)
        {
            throw new WorkbookValidationException("The workbook contains too many parts.");
        }

        long expandedBytes = 0;
        var largestPart = 0;
        foreach (var entry in entries)
        {
            if (entry.Length > MaxWorkbookPartBytes || entry.Length > MaxExpandedWorkbookBytes - expandedBytes)
            {
                throw new WorkbookValidationException("The workbook is too large after decompression.");
            }

            expandedBytes += entry.Length;
            largestPart = Math.Max(largestPart, (int)entry.Length);
        }

        var buffer = ArrayPool<byte>.Shared.Rent(largestPart);
        try
        {
            var limits = new WorkbookXmlLimits();
            var manifest = archive.GetEntry(ContentTypesPart);
            if (manifest is null)
                throw new WorkbookValidationException("The file is missing the Excel workbook manifest.");

            ValidatePart(manifest, buffer, limits, isManifest: true);

            foreach (var entry in entries)
            {
                if (entry != manifest)
                {
                    ValidatePart(entry, buffer, limits);
                }
            }
        }
        finally
        {
            ArrayPool<byte>.Shared.Return(buffer, clearArray: true);
        }
    }

    private static void ValidatePart(ZipArchiveEntry entry, byte[] buffer, WorkbookXmlLimits limits, bool isManifest = false)
    {
        using var content = entry.Open();
        var length = (int)entry.Length;
        if (content.ReadAtLeast(buffer.AsSpan(0, length), length, false) != length
            || content.ReadByte() != -1)
        {
            throw new WorkbookValidationException("The workbook has an invalid compressed part.");
        }

        if (isManifest || limits.IsXmlPart(entry.FullName))
        {
            using var xml = new MemoryStream(buffer, 0, length, writable: false);
            limits.ValidateXml(xml, isManifest);
        }
    }

    private sealed class WorkbookXmlLimits
    {
        private int _elements;
        private int _worksheets;
        private int _cells;
        private readonly Dictionary<string, bool> _partIsXml = new(StringComparer.OrdinalIgnoreCase);
        private readonly HashSet<string> _xmlExtensions = new(StringComparer.OrdinalIgnoreCase) { ".xml", ".rels", ".vml" };

        public bool IsXmlPart(string name)
        {
            var path = NormalizePartName(name);
            return _partIsXml.TryGetValue(path, out var isXml)
                ? isXml
                : _xmlExtensions.Contains(Path.GetExtension(path));
        }

        public void ValidateXml(Stream stream, bool isManifest)
        {
            using var reader = XmlReader.Create(stream, new XmlReaderSettings
            {
                DtdProcessing = DtdProcessing.Prohibit,
                XmlResolver = null,
                MaxCharactersInDocument = MaxWorkbookPartBytes
            });
            reader.MoveToContent();
            var spreadsheetNamespace = reader.NamespaceURI;
            var worksheet = reader.LocalName == "worksheet"
                && spreadsheetNamespace is SpreadsheetNamespace or StrictSpreadsheetNamespace;
            if (worksheet && ++_worksheets > MaxWorksheetCount)
            {
                throw new WorkbookValidationException("The workbook contains too many worksheets.");
            }

            var rows = 0;
            do
            {
                if (reader.NodeType != XmlNodeType.Element)
                {
                    continue;
                }

                if (++_elements > MaxWorkbookXmlElements || reader.Depth > 64)
                {
                    throw new WorkbookValidationException("The workbook contains too much structured data.");
                }

                if (isManifest && reader.Depth == 1 && reader.NamespaceURI == ContentTypesNamespace)
                {
                    ReadPartType(reader);
                }

                if (!worksheet || reader.NamespaceURI != spreadsheetNamespace)
                {
                    continue;
                }

                if (reader.LocalName == "c" && ++_cells > MaxWorkbookCells)
                {
                    throw new WorkbookValidationException("The workbook contains too many cells.");
                }

                if (reader.LocalName == "row" && (++rows > MaxWorksheetRow || !IsSupportedRow(reader)))
                {
                    throw new WorkbookValidationException("A worksheet exceeds the workbook row limit.");
                }
            }
            while (reader.Read());
        }

        private static bool IsSupportedRow(XmlReader reader)
        {
            var row = reader.GetAttribute("r");
            return row is null
                || (int.TryParse(row, NumberStyles.None, CultureInfo.InvariantCulture, out var rowNumber)
                    && rowNumber is > 0 and <= MaxWorksheetRow);
        }

        private void ReadPartType(XmlReader reader)
        {
            var contentType = reader.GetAttribute("ContentType");
            if (contentType is null)
            {
                return;
            }

            var isXml = contentType.EndsWith("+xml", StringComparison.OrdinalIgnoreCase)
                || contentType.EndsWith("/xml", StringComparison.OrdinalIgnoreCase)
                || contentType.Equals("application/vnd.openxmlformats-officedocument.vmlDrawing", StringComparison.OrdinalIgnoreCase);
            if (reader.LocalName == "Override" && reader.GetAttribute("PartName") is { } name)
            {
                _partIsXml[NormalizePartName(name)] = isXml;
            }
            else if (isXml && reader.LocalName == "Default" && reader.GetAttribute("Extension") is { } extension)
            {
                _xmlExtensions.Add("." + extension);
            }
        }

        private static string NormalizePartName(string name) => Uri.UnescapeDataString(name).TrimStart('/');
    }
}

public sealed class WorkbookValidationException(string message, Exception? innerException = null)
    : InvalidOperationException(message, innerException);
