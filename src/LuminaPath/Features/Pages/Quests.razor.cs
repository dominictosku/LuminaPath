using static LuminaPath.Features.Pages.QuestPresentation;
using LuminaPath.Components.Dialogs;
using LuminaPath.Core.Entities.Results;
using LuminaPath.Core.Dtos;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Models;
using Microsoft.AspNetCore.Components.Web;
using MudBlazor;

namespace LuminaPath.Features.Pages;

public partial class Quests : IDisposable
{
    private readonly CancellationTokenSource _disposeCts = new();
    private enum PageMode
    {
        Quests,
        Skills
    }

    private QuestBoardDto _board = new();
    private PageMode _mode = PageMode.Quests;
    private QuestFilter _filter = QuestFilter.Today;
    private bool _loading = true;
    private bool _loadFailed;
    private bool _saving;
    private bool HasFilters => !string.IsNullOrWhiteSpace(_searchQuery) || _tagFilter is not null;
    private string _quickAddTitle = string.Empty;
    private QuestType _quickAddType = QuestType.Sub;
    private QuestPriority _quickAddPriority = QuestPriority.Medium;
    private QuestRecurrence _quickAddRecurrence = QuestRecurrence.None;
    private DateTime? _quickAddDue;
    private int? _quickAddGameId;
    private int? _quickAddSkillId;
    private bool _quickAddAdvancedOpen;
    private string _searchQuery = string.Empty;
    private string? _tagFilter;
    private int? _expandedQuestId;
    private QuestEditDraft? _editDraft;
    private readonly Dictionary<int, string> _subtaskDrafts = new();
    private List<MyGame> _library = [];
    private string _newSkillName = string.Empty;
    private string _newSkillIcon = "code-slash-outline";
    private string _newSkillColor = "#1f6f50";
    private readonly Dictionary<int, string> _newNodeNames = new();
    private int? _editingSkillId;
    private int _temporaryId = -1;
    private int? _celebratingQuestId;

    private int Level => Math.Max(1, (_board.Xp / 200) + 1);
    private int XpIntoLevel => _board.Xp % 200;
    private string Title => Level >= 15 ? "Legend" : Level >= 10 ? "Master" : Level >= 6 ? "Adept" : Level >= 3 ? "Apprentice" : "Initiate";
    private int CompletedQuestCount => _board.Quests.Count(quest => quest.Completed);
    private bool IsQuickAddDueToday => IsToday(_quickAddDue);
    private bool IsQuickAddDueTomorrow => IsSameDay(_quickAddDue, DateTime.Today.AddDays(1));
    private QuestDto? NextQueuedQuest => _board.Quests
        .Where(quest => !quest.Completed && !IsToday(quest.DueDate) && !IsOverdue(quest.DueDate))
        .OrderBy(quest => quest.DueDate is null)
        .ThenBy(quest => quest.DueDate)
        .ThenByDescending(quest => quest.Priority)
        .ThenBy(quest => quest.SortOrder)
        .FirstOrDefault();
    private List<string> AvailableTags => _board.Quests
        .SelectMany(quest => quest.Tags)
        .Where(tag => !string.IsNullOrWhiteSpace(tag))
        .Distinct(StringComparer.OrdinalIgnoreCase)
        .OrderBy(tag => tag)
        .ToList();
    private List<QuestDto> VisibleQuests => ApplySearchAndTag(FilterBaseQuests(_filter)).ToList();
    private List<QuestSection> QuestSections => BuildQuestSections();

    protected override async Task OnInitializedAsync()
    {
        await base.OnInitializedAsync();

        await LoadAsync();
    }

    private async Task LoadAsync()
    {
        _loading = true;
        _loadFailed = false;
        try
        {
            if (string.IsNullOrWhiteSpace(UserId))
            {
                _loadFailed = true;
                return;
            }
            _board = await QuestService.GetBoardAsync(UserId);
            _library = await MyGameService.GetMyMedia(UserId);
        }
        catch (Exception ex)
        {
            Logger.LogWarning(ex, "Could not load the quest board");
            _loadFailed = true;
        }
        finally
        {
            _loading = false;
        }
    }

