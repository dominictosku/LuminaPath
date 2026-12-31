using LuminaPath.Core.Entities.Results;
using LuminaPath.Core.Interfaces;
using LuminaPath.Core.Models.Base;
using LuminaPath.Infrastructure.Services.Auditing;

namespace LuminaPath.Infrastructure.Services.Media.Base;

public abstract partial class MediaModelService<TMedia, TUserMedia> : GenericModelService<TMedia>
    where TMedia : Core.Models.Base.Media
    where TUserMedia : MyMedia, IMyMedia
{
    private sealed record MediaAuditSnapshot(
        string Name,
        string? Description,
        DateTime? ReleaseDate,
        string Source,
        string Genres);

    private static MediaAuditSnapshot CaptureAuditSnapshot(TMedia media)
    {
        return new MediaAuditSnapshot(
            media.Name,
            media.Description,
            media.ReleaseDate,
            media.Source,
            FormatGenres(media.Genres));
    }

    private static Dictionary<string, object?> MediaChanges(MediaAuditSnapshot existing, TMedia updated)
    {
        return AuditLogService.Changes(
            ("Name", existing.Name, updated.Name),
            ("Description", existing.Description, updated.Description),
            ("ReleaseDate", existing.ReleaseDate, updated.ReleaseDate),
            ("Source", existing.Source, updated.Source),
            ("Genres", existing.Genres, FormatGenres(updated.Genres)));
    }

    private static string FormatGenres(IEnumerable<string>? genres)
    {
        return genres is null ? string.Empty : string.Join(", ", genres);
    }

    private static string FailureMessage(FailedResult failure)
    {
        return string.Join("; ", failure.errorMessage);
    }

    protected Task AuditMediaAsync(
        string action,
        string outcome,
        TMedia media,
        string? errorMessage = null,
        object? changes = null)
    {
        return AuditMediaAsync(
            action,
            outcome,
            media.Id > 0 ? media.Id.ToString() : null,
            media.Name,
            errorMessage,
            changes);
    }

    private Task AuditMediaAsync(
        string action,
        string outcome,
        string? targetId,
        string? targetName,
        string? errorMessage = null,
        object? changes = null)
    {
        if (_auditLog is null)
        {
            return Task.CompletedTask;
        }

        return _auditLog.RecordAsync(new AuditLogEntry
        {
            Category = AuditCategories.Media,
            Action = action,
            Outcome = outcome,
            TargetType = typeof(TMedia).Name,
            TargetId = targetId,
            TargetName = targetName,
            Changes = changes,
            Metadata = new
            {
                source = "MediaModelService",
                mediaType = typeof(TMedia).Name
            },
            ErrorMessage = errorMessage
        });
    }
}
