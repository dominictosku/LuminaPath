using LuminaPath.Core.Dtos;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Models;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.ModelServices;

internal static class QuestRecurrenceService
{
    internal static async Task<Quest?> SpawnNextRecurrenceAsync(LuminaPathDbContext dbContext, string userId, Quest source, DateTime now)
    {
        var series = source.QuestSeriesId.HasValue || source.QuestSeries != null
            ? await EnsureQuestSeriesAsync(dbContext, userId, source, now)
            : null;
        var recurrence = series?.Recurrence ?? source.Recurrence;
        if (recurrence is not (QuestRecurrence.Daily or QuestRecurrence.Weekly or QuestRecurrence.Monthly))
        {
            return null;
        }

        series ??= await EnsureQuestSeriesAsync(dbContext, userId, source, now);
        // Only the next open occurrence should project the rest of the series.
        // Reopening and completing this one again must not advance the schedule.
        source.ProjectsQuestSeries = false;
        var anchor = series.DueDate ?? source.DueDate ?? source.CompletedAt ?? now;
        var duration = series.ScheduledEndAt - series.ScheduledStartAt;
        while (true)
        {
            if (series.ScheduledStartAt is { } start)
            {
                series.ScheduledStartAt = ShiftForRecurrence(start, recurrence);
                // Shifting the end independently can collapse a Jan 30–31 block in February.
                series.ScheduledEndAt = series.ScheduledStartAt + duration;
                anchor = series.ScheduledStartAt.Value.Date;
            }
            else
            {
                anchor = ShiftForRecurrence(anchor, recurrence);
            }
            series.DueDate = NormalizeDate(anchor);
            series.UpdatedAt = now;
            var occurrenceDay = anchor.Date;
            var nextDay = occurrenceDay.AddDays(1);
            var existing = await dbContext.Quests
                .FirstOrDefaultAsync(q =>
                    q.LuminaUserId == userId
                    && q.QuestSeriesId == series.Id
                    && q.SeriesOccurrenceDate >= occurrenceDay
                    && q.SeriesOccurrenceDate < nextDay);
            if (existing is null) break;

            // An individually moved occurrence may have been finished ahead of time.
            if (existing.Completed) continue;
            existing.ProjectsQuestSeries = true;
            existing.UpdatedAt = now;
            return existing;
        }

        var nextSort = await dbContext.Quests
            .Where(q => q.LuminaUserId == userId && q.Type == series.Type)
            .Select(q => (int?)q.SortOrder)
            .MaxAsync() ?? -1;

        var clone = new Quest
        {
            LuminaUserId = userId,
            Title = series.Title,
            Notes = series.Notes,
            Type = series.Type,
            Priority = series.Priority,
            Recurrence = series.Recurrence,
            DueDate = series.DueDate,
            ScheduledStartAt = series.ScheduledStartAt,
            ScheduledEndAt = series.ScheduledEndAt,
            QuestSeries = series,
            OverridesQuestSeries = false,
            SeriesOccurrenceDate = series.DueDate,
            ProjectsQuestSeries = true,
            Tags = new List<string>(series.Tags ?? new List<string>()),
            RewardXp = series.RewardXp,
            Completed = false,
            CreatedAt = now,
            UpdatedAt = now,
            SortOrder = nextSort + 1,
            MyGameId = series.MyGameId,
            SkillId = series.SkillId,
            QuestFolderId = series.QuestFolderId
        };

        await dbContext.Quests.AddAsync(clone);
        return clone;
    }

    internal static async Task<QuestSeries> EnsureQuestSeriesAsync(
        LuminaPathDbContext dbContext,
        string userId,
        Quest source,
        DateTime now)
    {
        if (source.QuestSeries != null)
        {
            source.SeriesOccurrenceDate ??= source.DueDate ?? ScheduleDueDate(source.ScheduledStartAt);
            return source.QuestSeries;
        }

        if (source.QuestSeriesId.HasValue)
        {
            var existing = await dbContext.QuestSeries
                .FirstOrDefaultAsync(series => series.Id == source.QuestSeriesId.Value && series.LuminaUserId == userId);
            if (existing != null)
            {
                source.QuestSeries = existing;
                source.SeriesOccurrenceDate ??= source.DueDate ?? ScheduleDueDate(source.ScheduledStartAt);
                return existing;
            }
        }

        var series = CreateSeriesFromQuest(source, now);
        await dbContext.QuestSeries.AddAsync(series);
        source.QuestSeries = series;
        source.OverridesQuestSeries = false;
        source.SeriesOccurrenceDate = source.DueDate ?? ScheduleDueDate(source.ScheduledStartAt);
        source.ProjectsQuestSeries = true;
        return series;
    }