    // Quest and skill writes share the board's XP. Serialize them, including Enter submissions.
    private async Task RunChangeAsync(Func<string, Task> change)
    {
        if (_loading || _loadFailed || _saving || string.IsNullOrWhiteSpace(UserId)) return;
        _saving = true;
        try
        {
            await change(UserId);
        }
        catch (Exception ex)
        {
            Logger.LogWarning(ex, "Could not save quest board changes");
            Snackbar.Add("Couldn’t save your changes. Please try again.", Severity.Error);
        }
        finally
        {
            _saving = false;
        }
    }

    private Task OnQuickAddKeyDown(KeyboardEventArgs args)
        => args.Key == "Enter" && !args.Repeat ? AddQuest() : Task.CompletedTask;

    private Task AddQuest() => RunChangeAsync(async user =>
    {
        var title = _quickAddTitle.Trim();
        if (title.Length == 0) return;

        var result = await QuestService.CreateAsync(user, new QuestCreateDto
        {
            Title = title,
            Type = _quickAddType,
            Priority = _quickAddPriority,
            Recurrence = _quickAddRecurrence,
            DueDate = _quickAddDue,
            MyGameId = _quickAddGameId,
            SkillId = _quickAddSkillId
        });
        if (ApplyResult(result) is not { } mutation) return;
        _quickAddTitle = string.Empty;
        Reveal(mutation.Quest);
        Snackbar.Add("Quest added", Severity.Success);
    });

    private void ClearFilters()
    {
        _searchQuery = string.Empty;
        _tagFilter = null;
    }

    private void Reveal(QuestDto quest)
    {
        if (_filter != QuestFilter.All) _filter = LaneFor(quest);
        if (HasFilters && !ApplySearchAndTag([quest]).Any()) ClearFilters();
    }

    private void SetQuickAddToday() => _quickAddDue = DateTime.Today;
    private void SetQuickAddTomorrow() => _quickAddDue = DateTime.Today.AddDays(1);
    private void ResetQuickAddDue() => _quickAddDue = null;

    private Task ToggleQuest(QuestDto quest) => RunChangeAsync(async user =>
    {
        var result = await QuestService.UpdateAsync(user, quest.Id, new QuestUpdateDto { Completed = !quest.Completed });
        if (ApplyResult(result, quest.Id) is not { } mutation) return;
        if (mutation.Quest.Completed)
        {
            _celebratingQuestId = quest.Id;
            _ = ClearCelebrationAfterDelayAsync(quest.Id);
        }
        Snackbar.Add(mutation.Quest.Completed ? CompletionMessage(mutation) : "Quest reopened", Severity.Success);
    });

    private void ToggleExpand(QuestDto quest)
    {
        if (_saving) return;
        if (_expandedQuestId == quest.Id)
        {
            CancelEdit();
            return;
        }

        _expandedQuestId = quest.Id;
        _editDraft = QuestEditDraft.From(quest);
    }

    private void CancelEdit()
    {
        _expandedQuestId = null;
        _editDraft = null;
    }

    private Task SaveEdit(QuestDto quest) => RunChangeAsync(async user =>
    {
        if (_editDraft is null || _expandedQuestId != quest.Id) return;
        var update = new QuestUpdateDto
        {
            Title = _editDraft.Title,
            Notes = _editDraft.Notes,
            Type = _editDraft.Type,
            Priority = _editDraft.Priority,
            EditScope = quest.QuestSeriesId.HasValue && _editDraft.EditSeries ? QuestEditScope.Series : QuestEditScope.Occurrence,
            Recurrence = _editDraft.Recurrence,
            DueDate = _editDraft.DueDate,
            ClearDueDate = _editDraft.DueDate is null,
            Tags = ParseTags(_editDraft.Tags),
            MyGameId = _editDraft.MyGameId,
            ClearMyGame = _editDraft.MyGameId is null,
            SkillId = _editDraft.SkillId,
            ClearSkill = _editDraft.SkillId is null
        };
        AlignSchedule(quest, update);
        var result = await QuestService.UpdateAsync(user, quest.Id, update);

        if (ApplyResult(result, quest.Id) is not { } saved) return;
        CancelEdit();
        Reveal(saved.Quest);
        Snackbar.Add("Quest updated", Severity.Success);
    });

