using LuminaPath.Core.Dtos;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Models;
using Microsoft.AspNetCore.Components.Web;
using MudBlazor;

namespace LuminaPath.Features.Pages;

internal static class QuestPresentation
{
    internal enum QuestFilter
    {
        Today,
        Upcoming,
        Inbox,
        All
    }

    internal static string CompletionMessage(QuestMutationResultDto mutation)
    {
        var message = $"+{mutation.Quest.RewardXp} XP earned";
        if (mutation.AwardedSkillXp is int skillXp)
        {
            message += $" · +{skillXp} skill XP";
        }
        if (mutation.SpawnedQuest is not null)
        {
            message += " · next recurrence created";
        }
        return message;
    }

    internal static List<string> ParseTags(string tags)
    {
        return tags
            .Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Take(8)
            .ToList();
    }

    internal static bool IsToday(DateTime? value) => IsSameDay(value, DateTime.Today);

    internal static bool IsOverdue(DateTime? value) => value.HasValue && value.Value.Date < DateTime.Today;

    internal static bool IsSameDay(DateTime? value, DateTime day) => value.HasValue && value.Value.Date == day.Date;

    internal static string DueState(QuestDto quest)
    {
        if (quest.DueDate is null) return "inbox";
        if (IsOverdue(quest.DueDate)) return "overdue";
        if (IsToday(quest.DueDate)) return "today";
        return quest.DueDate.Value.Date <= DateTime.Today.AddDays(3) ? "soon" : "later";
    }

    internal static string DueDateLabel(QuestDto quest)
    {
        if (quest.DueDate is null) return "Inbox";
        var date = quest.DueDate.Value.Date;
        var today = DateTime.Today;
        if (date == today) return "Today";
        if (date == today.AddDays(1)) return "Tomorrow";
        if (date == today.AddDays(-1)) return "Yesterday";
        var diff = (date - today).Days;
        if (diff < -1 && diff >= -7) return $"{Math.Abs(diff)}d overdue";
        if (diff > 1 && diff <= 7) return $"In {diff}d";
        return date.ToString("MMM d");
    }

    internal static string TypeLabel(QuestType type) => type switch
    {
        QuestType.Main => "Main",
        QuestType.Faction => "Faction",
        _ => "Sub"
    };

    internal static string PriorityLabel(QuestPriority priority) => priority switch
    {
        QuestPriority.High => "High",
        QuestPriority.Low => "Low",
        _ => "Medium"
    };

    internal static string RecurrenceLabel(QuestRecurrence recurrence) => recurrence switch
    {
        QuestRecurrence.Daily => "Daily",
        QuestRecurrence.Weekly => "Weekly",
        QuestRecurrence.Monthly => "Monthly",
        _ => "No repeat"
    };

    internal static string FilterLabel(QuestFilter filter) => filter switch
    {
        QuestFilter.Today => "Focus",
        QuestFilter.Upcoming => "Upcoming",
        QuestFilter.Inbox => "Inbox",
        _ => "All"
    };

    internal static string FilterIcon(QuestFilter filter) => filter switch
    {
        QuestFilter.Today => Icons.Material.Filled.Today,
        QuestFilter.Upcoming => Icons.Material.Filled.Event,
        QuestFilter.Inbox => Icons.Material.Filled.LibraryBooks,
        _ => Icons.Material.Filled.FilterList
    };

    internal static string TypeIcon(QuestType type) => type switch
    {
        QuestType.Main => Icons.Material.Filled.Map,
        QuestType.Faction => Icons.Material.Filled.Groups,
        _ => Icons.Material.Filled.Flag
    };

    internal static int GetDisplayRewardXp(QuestDto quest) => quest.RewardXp > 0
        ? quest.RewardXp
        : quest.Type switch
        {
            QuestType.Main => 50,
            QuestType.Faction => 35,
            _ => 25
        };

    internal static string TypeColor(QuestType type) => type switch
    {
        QuestType.Main => "#f59e0b",
        QuestType.Faction => "#a855f7",
        _ => "#0ea5e9"
    };

    internal static int SkillLevel(QuestSkillDto skill)
    {
        return (skill.Xp / 100) + 1;
    }

    internal static int SkillProgress(QuestSkillDto skill)
    {
        return skill.Xp % 100;
    }

    internal static string ToMudIcon(string icon)
    {
        return icon switch
        {
            var value when value == Icons.Material.Filled.Brush => Icons.Material.Filled.Brush,
            var value when value == Icons.Material.Filled.Restaurant => Icons.Material.Filled.Restaurant,
            var value when value == Icons.Material.Filled.MenuBook => Icons.Material.Filled.MenuBook,
            var value when value == Icons.Material.Filled.Code => Icons.Material.Filled.Code,
            "brush-outline" => Icons.Material.Filled.Brush,
            "restaurant-outline" => Icons.Material.Filled.Restaurant,
            "book-outline" => Icons.Material.Filled.MenuBook,
            _ => Icons.Material.Filled.Code
        };
    }

    internal static string ToFormIcon(string icon)
    {
        return ToMudIcon(icon);
    }
}
