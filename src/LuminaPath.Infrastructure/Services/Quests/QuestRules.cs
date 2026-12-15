using LuminaPath.Core.Dtos;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Models;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.ModelServices;

internal static class QuestRules
{
    internal static async Task<int?> ResolveOwnedMyGameIdAsync(LuminaPathDbContext dbContext, string userId, int? myGameId)
    {
        if (!myGameId.HasValue)
        {
            return null;
        }

        var ownsGame = await dbContext.MyGames
            .AsNoTracking()
            .AnyAsync(myGame => myGame.Id == myGameId.Value && myGame.LuminaUserId == userId);

        return ownsGame ? myGameId.Value : null;
    }

    internal static async Task<int?> ResolveOwnedSkillIdAsync(LuminaPathDbContext dbContext, string userId, int? skillId)
    {
        if (!skillId.HasValue)
        {
            return null;
        }

        var ownsSkill = await dbContext.QuestSkills
            .AsNoTracking()
            .AnyAsync(skill => skill.Id == skillId.Value && skill.LuminaUserId == userId);

        return ownsSkill ? skillId.Value : null;
    }

    internal static async Task<int?> ResolveOwnedFolderIdAsync(LuminaPathDbContext dbContext, string userId, int? folderId)
    {
        if (!folderId.HasValue)
        {
            return null;
        }

        var ownsFolder = await dbContext.QuestFolders
            .AsNoTracking()
            .AnyAsync(folder => folder.Id == folderId.Value && folder.LuminaUserId == userId);

        return ownsFolder ? folderId.Value : null;
    }

    internal static async Task<QuestProfile> GetOrCreateProfileAsync(LuminaPathDbContext dbContext, string userId, DateTime now)
    {
        var profile = await dbContext.QuestProfiles
            .FirstOrDefaultAsync(p => p.LuminaUserId == userId);

        if (profile != null)
        {
            return profile;
        }

        profile = new QuestProfile
        {
            LuminaUserId = userId,
            CreatedAt = now,
            UpdatedAt = now
        };
        await dbContext.QuestProfiles.AddAsync(profile);
        return profile;
    }

    internal static List<string> NormalizeTags(List<string> tags)
    {
        return (tags ?? new())
            .Select(tag => (tag ?? string.Empty).Trim())
            .Where(tag => !string.IsNullOrWhiteSpace(tag))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Take(8)
            .ToList();
    }

    internal static int RewardFor(QuestType type)
    {
        return type switch
        {
            QuestType.Main => 150,
            QuestType.Faction => 100,
            _ => 75
        };
    }

    internal static int SkillRewardFor(QuestType type)
    {
        return type switch
        {
            QuestType.Main => 30,
            QuestType.Faction => 20,
            _ => 15
        };
    }

    internal static void UpdateStreakOnCompletion(QuestProfile profile, DateTime now)
    {
        var today = DateOnly.FromDateTime(now);
        var last = profile.LastCompletionDate;

        if (last == today)
        {
            return;
        }

        if (last is DateOnly previous && previous.AddDays(1) == today)
        {
            profile.CurrentStreakDays = Math.Max(1, profile.CurrentStreakDays + 1);
        }
        else
        {
            profile.CurrentStreakDays = 1;
        }

        profile.LastCompletionDate = today;
        if (profile.CurrentStreakDays > profile.LongestStreakDays)
        {
            profile.LongestStreakDays = profile.CurrentStreakDays;
        }
    }
}