    private Task PullNextQuestToToday() => RunChangeAsync(async user =>
    {
        if (_filter != QuestFilter.Today || HasFilters || NextQueuedQuest is not { } quest) return;
        var update = new QuestUpdateDto { DueDate = DateTime.Today, EditScope = QuestEditScope.Occurrence };
        AlignSchedule(quest, update);
        var result = await QuestService.UpdateAsync(user, quest.Id, update);
        if (ApplyResult(result, quest.Id) is not null) Snackbar.Add("Scheduled for today", Severity.Success);
    });

    private static void AlignSchedule(QuestDto quest, QuestUpdateDto update)
    {
        if (quest.ScheduledStartAt is not { } start || quest.ScheduledEndAt is not { } end ||
            quest.DueDate?.Date == update.DueDate?.Date) return;
        if (update.DueDate is not { } due)
        {
            update.ClearSchedule = true;
            return;
        }
        var shift = due.Date - start.Date;
        update.ScheduledStartAt = start + shift;
        update.ScheduledEndAt = end + shift;
    }

    private async Task<bool> ConfirmDeleteAsync(string kind, string title)
    {
        var parameters = new DialogParameters<ConfirmationDialog>
        {
            { dialog => dialog.TitleText, $"Delete {kind}?" },
            { dialog => dialog.ContentText, $"Delete “{title}”? This cannot be undone." }
        };
        var dialog = await Dialogs.ShowAsync<ConfirmationDialog>("Confirm deletion", parameters,
            new DialogOptions { CloseOnEscapeKey = true, MaxWidth = MaxWidth.ExtraSmall, FullWidth = true });
        return await dialog.Result is { Canceled: false };
    }

    private void RemoveQuest(int id)
    {
        _board.Quests.RemoveAll(q => q.Id == id);
        _subtaskDrafts.Remove(id);
        if (_expandedQuestId == id) CancelEdit();
        if (_tagFilter is not null && !AvailableTags.Contains(_tagFilter, StringComparer.OrdinalIgnoreCase))
            _tagFilter = null;
    }

    private Task DeleteQuest(QuestDto quest) => RunChangeAsync(async user =>
    {
        if (!await ConfirmDeleteAsync("quest", quest.Title)) return;
        var result = await QuestService.DeleteAsync(user, quest.Id);
        if (result.Match(_ => true, failure => ReportFailure(failure, quest.Id)))
        {
            RemoveQuest(quest.Id);
            Snackbar.Add("Quest deleted", Severity.Success);
        }
    });

    private Task OnSubtaskKeyDown(KeyboardEventArgs args, QuestDto quest)
        => args.Key == "Enter" && !args.Repeat ? AddSubtask(quest) : Task.CompletedTask;

    private Task AddSubtask(QuestDto quest) => RunChangeAsync(async user =>
    {
        var title = SubtaskDraft(quest.Id).Trim();
        if (title.Length == 0) return;
        var result = await Subtasks.AddSubtaskAsync(user, quest.Id, new QuestSubtaskCreateDto { Title = title });
        if (ApplyResult(result, quest.Id) is not null) _subtaskDrafts.Remove(quest.Id);
    });

    private Task ToggleSubtask(QuestDto quest, QuestSubtaskDto subtask) => RunChangeAsync(async user =>
    {
        var result = await Subtasks.UpdateSubtaskAsync(user, quest.Id, subtask.Id, new QuestSubtaskUpdateDto
        {
            Completed = !subtask.Completed
        });
        ApplyResult(result);
    });

