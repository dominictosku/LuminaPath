import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiEndpointService } from 'src/app/shared/services/api-endpoint.service';
import { RequestCache } from 'src/app/shared/services/request-cache.service';

import type { ApiSchemas } from 'src/app/shared/api/api-schema.types';
import type {
  QuestType, QuestPriority, QuestRecurrence, Quest, QuestFolder, QuestFolderCreate, QuestFolderUpdate, QuestCreate, QuestUpdate, QuestOccurrenceCreate, QuestSubtaskUpdate, QuestReorderItem, QuestMutationResult, QuestBoardState
} from '../models/quest-board.model';
export type * from '../models/quest-board.model';

type ApiQuestBoard = ApiSchemas['QuestBoardDto'];
type ApiQuest = ApiSchemas['QuestDto'];
type ApiQuestFolder = ApiSchemas['QuestFolderDto'];
type ApiQuestMutationResult = ApiSchemas['QuestMutationResultDto'];
type ApiQuestType = ApiSchemas['QuestType'];
type ApiQuestPriority = ApiSchemas['QuestPriority'];
type ApiQuestRecurrence = ApiSchemas['QuestRecurrence'];

function achievement(a: ApiSchemas['AchievementDto']) {
  return {
    code: a.code ?? '', title: a.title ?? '', description: a.description ?? '',
    icon: a.icon ?? '', unlockedAt: a.unlockedAt ?? '',
  };
}

@Injectable({
  providedIn: 'root',
})
export class QuestBoardService {
  private http = inject(HttpClient);
  private apiEndpoint = inject(ApiEndpointService);
  private cache = inject(RequestCache);

  private readonly httpConfig = { withCredentials: true };

  /** Dashboard caches questBoard data, so every successful quest mutation
   *  has to expire the snapshot to avoid up-to-60s of stale "Active" /
   *  "This Month" metrics. */
  private invalidateDashboardCache(): void {
    this.cache.invalidate('home:dashboard');
  }

  async getBoard(): Promise<QuestBoardState> {
    const board = await firstValueFrom(this.http.get<ApiQuestBoard>(this.apiEndpoint.url('quests/board'), this.httpConfig));
    return this.toState(board);
  }

  async createQuest(input: QuestCreate): Promise<QuestMutationResult> {
    const payload: ApiSchemas['QuestCreateDto'] = {
      title: input.title,
      notes: input.notes ?? null,
      type: this.toApiQuestType(input.type ?? 'sub'),
      priority: this.toApiPriority(input.priority ?? 'medium'),
      recurrence: this.toApiRecurrence(input.recurrence ?? 'none'),
      dueDate: input.dueDate ?? null,
      scheduledStartAt: input.scheduledStartAt ?? null,
      scheduledEndAt: input.scheduledEndAt ?? null,
      tags: input.tags ?? [],
      myGameId: input.myGameId ?? null,
      skillId: input.skillId ?? null,
      questFolderId: input.folderId ?? null,
    };
    const response = await firstValueFrom(this.http.post<ApiQuestMutationResult>(this.apiEndpoint.url('quests'), payload, this.httpConfig));
    this.invalidateDashboardCache();
    return this.toMutation(response);
  }

  async updateQuest(id: number, input: QuestUpdate): Promise<QuestMutationResult> {
    const payload: ApiSchemas['QuestUpdateDto'] = {};
    if (input.title !== undefined) payload['title'] = input.title;
    if (input.notes !== undefined) payload['notes'] = input.notes;
    if (input.type !== undefined) payload['type'] = this.toApiQuestType(input.type);
    if (input.priority !== undefined) payload['priority'] = this.toApiPriority(input.priority);
    if (input.recurrence !== undefined) payload['recurrence'] = this.toApiRecurrence(input.recurrence);
    if (input.dueDate !== undefined) payload['dueDate'] = input.dueDate;
    if (input.clearDueDate !== undefined) payload['clearDueDate'] = input.clearDueDate;
    if (input.scheduledStartAt !== undefined) payload['scheduledStartAt'] = input.scheduledStartAt;
    if (input.scheduledEndAt !== undefined) payload['scheduledEndAt'] = input.scheduledEndAt;
    if (input.clearSchedule !== undefined) payload['clearSchedule'] = input.clearSchedule;
    if (input.editScope !== undefined) payload['editScope'] = input.editScope === 'series' ? 1 : 0;
    if (input.tags !== undefined) payload['tags'] = input.tags;
    if (input.completed !== undefined) payload['completed'] = input.completed;
    if (input.myGameId !== undefined) payload['myGameId'] = input.myGameId;
    if (input.clearMyGame !== undefined) payload['clearMyGame'] = input.clearMyGame;
    if (input.sortOrder !== undefined) payload['sortOrder'] = input.sortOrder;
    if (input.skillId !== undefined) payload['skillId'] = input.skillId;
    if (input.clearSkill !== undefined) payload['clearSkill'] = input.clearSkill;
    if (input.folderId !== undefined) payload['questFolderId'] = input.folderId;
    if (input.clearFolder !== undefined) payload['clearQuestFolder'] = input.clearFolder;

    const response = await firstValueFrom(this.http.patch<ApiQuestMutationResult>(this.apiEndpoint.url(`quests/${id}`), payload, this.httpConfig));
    this.invalidateDashboardCache();
    return this.toMutation(response);
  }

