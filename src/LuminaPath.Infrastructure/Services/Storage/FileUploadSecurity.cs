using System.Text;

namespace LuminaPath.Infrastructure.Services.Storage;

public sealed record RasterImageType(string ContentType, string Extension);

/// <summary>
/// Shared file-upload and file-serving security checks used by both API
/// (<c>FilesController</c>) and Blazor (<c>DocumentService</c>) paths so
/// active web content (SVG/HTML/JS) can never be stored or served inline
/// from the application origin.
/// </summary>
public static class FileUploadSecurity
{
    private static readonly HashSet<string> BlockedExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".svg",
        ".svgz",
        ".html",
        ".htm",
        ".xhtml",
        ".shtml",
        ".mhtml",
        ".js",
        ".mjs",
        ".cjs",
    };

    private static readonly HashSet<string> BlockedContentTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "image/svg+xml",
        "text/html",
        "application/xhtml+xml",
        "application/javascript",
        "text/javascript",
        "application/x-javascript",
        "text/ecmascript",
    };

    private static readonly HashSet<string> SafeInlineRasterTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "image/png",
        "image/jpeg",
        "image/gif",
        "image/webp",
        "image/bmp",
        "image/avif",
        "image/apng",
    };

    public static RasterImageType? DetectAllowedRasterImage(Stream stream)
    {
        var startPosition = stream.CanSeek ? stream.Position : 0;
        Span<byte> header = stackalloc byte[16];
        var read = stream.Read(header);
        if (stream.CanSeek)
        {
            stream.Position = startPosition;
        }

        if (StartsWith(header, read, [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))
        {
            return new RasterImageType("image/png", ".png");
        }

        if (StartsWith(header, read, [0xFF, 0xD8, 0xFF]))
        {
            return new RasterImageType("image/jpeg", ".jpg");
        }

        if (StartsWith(header, read, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61])
            || StartsWith(header, read, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))
        {
            return new RasterImageType("image/gif", ".gif");
        }

        if (read >= 12
            && MatchesAt(header, read, 0, [0x52, 0x49, 0x46, 0x46])
            && MatchesAt(header, read, 8, [0x57, 0x45, 0x42, 0x50]))
        {
            return new RasterImageType("image/webp", ".webp");
        }

        if (StartsWith(header, read, [0x42, 0x4D]))
        {
            return new RasterImageType("image/bmp", ".bmp");
        }

        return null;
    }

    public static bool IsActiveWebContent(string? fileName, string? contentType, Stream? stream = null)
    {
        if (!string.IsNullOrWhiteSpace(fileName))
        {
            var ext = Path.GetExtension(fileName);
            if (!string.IsNullOrEmpty(ext) && BlockedExtensions.Contains(ext))
            {
                return true;
            }
        }

        if (!string.IsNullOrWhiteSpace(contentType))
        {
            var mediaType = contentType.Split(';', 2)[0].Trim();
            if (BlockedContentTypes.Contains(mediaType))
            {
                return true;
            }
        }

        if (stream is not null && stream.CanSeek)
        {
            var startPosition = stream.Position;
            var buffer = new byte[512];
            var read = stream.Read(buffer, 0, buffer.Length);
            stream.Position = startPosition;

            if (read > 0)
            {
                var snippet = Encoding.UTF8.GetString(buffer, 0, read).TrimStart('\uFEFF', ' ', '\t', '\r', '\n');
                if (snippet.Contains("<svg", StringComparison.OrdinalIgnoreCase)
                    || snippet.Contains("<!doctype html", StringComparison.OrdinalIgnoreCase)
                    || snippet.Contains("<html", StringComparison.OrdinalIgnoreCase)
                    || snippet.Contains("<script", StringComparison.OrdinalIgnoreCase)
                    || snippet.Contains("<xhtml", StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }
        }

        return false;
    }

    public static bool IsSafeInlineContentType(string? contentType)
    {
        if (string.IsNullOrWhiteSpace(contentType))
        {
            return false;
        }

        var mediaType = contentType.Split(';', 2)[0].Trim();
        return SafeInlineRasterTypes.Contains(mediaType);
    }

    public static bool IsValidStorageFileName(string? fileName)
    {
        if (string.IsNullOrWhiteSpace(fileName) || fileName.Length > 260)
        {
            return false;
        }

        if (fileName.Contains("..", StringComparison.Ordinal)
            || fileName.Contains('/')
            || fileName.Contains('\\')
            || fileName.Contains('"'))
        {
            return false;
        }

        foreach (var ch in fileName)
        {
            if (char.IsControl(ch))
            {
                return false;
            }
        }

        return true;
    }

    private static bool StartsWith(ReadOnlySpan<byte> value, int bytesRead, ReadOnlySpan<byte> expected)
    {
        return MatchesAt(value, bytesRead, 0, expected);
    }

    private static bool MatchesAt(ReadOnlySpan<byte> value, int bytesRead, int offset, ReadOnlySpan<byte> expected)
    {
        if (bytesRead < offset + expected.Length)
        {
            return false;
        }

        for (var i = 0; i < expected.Length; i++)
        {
            if (value[offset + i] != expected[i])
            {
                return false;
            }
        }

        return true;
    }
}