    private Task DeleteSubtask(QuestDto quest, QuestSubtaskDto subtask) => RunChangeAsync(async user =>
    {
        var result = await Subtasks.DeleteSubtaskAsync(user, quest.Id, subtask.Id);
        if (result.Match(_ => true, error => error.Kind == FailureKind.NotFound || ReportFailure(error)))
            quest.Subtasks.RemoveAll(s => s.Id == subtask.Id);
    });

    private Task SaveSkill() => RunChangeAsync(async user =>
    {
        var name = _newSkillName.Trim();
        if (name.Length == 0) return;
        var draft = SkillDraft();
        if (_editingSkillId is int id)
        {
            var skill = draft.Skills.Single(s => s.Id == id);
            skill.Name = name;
            skill.Icon = _newSkillIcon;
            skill.Color = _newSkillColor;
        }
        else
        {
            draft.Skills.Add(new QuestSkillDto
            {
                Id = _temporaryId--,
                Name = name,
                Icon = _newSkillIcon,
                Color = _newSkillColor,
                Nodes =
                [
                    new() { Id = _temporaryId--, Name = "First practice", SortOrder = 0 },
                    new() { Id = _temporaryId--, Name = "Weekly streak", SortOrder = 1 },
                    new() { Id = _temporaryId--, Name = "Personal project", SortOrder = 2 }
                ]
            });
        }

        await SaveSkillsAsync(user, draft, _editingSkillId is null ? "Skill added" : "Skill updated");
        CancelSkillEdit();
    });

    private void EditSkill(QuestSkillDto skill)
    {
        _editingSkillId = skill.Id;
        _newSkillName = skill.Name;
        _newSkillIcon = ToFormIcon(skill.Icon);
        _newSkillColor = skill.Color;
    }

    private void CancelSkillEdit()
    {
        _editingSkillId = null;
        _newSkillName = string.Empty;
        _newSkillIcon = "code-slash-outline";
        _newSkillColor = "#1f6f50";
    }

    private Task DeleteSkill(QuestSkillDto skill) => RunChangeAsync(async user =>
    {
        if (!await ConfirmDeleteAsync("skill", skill.Name)) return;
        var draft = SkillDraft();
        draft.Skills.RemoveAll(s => s.Id == skill.Id);
        await SaveSkillsAsync(user, draft, "Skill deleted");
        if (_editingSkillId == skill.Id) CancelSkillEdit();
        if (_quickAddSkillId == skill.Id) _quickAddSkillId = null;
        if (_editDraft?.SkillId == skill.Id) _editDraft.SkillId = null;
        _newNodeNames.Remove(skill.Id);
    });

    private Task TrainSkill(QuestSkillDto skill) => RunChangeAsync(async user =>
    {
        var draft = SkillDraft();
        draft.Skills.Single(s => s.Id == skill.Id).Xp += 40;
        draft.Xp += 15;
        await SaveSkillsAsync(user, draft, $"{skill.Name} training complete");
    });

    private string GetNewNodeName(int skillId) =>
        _newNodeNames.TryGetValue(skillId, out var name) ? name : string.Empty;

    private void SetNewNodeName(int skillId, string? value)
    {
        _newNodeNames[skillId] = value ?? string.Empty;
    }

    private Task AddNode(QuestSkillDto skill) => RunChangeAsync(async user =>
    {
        var name = GetNewNodeName(skill.Id).Trim();
        if (name.Length == 0) return;
        var draft = SkillDraft();
        draft.Skills.Single(s => s.Id == skill.Id).Nodes.Add(new QuestSkillNodeDto
        {
            Id = _temporaryId--,
            Name = name,
            SortOrder = skill.Nodes.Count
        });
        await SaveSkillsAsync(user, draft, "Node added");
        _newNodeNames.Remove(skill.Id);
    });