  async materializeOccurrence(id: number, input: QuestOccurrenceCreate): Promise<QuestMutationResult> {
    const payload: ApiSchemas['QuestOccurrenceCreateDto'] = {
      occurrenceDate: input.occurrenceDate,
      scheduledStartAt: input.scheduledStartAt ?? null,
      scheduledEndAt: input.scheduledEndAt ?? null,
    };
    const response = await firstValueFrom(
      this.http.post<ApiQuestMutationResult>(this.apiEndpoint.url(`quests/${id}/occurrences`), payload, this.httpConfig),
    );
    this.invalidateDashboardCache();
    return this.toMutation(response);
  }

  // ----- Folders ------------------------------------------------------------

  async listFolders(): Promise<QuestFolder[]> {
    const folders = await firstValueFrom(
      this.http.get<ApiQuestFolder[]>(this.apiEndpoint.url('quests/folders'), this.httpConfig),
    );
    return folders.map((folder) => this.toFolder(folder));
  }

  async createFolder(input: QuestFolderCreate): Promise<QuestFolder> {
    const payload: ApiSchemas['QuestFolderCreateDto'] = {
      name: input.name,
      emoji: input.emoji,
      color: input.color ?? null,
      sectionName: input.sectionName ?? null,
    };
    const response = await firstValueFrom(
      this.http.post<ApiQuestFolder>(this.apiEndpoint.url('quests/folders'), payload, this.httpConfig),
    );
    this.invalidateDashboardCache();
    return this.toFolder(response);
  }

  async updateFolder(id: number, input: QuestFolderUpdate): Promise<QuestFolder> {
    const payload: ApiSchemas['QuestFolderUpdateDto'] = {};
    if (input.name !== undefined) payload['name'] = input.name;
    if (input.emoji !== undefined) payload['emoji'] = input.emoji;
    if (input.color !== undefined) payload['color'] = input.color;
    if (input.clearColor !== undefined) payload['clearColor'] = input.clearColor;
    if (input.sectionName !== undefined) payload['sectionName'] = input.sectionName;
    if (input.clearSectionName !== undefined) payload['clearSectionName'] = input.clearSectionName;
    if (input.sortOrder !== undefined) payload['sortOrder'] = input.sortOrder;

    const response = await firstValueFrom(
      this.http.patch<ApiQuestFolder>(this.apiEndpoint.url(`quests/folders/${id}`), payload, this.httpConfig),
    );
    this.invalidateDashboardCache();
    return this.toFolder(response);
  }

  async deleteFolder(id: number): Promise<void> {
    await firstValueFrom(this.http.delete<void>(this.apiEndpoint.url(`quests/folders/${id}`), this.httpConfig));
    this.invalidateDashboardCache();
  }

  /**
   * Batched reorder — single PUT instead of N PATCHes, so dragging a
   * folder across the list doesn't fire one request per affected sibling.
   * Server silently skips ids it doesn't own (matches `reorderQuests`).
   */
  async reorderFolders(items: { id: number; sortOrder: number }[]): Promise<void> {
    if (items.length === 0) return;
    await firstValueFrom(
      this.http.put<void>(this.apiEndpoint.url('quests/folders/reorder'), items, this.httpConfig),
    );
    this.invalidateDashboardCache();
  }

  async addSubtask(questId: number, title: string): Promise<QuestMutationResult> {
    const response = await firstValueFrom(
      this.http.post<ApiQuestMutationResult>(this.apiEndpoint.url(`quests/${questId}/subtasks`), { title }, this.httpConfig)
    );
    this.invalidateDashboardCache();
    return this.toMutation(response);
  }