    internal static QuestSeries CreateSeriesFromQuest(Quest source, DateTime now)
    {
        return new QuestSeries
        {
            LuminaUserId = source.LuminaUserId,
            Title = source.Title,
            Notes = source.Notes,
            Type = source.Type,
            Priority = source.Priority,
            Recurrence = source.Recurrence,
            DueDate = source.DueDate,
            ScheduledStartAt = source.ScheduledStartAt,
            ScheduledEndAt = source.ScheduledEndAt,
            Tags = new List<string>(source.Tags ?? new List<string>()),
            RewardXp = source.RewardXp,
            CreatedAt = now,
            UpdatedAt = now,
            MyGameId = source.MyGameId,
            SkillId = source.SkillId,
            QuestFolderId = source.QuestFolderId
        };
    }

    internal static void ApplySeriesToQuest(Quest quest, QuestSeries series)
    {
        quest.Title = series.Title;
        quest.Notes = series.Notes;
        quest.Type = series.Type;
        quest.Priority = series.Priority;
        quest.Recurrence = series.Recurrence;
        quest.DueDate = series.DueDate;
        quest.ScheduledStartAt = series.ScheduledStartAt;
        quest.ScheduledEndAt = series.ScheduledEndAt;
        quest.Tags = new List<string>(series.Tags ?? new List<string>());
        quest.RewardXp = series.RewardXp;
        quest.MyGameId = series.MyGameId;
        quest.SkillId = series.SkillId;
        quest.QuestFolderId = series.QuestFolderId;
        quest.QuestSeries = series;
        quest.OverridesQuestSeries = false;
        quest.SeriesOccurrenceDate = series.DueDate ?? ScheduleDueDate(series.ScheduledStartAt);
    }

    internal static bool TryResolveOccurrenceSchedule(
        QuestSeries series,
        DateTime occurrenceDate,
        QuestOccurrenceCreateDto dto,
        out DateTime? scheduledStartAt,
        out DateTime? scheduledEndAt,
        out string error)
    {
        scheduledStartAt = null;
        scheduledEndAt = null;
        error = string.Empty;

        if (dto.ScheduledStartAt.HasValue || dto.ScheduledEndAt.HasValue)
        {
            return TryBuildSchedule(dto.ScheduledStartAt, dto.ScheduledEndAt, out scheduledStartAt, out scheduledEndAt, out error);
        }

        if (!series.ScheduledStartAt.HasValue || !series.ScheduledEndAt.HasValue)
        {
            error = "Recurring quest needs a schedule before an occurrence can be edited";
            return false;
        }

        var sourceStart = NormalizeDate(series.ScheduledStartAt)!.Value;
        var sourceEnd = NormalizeDate(series.ScheduledEndAt)!.Value;
        var duration = sourceEnd - sourceStart;
        if (duration <= TimeSpan.Zero)
        {
            error = "Recurring quest schedule is invalid";
            return false;
        }

        scheduledStartAt = DateTime.SpecifyKind(occurrenceDate.Date + sourceStart.TimeOfDay, DateTimeKind.Utc);
        scheduledEndAt = scheduledStartAt.Value.Add(duration);
        return true;
    }

    internal static DateTime ShiftForRecurrence(DateTime value, QuestRecurrence recurrence)
    {
        return recurrence switch
        {
            QuestRecurrence.Daily => value.AddDays(1),
            QuestRecurrence.Weekly => value.AddDays(7),
            QuestRecurrence.Monthly => value.AddMonths(1),
            _ => value
        };
    }

    internal static DateTime? NormalizeDate(DateTime? value)
    {
        if (!value.HasValue)
        {
            return null;
        }

        var date = value.Value;
        return date.Kind == DateTimeKind.Utc
            ? date
            : DateTime.SpecifyKind(date.ToUniversalTime(), DateTimeKind.Utc);
    }

    internal static DateTime? NormalizeDueDate(DateTime? value)
    {
        // The date picker sends midnight without an offset. Its day must not
        // depend on the server's time zone. Scheduled times are still instants.
        return value is { } date && date.TimeOfDay == TimeSpan.Zero
            ? NormalizeDateOnly(date)
            : NormalizeDate(value);
    }

    internal static DateTime NormalizeDateOnly(DateTime value)
    {
        return DateTime.SpecifyKind(value.Date, DateTimeKind.Utc);
    }

    internal static DateTime? ScheduleDueDate(DateTime? scheduledStartAt)
    {
        if (!scheduledStartAt.HasValue)
        {
            return null;
        }

        var start = NormalizeDate(scheduledStartAt)!.Value;
        return DateTime.SpecifyKind(start.Date, DateTimeKind.Utc);
    }

    internal static bool TryBuildSchedule(
        DateTime? scheduledStartAt,
        DateTime? scheduledEndAt,
        out DateTime? normalizedStart,
        out DateTime? normalizedEnd,
        out string error)
    {
        normalizedStart = NormalizeDate(scheduledStartAt);
        normalizedEnd = NormalizeDate(scheduledEndAt);
        error = string.Empty;

        if (!normalizedStart.HasValue && !normalizedEnd.HasValue)
        {
            return true;
        }

        if (!normalizedStart.HasValue || !normalizedEnd.HasValue)
        {
            error = "Scheduled start and end are required together";
            return false;
        }

        if (normalizedEnd.Value <= normalizedStart.Value)
        {
            error = "Scheduled end must be after scheduled start";
            return false;
        }

        return true;
    }
}