    private Task UnlockNode(QuestSkillDto skill, QuestSkillNodeDto node) => RunChangeAsync(async user =>
    {
        var draft = SkillDraft();
        var target = draft.Skills.Single(s => s.Id == skill.Id);
        var milestone = target.Nodes.Single(n => n.Id == node.Id);
        if (milestone.Unlocked) return;
        milestone.Unlocked = true;
        milestone.UnlockedAt = DateTime.UtcNow;
        target.Xp += 25;
        draft.Xp += 25;
        await SaveSkillsAsync(user, draft, $"{node.Name} unlocked");
    });

    // The skill endpoint replaces both the skill list and total XP. Keep the visible
    // board untouched until the write succeeds so retrying cannot award XP twice.
    private QuestBoardDto SkillDraft() => new()
    {
        Xp = _board.Xp,
        Skills = _board.Skills.Select(s => new QuestSkillDto
        {
            Id = s.Id, Name = s.Name, Icon = s.Icon, Color = s.Color, Xp = s.Xp, SortOrder = s.SortOrder,
            Nodes = s.Nodes.Select(n => new QuestSkillNodeDto
            {
                Id = n.Id, Name = n.Name, SortOrder = n.SortOrder, Unlocked = n.Unlocked, UnlockedAt = n.UnlockedAt
            }).ToList()
        }).ToList()
    };

    private async Task SaveSkillsAsync(string user, QuestBoardDto draft, string message)
    {
        _board = await QuestService.SaveSkillsAsync(user, draft);
        Snackbar.Add(message, Severity.Success);
    }

    private IEnumerable<QuestDto> FilterBaseQuests(QuestFilter filter)
    {
        return filter == QuestFilter.All ? _board.Quests : _board.Quests.Where(q => LaneFor(q) == filter);
    }

    private IEnumerable<QuestDto> ApplySearchAndTag(IEnumerable<QuestDto> quests)
    {
        var query = quests;
        if (!string.IsNullOrWhiteSpace(_searchQuery))
        {
            var term = _searchQuery.Trim();
            query = query.Where(quest =>
                quest.Title.Contains(term, StringComparison.OrdinalIgnoreCase) ||
                (quest.Notes?.Contains(term, StringComparison.OrdinalIgnoreCase) ?? false) ||
                quest.Tags.Any(tag => tag.Contains(term, StringComparison.OrdinalIgnoreCase)));
        }

        if (!string.IsNullOrWhiteSpace(_tagFilter))
        {
            query = query.Where(quest => quest.Tags.Any(tag => string.Equals(tag, _tagFilter, StringComparison.OrdinalIgnoreCase)));
        }

        return query
            .OrderBy(quest => quest.Completed)
            .ThenBy(quest => quest.DueDate is null)
            .ThenBy(quest => quest.DueDate)
            .ThenByDescending(quest => quest.Priority)
            .ThenBy(quest => quest.SortOrder)
            .ThenBy(quest => quest.Id);
    }

    private List<QuestSection> BuildQuestSections()
    {
        var quests = VisibleQuests;
        List<QuestSection> sections = _filter switch
        {
            QuestFilter.Today =>
            [
                new("Overdue", "Needs a decision or a quick win.", Icons.Material.Filled.WarningAmber, "danger", quests.Where(q => IsOverdue(q.DueDate)).ToList()),
                new("Today", "The quests competing for attention now.", Icons.Material.Filled.Today, "accent", quests.Where(q => IsToday(q.DueDate)).ToList())
            ],
            QuestFilter.Upcoming =>
            [
                new("Next", "Scheduled quests coming up soon.", Icons.Material.Filled.Event, "accent", quests.Where(q => q.DueDate.HasValue && q.DueDate.Value.Date <= DateTime.Today.AddDays(7)).ToList()),
                new("Later", "Useful, but not for today.", Icons.Material.Filled.CalendarMonth, "muted", quests.Where(q => q.DueDate.HasValue && q.DueDate.Value.Date > DateTime.Today.AddDays(7)).ToList())
            ],
            QuestFilter.Inbox =>
            [
                new("Inbox", "Captured quests waiting for a date.", Icons.Material.Filled.LibraryBooks, "muted", quests.ToList())
            ],
            _ =>
            [
                new("Active", "Open quests across every lane.", Icons.Material.Filled.Bolt, "accent", quests.Where(q => !q.Completed).ToList()),
                new("Completed", "Finished quests and claimed rewards.", Icons.Material.Filled.CheckCircle, "success", quests.Where(q => q.Completed).ToList())
            ]
        };

        return sections.Where(section => section.Quests.Count > 0).ToList();
    }