  async updateSubtask(questId: number, subtaskId: number, input: QuestSubtaskUpdate): Promise<QuestMutationResult> {
    const payload: ApiSchemas['QuestSubtaskUpdateDto'] = {};
    if (input.title !== undefined) payload['title'] = input.title;
    if (input.completed !== undefined) payload['completed'] = input.completed;
    if (input.sortOrder !== undefined) payload['sortOrder'] = input.sortOrder;
    const response = await firstValueFrom(
      this.http.patch<ApiQuestMutationResult>(this.apiEndpoint.url(`quests/${questId}/subtasks/${subtaskId}`), payload, this.httpConfig)
    );
    this.invalidateDashboardCache();
    return this.toMutation(response);
  }

  async deleteSubtask(questId: number, subtaskId: number): Promise<void> {
    await firstValueFrom(
      this.http.delete<void>(this.apiEndpoint.url(`quests/${questId}/subtasks/${subtaskId}`), this.httpConfig)
    );
    this.invalidateDashboardCache();
  }

  async deleteQuest(id: number): Promise<void> {
    try {
      await firstValueFrom(this.http.delete<void>(this.apiEndpoint.url(`quests/${id}`), this.httpConfig));
    } catch (error) {
      // The quest may already have been removed in another tab.
      if (!(error instanceof HttpErrorResponse && error.status === 404)) throw error;
    }
    this.invalidateDashboardCache();
  }

  async reorderQuests(items: QuestReorderItem[]): Promise<void> {
    const payload = items.map((item) => ({
      id: item.id,
      sortOrder: item.sortOrder,
      type: this.toApiQuestType(item.type),
    }));
    await firstValueFrom(this.http.put<void>(this.apiEndpoint.url('quests/reorder'), payload, this.httpConfig));
    this.invalidateDashboardCache();
  }

  async saveSkills(state: QuestBoardState): Promise<QuestBoardState> {
    const board = await firstValueFrom(
      this.http.put<ApiQuestBoard>(this.apiEndpoint.url('quests/skills'), this.toApi(state), this.httpConfig)
    );
    this.invalidateDashboardCache();
    return this.toState(board);
  }

  async getQuestsForGame(myGameId: number): Promise<Quest[]> {
    const apiQuests = await firstValueFrom(
      this.http.get<ApiQuest[]>(this.apiEndpoint.url(`quests/for-game/${myGameId}`), this.httpConfig)
    );
    return apiQuests.map((quest) => this.toQuest(quest));
  }

  private toState(board: ApiQuestBoard): QuestBoardState {
    return {
      xp: Number(board.xp ?? 0),
      currentStreakDays: Number(board.currentStreakDays ?? 0),
      longestStreakDays: Number(board.longestStreakDays ?? 0),
      lastCompletionDate: board.lastCompletionDate ?? null,
      quests: (board.quests ?? []).map((quest) => this.toQuest(quest)),
      skills: (board.skills ?? []).map((skill) => ({
        id: Number(skill.id ?? 0),
        name: skill.name ?? '',
        icon: skill.icon ?? '',
        color: skill.color ?? '',
        xp: Number(skill.xp ?? 0),
        nodes: (skill.nodes ?? []).map((node) => node.name ?? ''),
        unlockedNodes: (skill.nodes ?? [])
          .map((node, index) => (node.unlocked ? index : -1))
          .filter((index) => index >= 0),
      })),
      folders: (board.folders ?? []).map((folder) => this.toFolder(folder)),
      achievements: (board.achievements ?? []).map(achievement),
    };
  }

