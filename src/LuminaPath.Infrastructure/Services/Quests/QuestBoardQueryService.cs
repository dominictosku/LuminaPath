using static LuminaPath.Infrastructure.Services.ModelServices.QuestRules;
using LuminaPath.Core.Dtos;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Models;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.ModelServices;

internal static class QuestBoardQueryService
{
    internal static async Task<QuestBoardDto> GetBoardAsync(IDbContextFactory<LuminaPathDbContext> factory, string userId)
    {
        await using var dbContext = await factory.CreateDbContextAsync();

        var profile = await dbContext.QuestProfiles
            .AsNoTracking()
            .Include(p => p.Achievements)
            .FirstOrDefaultAsync(profile => profile.LuminaUserId == userId);

        var quests = await LoadQuestDtos(dbContext, userId);
        var skills = await QuestSkillService.LoadSkillDtos(dbContext, userId);
        var folders = await QuestFolderService.LoadFolderDtosAsync(dbContext, userId);

        return new QuestBoardDto
        {
            Xp = profile?.TotalXp ?? 0,
            CurrentStreakDays = profile?.CurrentStreakDays ?? 0,
            LongestStreakDays = profile?.LongestStreakDays ?? 0,
            LastCompletionDate = profile?.LastCompletionDate?.ToDateTime(TimeOnly.MinValue),
            Quests = quests,
            Skills = skills,
            Folders = folders,
            Achievements = profile?.Achievements
                .OrderByDescending(a => a.UnlockedAt)
                .Select(ProjectAchievementDto)
                .ToList() ?? []
        };
    }

    internal static async Task<List<QuestDto>> GetQuestsForMyGameAsync(IDbContextFactory<LuminaPathDbContext> factory, string userId, int myGameId)
    {
        await using var dbContext = await factory.CreateDbContextAsync();

        if (await ResolveOwnedMyGameIdAsync(dbContext, userId, myGameId) is null)
        {
            return [];
        }

        var quests = await QueryQuestDetails(dbContext, userId)
            .Where(quest => quest.MyGameId == myGameId)
            .OrderBy(quest => quest.SortOrder)
            .ThenBy(quest => quest.Id)
            .ToListAsync();

        return quests.Select(ProjectQuestDto).ToList();
    }

    private static IQueryable<Quest> QueryQuestDetails(LuminaPathDbContext dbContext, string userId)
    {
        return dbContext.Quests
            .AsNoTracking()
            .Include(q => q.MyGame).ThenInclude(myGame => myGame!.Game)
            .Include(q => q.Skill)
            .Include(q => q.QuestFolder)
            .Include(q => q.QuestSeries)
            .Include(q => q.Subtasks)
            .Where(q => q.LuminaUserId == userId);
    }

    internal static async Task<QuestMutationResultDto> BuildMutationResultAsync(
        LuminaPathDbContext dbContext,
        string userId,
        int questId,
        int? spawnedId = null)
    {
        var quest = await QueryQuestDetails(dbContext, userId)
            .FirstAsync(q => q.Id == questId);

        QuestDto? spawned = null;
        if (spawnedId is int sid)
        {
            var spawnedEntity = await QueryQuestDetails(dbContext, userId)
                .FirstOrDefaultAsync(q => q.Id == sid);
            if (spawnedEntity != null)
            {
                spawned = ProjectQuestDto(spawnedEntity);
            }
        }

        var profile = await dbContext.QuestProfiles
            .AsNoTracking()
            .FirstOrDefaultAsync(p => p.LuminaUserId == userId);

        return new QuestMutationResultDto
        {
            Quest = ProjectQuestDto(quest),
            SpawnedQuest = spawned,
            TotalXp = profile?.TotalXp ?? 0,
            CurrentStreakDays = profile?.CurrentStreakDays ?? 0,
            LongestStreakDays = profile?.LongestStreakDays ?? 0
        };
    }

    private static QuestDto ProjectQuestDto(Quest quest)
    {
        return new QuestDto
        {
            Id = quest.Id,
            Title = quest.Title,
            Notes = quest.Notes,
            Type = quest.Type,
            Priority = quest.Priority,
            Recurrence = quest.Recurrence,
            DueDate = quest.DueDate,
            ScheduledStartAt = quest.ScheduledStartAt,
            ScheduledEndAt = quest.ScheduledEndAt,
            QuestSeriesId = quest.QuestSeriesId,
            OverridesQuestSeries = quest.OverridesQuestSeries,
            SeriesOccurrenceDate = quest.SeriesOccurrenceDate,
            ProjectsQuestSeries = quest.ProjectsQuestSeries,
            SeriesRecurrence = quest.QuestSeries?.Recurrence,
            SeriesScheduledStartAt = quest.QuestSeries?.ScheduledStartAt,
            SeriesScheduledEndAt = quest.QuestSeries?.ScheduledEndAt,
            Tags = quest.Tags ?? new(),
            RewardXp = quest.RewardXp,
            Completed = quest.Completed,
            CompletedAt = quest.CompletedAt,
            CreatedAt = quest.CreatedAt,
            UpdatedAt = quest.UpdatedAt,
            SortOrder = quest.SortOrder,
            MyGameId = quest.MyGameId,
            GameName = quest.MyGame == null ? null : quest.MyGame.Game!.Name,
            SkillId = quest.SkillId,
            SkillName = quest.Skill == null ? null : quest.Skill.Name,
            QuestFolderId = quest.QuestFolderId,
            FolderName = quest.QuestFolder?.Name,
            FolderEmoji = quest.QuestFolder?.Emoji,
            Subtasks = (quest.Subtasks ?? new())
                .OrderBy(s => s.SortOrder)
                .ThenBy(s => s.Id)
                .Select(s => new QuestSubtaskDto
                {
                    Id = s.Id,
                    Title = s.Title,
                    Completed = s.Completed,
                    CompletedAt = s.CompletedAt,
                    SortOrder = s.SortOrder
                })
                .ToList()
        };
    }

    internal static AchievementDto ProjectAchievementDto(Achievement achievement)
    {
        var def = AchievementCatalog.TryGet(achievement.Code);
        return new AchievementDto
        {
            Code = achievement.Code,
            Title = def?.Title ?? achievement.Code,
            Description = def?.Description ?? string.Empty,
            Icon = def?.Icon ?? "trophy-outline",
            UnlockedAt = achievement.UnlockedAt
        };
    }

    private static async Task<List<QuestDto>> LoadQuestDtos(LuminaPathDbContext dbContext, string userId)
    {
        var quests = await QueryQuestDetails(dbContext, userId)
            .OrderBy(quest => quest.SortOrder)
            .ThenBy(quest => quest.Id)
            .ToListAsync();

        return quests.Select(ProjectQuestDto).ToList();
    }
}