    private int FilterCount(QuestFilter filter) => FilterBaseQuests(filter).Count();

    private void ToggleTag(string tag)
    {
        _tagFilter = _tagFilter == tag ? null : tag;
    }

    private string SubtaskDraft(int questId) => _subtaskDrafts.TryGetValue(questId, out var draft) ? draft : string.Empty;

    private void SetSubtaskDraft(int questId, string value) => _subtaskDrafts[questId] = value;

    private static int SubtaskCompletedCount(QuestDto quest) => quest.Subtasks.Count(subtask => subtask.Completed);

    private static int SubtaskProgress(QuestDto quest) =>
        quest.Subtasks.Count == 0 ? 0 : SubtaskCompletedCount(quest) * 100 / quest.Subtasks.Count;

    private bool ReportFailure(FailedResult error, int? questId = null)
    {
        if (questId is int id && error.Kind == FailureKind.NotFound) RemoveQuest(id);
        Snackbar.Add(string.Join(" ", error.errorMessage), Severity.Error);
        return false;
    }

    private QuestMutationResultDto? ApplyResult(Result<QuestMutationResultDto, FailedResult> result, int? questId = null)
    {
        return result.Match<QuestMutationResultDto?>(mutation =>
        {
            ApplyMutation(_board, mutation);
            foreach (var achievement in mutation.UnlockedAchievements)
            {
                if (_board.Achievements.All(a => a.Code != achievement.Code))
                {
                    _board.Achievements.Insert(0, achievement);
                    Snackbar.Add($"Achievement unlocked: {achievement.Title}", Severity.Success);
                }
            }
            return mutation;
        }, error =>
        {
            ReportFailure(error, questId);
            return null;
        });
    }

    private sealed record QuestSection(string Title, string Subtitle, string Icon, string Tone, List<QuestDto> Quests);

    private sealed class QuestEditDraft
    {
        public string Title { get; set; } = string.Empty;
        public string Notes { get; set; } = string.Empty;
        public QuestType Type { get; set; }
        public QuestPriority Priority { get; set; }
        public QuestRecurrence Recurrence { get; set; }
        public bool EditSeries { get; set; }
        public DateTime? DueDate { get; set; }
        public string Tags { get; set; } = string.Empty;
        public int? MyGameId { get; set; }
        public int? SkillId { get; set; }

        public static QuestEditDraft From(QuestDto quest)
        {
            return new QuestEditDraft
            {
                Title = quest.Title,
                Notes = quest.Notes ?? string.Empty,
                Type = quest.Type,
                Priority = quest.Priority,
                Recurrence = quest.Recurrence,
                EditSeries = !quest.Completed && quest.ProjectsQuestSeries && !quest.OverridesQuestSeries,
                DueDate = quest.DueDate?.Date,
                Tags = string.Join(", ", quest.Tags),
                MyGameId = quest.MyGameId,
                SkillId = quest.SkillId
            };
        }
    }

    private async Task ClearCelebrationAfterDelayAsync(int questId)
    {
        try
        {
            await Task.Delay(1200, _disposeCts.Token);
            await InvokeAsync(() =>
            {
                if (!_disposeCts.IsCancellationRequested && _celebratingQuestId == questId)
                {
                    _celebratingQuestId = null;
                    StateHasChanged();
                }
            });
        }
        catch (OperationCanceledException)
        {
            // Component disposed before the celebration delay finished.
        }
        catch (ObjectDisposedException)
        {
            // Circuit ended before InvokeAsync could complete.
        }
    }

    public void Dispose()
    {
        _disposeCts.Cancel();
        _disposeCts.Dispose();
    }
}