  private toQuest(apiQuest: ApiQuest): Quest {
    return {
      id: Number(apiQuest.id ?? 0),
      title: apiQuest.title ?? '',
      notes: apiQuest.notes ?? null,
      type: this.toQuestType(apiQuest.type ?? 1),
      priority: this.toPriority(apiQuest.priority ?? 1),
      recurrence: this.toRecurrence(apiQuest.recurrence ?? 0),
      dueDate: apiQuest.dueDate ?? null,
      scheduledStartAt: apiQuest.scheduledStartAt ?? null,
      scheduledEndAt: apiQuest.scheduledEndAt ?? null,
      questSeriesId: apiQuest.questSeriesId == null ? null : Number(apiQuest.questSeriesId),
      overridesQuestSeries: apiQuest.overridesQuestSeries ?? false,
      seriesOccurrenceDate: apiQuest.seriesOccurrenceDate ?? null,
      projectsQuestSeries: apiQuest.projectsQuestSeries ?? true,
      seriesRecurrence: apiQuest.seriesRecurrence == null ? null : this.toRecurrence(apiQuest.seriesRecurrence),
      seriesScheduledStartAt: apiQuest.seriesScheduledStartAt ?? null,
      seriesScheduledEndAt: apiQuest.seriesScheduledEndAt ?? null,
      tags: apiQuest.tags ?? [],
      completed: apiQuest.completed ?? false,
      completedAt: apiQuest.completedAt ?? undefined,
      createdAt: apiQuest.createdAt,
      updatedAt: apiQuest.updatedAt,
      rewardXp: Number(apiQuest.rewardXp ?? 0),
      sortOrder: Number(apiQuest.sortOrder ?? 0),
      myGameId: apiQuest.myGameId == null ? null : Number(apiQuest.myGameId),
      gameName: apiQuest.gameName ?? null,
      skillId: apiQuest.skillId == null ? null : Number(apiQuest.skillId),
      skillName: apiQuest.skillName ?? null,
      folderId: apiQuest.questFolderId == null ? null : Number(apiQuest.questFolderId),
      folderName: apiQuest.folderName ?? null,
      folderEmoji: apiQuest.folderEmoji ?? null,
      subtasks: (apiQuest.subtasks ?? []).map((s) => ({
        id: Number(s.id ?? 0),
        title: s.title ?? '',
        completed: s.completed ?? false,
        completedAt: s.completedAt ?? undefined,
        sortOrder: Number(s.sortOrder ?? 0),
      })),
    };
  }

  private toFolder(folder: ApiQuestFolder): QuestFolder {
    return {
      id: Number(folder.id ?? 0),
      name: folder.name ?? '',
      emoji: folder.emoji ?? '',
      color: folder.color ?? null,
      sectionName: folder.sectionName ?? null,
      sortOrder: Number(folder.sortOrder ?? 0),
    };
  }

  private toMutation(api: ApiQuestMutationResult): QuestMutationResult {
    if (!api.quest) throw new Error('Quest mutation response is missing its quest.');
    return {
      quest: this.toQuest(api.quest),
      spawnedQuest: api.spawnedQuest ? this.toQuest(api.spawnedQuest) : null,
      totalXp: Number(api.totalXp ?? 0),
      currentStreakDays: Number(api.currentStreakDays ?? 0),
      longestStreakDays: Number(api.longestStreakDays ?? 0),
      awardedSkillXp: api.awardedSkillXp == null ? null : Number(api.awardedSkillXp),
      awardedSkillId: api.awardedSkillId == null ? null : Number(api.awardedSkillId),
      unlockedAchievements: (api.unlockedAchievements ?? []).map(achievement),
    };
  }

  private toApi(state: QuestBoardState): ApiQuestBoard {
    return {
      xp: state.xp,
      currentStreakDays: state.currentStreakDays,
      longestStreakDays: state.longestStreakDays,
      lastCompletionDate: state.lastCompletionDate ?? null,
      quests: [],
      skills: state.skills.map((skill, skillIndex) => ({
        id: skill.id > 0 ? skill.id : 0,
        name: skill.name ?? '',
        icon: skill.icon ?? '',
        color: skill.color ?? '',
        xp: Number(skill.xp ?? 0),
        sortOrder: skillIndex,
        nodes: skill.nodes.map((node, nodeIndex) => ({
          id: 0,
          name: node,
          unlocked: skill.unlockedNodes.includes(nodeIndex),
          unlockedAt: skill.unlockedNodes.includes(nodeIndex) ? new Date().toISOString() : undefined,
          sortOrder: nodeIndex,
        })),
      })),
      achievements: [],
    };
  }

  private toQuestType(type: ApiQuestType): QuestType {
    return type === 0 ? 'main' : type === 2 ? 'faction' : 'sub';
  }

  private toApiQuestType(type: QuestType): ApiQuestType {
    return type === 'main' ? 0 : type === 'faction' ? 2 : 1;
  }

  private toPriority(value: ApiQuestPriority): QuestPriority {
    return value === 0 ? 'low' : value === 2 ? 'high' : 'medium';
  }

  private toApiPriority(value: QuestPriority): ApiQuestPriority {
    return value === 'low' ? 0 : value === 'high' ? 2 : 1;
  }

  private toRecurrence(value: ApiQuestRecurrence): QuestRecurrence {
    return value === 1 ? 'daily' : value === 2 ? 'weekly' : value === 3 ? 'monthly' : 'none';
  }

  private toApiRecurrence(value: QuestRecurrence): ApiQuestRecurrence {
    return value === 'daily' ? 1 : value === 'weekly' ? 2 : value === 'monthly' ? 3 : 0;
  }
}
