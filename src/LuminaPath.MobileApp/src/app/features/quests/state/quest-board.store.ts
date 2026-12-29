import { LibraryQueryService } from 'src/app/features/library/services/library-query.service';
import { computed, inject } from '@angular/core';
import { signalStore, withComputed, withHooks, withMethods, withState, patchState } from '@ngrx/signals';
import { firstValueFrom } from 'rxjs';

import { addDays, startOfDay, toISODate } from 'src/app/shared/utils/date-helpers';

import {
  Quest,
  QuestBoardService,
  QuestBoardState,
  QuestMutationResult,
  QuestSkill,
  QuestSubtask,
} from '../services/quest-board.service';
import { QuestBoardFeedbackService } from '../services/quest-board-feedback.service';
import { QuestBoardPreferencesService } from '../services/quest-board-preferences.service';
import { QuestViewMode } from '../components/quest-board-toolbar/quest-board-toolbar.component';
import { QuestEditDraft } from '../components/quest-detail-sheet/quest-detail-sheet.component';
import { QuestQuickAddSubmit } from '../components/quest-quick-add/quest-quick-add.component';
import { PageMode } from '../models/quest-board-view.model';
import {
  QuestFilter,
  buildQuestSections,
  collectAvailableTags,
  countQuestsByFilter,
  filterQuests,
  nextQueuedQuest as selectNextQueuedQuest,
} from '../domain/quest-sections.builder';
import { buildQuestBoardStats } from '../domain/quest-board-stats';
import {
  DELETE_GRACE_MS,
  initialState,
  nextTemporaryId,
} from './quest-board.state';
import {
  buildOptimisticQuest,
  buildOptimisticSubtask,
  buildQuestCreateInput,
  buildQuestEditDraft,
  buildQuestUpdateFromDraft,
  gameNameFor,
  parseQuestTags,
  replaceQuest,
  skillNameFor,
} from './quest-board.store-helpers';
import { withQuestBoardFolders } from './quest-board-folders.feature';
import { withQuestBoardSkills } from './quest-board-skills.feature';

/**
 * Single source of truth for the quest board: persisted board data (quests,
 * skills, folders, achievements, XP), the user's view preferences, and every
 * mutation against the {@link QuestBoardService}. The page shell and the
 * per-mode view components are thin consumers — they read signals and call
 * methods here, so cross-mode coordination (route focus, "start node quest",
 * folder edits reflecting on cards) lives in one place.
 *
 * Provided at the page level (not root): mutations touch the page-scoped
 * {@link QuestBoardFeedbackService} for toasts/celebrations, and there is no
 * cross-page consistency requirement like {@link MediaStore} has.
 */

export const QuestBoardStore = signalStore(
  withState(initialState),
  withQuestBoardSkills(),
  withQuestBoardFolders(),
  withComputed((store) => ({
    stats: computed(() => buildQuestBoardStats(store.xp(), store.quests(), store.skills())),
    visibleQuests: computed(() =>
      filterQuests(store.quests(), {
        filter: store.filter(),
        searchQuery: store.searchQuery(),
        tagFilter: store.tagFilter(),
      }),
    ),
    questSections: computed(() =>
      buildQuestSections(store.quests(), {
        filter: store.filter(),
        searchQuery: store.searchQuery(),
        tagFilter: store.tagFilter(),
      }),
    ),
    availableTags: computed(() => collectAvailableTags(store.quests())),
    nextQueuedQuest: computed(() => selectNextQueuedQuest(store.quests())),
    isManualOrderActive: computed(
      () => store.filter() === 'inbox' && !store.searchQuery().trim() && !store.tagFilter(),
    ),
    selectedQuest: computed(() => {
      const id = store.expandedQuestId();
      return id === null ? null : store.quests().find((quest) => quest.id === id) ?? null;
    }),
  })),
  withMethods((store) => {
    const service = inject(QuestBoardService);
    const feedback = inject(QuestBoardFeedbackService);
    const preferences = inject(QuestBoardPreferencesService);
    const libraryQueries = inject(LibraryQueryService);

    /** Timers backing the undo grace period. Not reactive — the rendered
     *  list of pending quests lives in `pendingDeletes` state instead. */
    const deleteTimers = new Map<number, number>();
    const deleting = new Set<number>();
    const deletedDuringLoad = new Set<number>();
    let loadRevision = 0;

    // ---- internal helpers -------------------------------------------------

    const gameNameForId = (myGameId: number): string => gameNameFor(store.library(), myGameId);

    const skillNameForId = (skillId: number): string => skillNameFor(store.skills(), skillId);

    const replaceQuestInStore = (id: number, updated: Quest): void => {
      patchState(store, { quests: replaceQuest(store.quests(), id, updated) });
    };

    const busy = (id: number): boolean => id <= 0 || store.busyQuestIds().includes(id);
    const startChange = (id: number): void => {
      patchState(store, { busyQuestIds: [...store.busyQuestIds(), id], editError: '' });
    };
    const endChange = (id: number): void => {
      patchState(store, { busyQuestIds: store.busyQuestIds().filter(key => key !== id) });
    };
    const closeEdit = (): void => {
      patchState(store, { expandedQuestId: null, editDraft: null, editError: '' });
    };

    const savePrefs = (): void => {
      preferences.save({
        filter: store.filter(),
        quickAddType: store.quickAddType(),
        quickAddPriority: store.quickAddPriority(),
        quickAddRecurrence: store.quickAddRecurrence(),
        questViewMode: store.questViewMode(),
      });
    };

    const applyBoard = (board: QuestBoardState): void => {
      patchState(store, {
        hasBoard: true,
        xp: board.xp,
        currentStreakDays: board.currentStreakDays,
        longestStreakDays: board.longestStreakDays,
        quests: board.quests.filter(quest => !deleting.has(quest.id) && !deletedDuringLoad.has(quest.id)),
        skills: board.skills,
        folders: board.folders ?? [],
        achievements: board.achievements,
      });
    };

    /** Fold the XP / streak / achievement deltas a mutation returns back into
     *  state, surfacing a toast for any newly unlocked achievement. */
    const applyMutationMeta = (mutation: QuestMutationResult): void => {
      const known = new Set(store.achievements().map((a) => a.code));
      const fresh = (mutation.unlockedAchievements ?? []).filter((a) => !known.has(a.code));
      const skillDelta = mutation.awardedSkillXp ?? 0;
      patchState(store, {
        xp: mutation.totalXp,
        currentStreakDays: mutation.currentStreakDays,
        longestStreakDays: mutation.longestStreakDays,
        // Skill saves send the full list. Keep earned and reversed XP in that snapshot.
        ...(skillDelta ? {
          skills: store.skills().map(skill => skill.id === mutation.awardedSkillId
            ? { ...skill, xp: Math.max(0, skill.xp + skillDelta) }
            : skill),
        } : {}),
        ...(fresh.length ? { achievements: [...fresh, ...store.achievements()] } : {}),
      });
      if (fresh.length) {
        feedback.showAchievementToast(fresh[fresh.length - 1]);
      }
    };

    const loadLibrary = async (revision: number): Promise<void> => {
      try {
        const library = await firstValueFrom(libraryQueries.gameOptions());
        if (revision !== loadRevision) return;
        patchState(store, { library: library.map(({ myGameId, gameName }) => ({ myGameId, gameName })) });
      } catch {
        // Keep any previously loaded choices available during a retry.
      }
    };

    const loadBoard = async (revision: number): Promise<void> => {
      deletedDuringLoad.clear();
      patchState(store, { isLoading: true, errorMessage: '' });
      try {
        const board = await service.getBoard();
        if (revision !== loadRevision) return;
        applyBoard(board);
        if (store.expandedQuestId() !== null && !store.selectedQuest()) closeEdit();
      } catch {
        if (revision !== loadRevision) return;
        patchState(store, { errorMessage: 'Quest board could not be loaded.' });
      } finally {
        if (revision === loadRevision) {
          patchState(store, { isLoading: false });
          applyFocus();
        }
      }
    };

    // ---- inline edit ------------------------------------------------------

    const toggleExpand = (quest: Quest): void => {
      if (busy(quest.id)) return;
      if (store.expandedQuestId() === quest.id) {
        closeEdit();
        return;
      }
      patchState(store, {
        expandedQuestId: quest.id,
        editDraft: buildQuestEditDraft(quest),
        editError: '',
      });
    };

    const applyFocus = (): void => {
      const id = store.focusQuestId();
      if (id === null || store.isLoading() || store.errorMessage()) return;
      const quest = store.quests().find((item) => item.id === id);
      if (!quest) {
        patchState(store, { focusQuestId: null });
        closeEdit();
        feedback.showToast('This quest is no longer available.');
        return;
      }
      patchState(store, { mode: 'quests', filter: 'all', tagFilter: null, searchQuery: '', focusQuestId: null });
      if (store.expandedQuestId() !== quest.id) {
        toggleExpand(quest);
      }
    };

    // ---- quest scheduling -------------------------------------------------

    const scheduleQuest = async (quest: Quest, dueDate: string | null, label: string): Promise<boolean> => {
      if (busy(quest.id)) return false;
      startChange(quest.id);
      replaceQuestInStore(quest.id, { ...quest, dueDate });
      try {
        const mutation = await service.updateQuest(quest.id, {
          dueDate: dueDate ?? undefined,
          clearDueDate: dueDate === null,
        });
        replaceQuestInStore(quest.id, mutation.quest);
        applyMutationMeta(mutation);
        feedback.showToast(label);
        return true;
      } catch {
        replaceQuestInStore(quest.id, quest);
        feedback.showToast('Could not reschedule quest');
        return false;
      } finally {
        endChange(quest.id);
      }
    };

    const scheduleToday = (quest: Quest): Promise<boolean> =>
      scheduleQuest(quest, toISODate(startOfDay(new Date())), 'Moved to today');

    // ---- delete / undo ----------------------------------------------------

    const commitDelete = async (id: number): Promise<void> => {
      deleteTimers.delete(id);
      const quest = store.pendingDeletes().find((q) => q.id === id);
      patchState(store, { pendingDeletes: store.pendingDeletes().filter((q) => q.id !== id) });
      if (!quest) return;
      try {
        await service.deleteQuest(id);
        // Keep deleted IDs filtered from board reads started before the DELETE finished.
        if (store.isLoading()) deletedDuringLoad.add(id);
      } catch {
        patchState(store, { quests: [quest, ...store.quests().filter(item => item.id !== id)] });
        feedback.showToast('Could not delete quest');
      } finally {
        deleting.delete(id);
      }
    };

    return {
      // ===== loading =======================================================
      loadPrefs(): void {
        const prefs = preferences.load();
        patchState(store, {
          filter: prefs.filter,
          questViewMode: prefs.questViewMode,
          quickAddType: prefs.quickAddType,
          quickAddPriority: prefs.quickAddPriority,
          quickAddRecurrence: prefs.quickAddRecurrence,
        });
      },
      async load(): Promise<void> {
        const revision = ++loadRevision;
        await Promise.all([loadBoard(revision), loadLibrary(revision)]);
      },

      // ===== shared view state =============================================
      setMode(mode: PageMode): void {
        patchState(store, { mode });
      },
      setFilter(filter: QuestFilter): void {
        patchState(store, { filter });
        savePrefs();
      },
      setViewMode(mode: QuestViewMode): void {
        if (store.questViewMode() === mode) return;
        patchState(store, { questViewMode: mode });
        savePrefs();
      },
      setSearchQuery(searchQuery: string): void {
        patchState(store, { searchQuery });
      },
      clearSearch(): void {
        patchState(store, { searchQuery: '' });
      },
      clearFilters(): void {
        patchState(store, { searchQuery: '', tagFilter: null });
      },
      showFocus(): void {
        patchState(store, { mode: 'quests', filter: 'today', searchQuery: '', tagFilter: null });
      },
      selectTag(tag: string): void {
        patchState(store, { tagFilter: store.tagFilter() === tag ? null : tag });
      },
      clearTagFilter(): void {
        patchState(store, { tagFilter: null });
      },
      setQuickAddType(type: Quest['type']): void {
        patchState(store, { quickAddType: type });
      },
      setQuickAddPriority(priority: Quest['priority']): void {
        patchState(store, { quickAddPriority: priority });
      },
      setQuickAddRecurrence(recurrence: Quest['recurrence']): void {
        patchState(store, { quickAddRecurrence: recurrence });
      },

      // ===== route focus ===================================================
      focusQuest(id: number | null): void {
        patchState(store, { focusQuestId: id });
        applyFocus();
      },

      // ===== read helpers (parameterised) ==================================
      filterCount(filter: QuestFilter): number {
        return countQuestsByFilter(store.quests(), filter);
      },
      questsInFolder(folderId: number | null): Quest[] {
        return store.quests().filter((quest) => (quest.folderId ?? null) === folderId);
      },
      isFolderCollapsed(folderId: number): boolean {
        return store.collapsedFolderIds().has(folderId);
      },
      subtaskDraft(questId: number): string {
        return store.newSubtaskTitle()[questId] ?? '';
      },
      setSubtaskDraft(questId: number, value: string): void {
        patchState(store, { newSubtaskTitle: { ...store.newSubtaskTitle(), [questId]: value } });
      },
      linkedQuestCount(skill: QuestSkill): number {
        return store.quests().filter((quest) => quest.skillId === skill.id).length;
      },
      activeLinkedQuestCount(skill: QuestSkill): number {
        return store.quests().filter((quest) => quest.skillId === skill.id && !quest.completed).length;
      },
      isRecentlyCompleted(questId: number): boolean {
        return feedback.isRecentlyCompleted(questId);
      },

      // ===== inline edit ===================================================
      toggleExpand,
      busy,
      cancelEdit: closeEdit,
      setEditDraft(draft: QuestEditDraft | null): void {
        patchState(store, { editDraft: draft, editError: '' });
      },

      // ===== quest CRUD ====================================================
      async createQuest(payload: QuestQuickAddSubmit): Promise<void> {
        if (store.isCreating() || !payload.title.trim()) return;
        patchState(store, {
          isCreating: true,
          quickAddPreset: null,
          quickAddType: payload.type,
          quickAddPriority: payload.priority,
          quickAddRecurrence: payload.recurrence,
        });

        const tempId = nextTemporaryId();
        const now = new Date().toISOString();
        const folder = payload.folderId == null
          ? null
          : store.folders().find((item) => item.id === payload.folderId) ?? null;
        const optimistic = buildOptimisticQuest(
          payload,
          tempId,
          now,
          payload.myGameId == null ? null : gameNameForId(payload.myGameId),
          payload.skillId == null ? null : skillNameForId(payload.skillId),
          folder,
        );
        patchState(store, { quests: [optimistic, ...store.quests()] });

        try {
          const mutation = await service.createQuest(buildQuestCreateInput(payload));
          replaceQuestInStore(tempId, mutation.quest);
          applyMutationMeta(mutation);
          if (!store.visibleQuests().some(item => item.id === mutation.quest.id)) {
            const target = !mutation.quest.dueDate ? 'Inbox' :
              mutation.quest.dueDate.slice(0, 10) > toISODate(new Date()) ? 'Upcoming' : 'Focus';
            feedback.showToast('Quest added to ' + target);
          }
          savePrefs();
        } catch {
          patchState(store, {
            quests: store.quests().filter((q) => q.id !== tempId),
            quickAddPreset: { ...payload },
          });
          feedback.showToast('Could not save quest');
        } finally {
          patchState(store, { isCreating: false });
        }
      },

      async toggleQuest(quest: Quest): Promise<void> {
        if (busy(quest.id)) return;
        if (store.savingSkills()) {
          feedback.showToast('Please wait for skill changes to save.');
          return;
        }
        startChange(quest.id);
        const completed = !quest.completed;
        replaceQuestInStore(quest.id, {
          ...quest,
          completed,
          completedAt: completed ? new Date().toISOString() : undefined,
        });

        try {
          const mutation = await service.updateQuest(quest.id, { completed });
          replaceQuestInStore(quest.id, mutation.quest);
          const next = mutation.spawnedQuest;
          if (next) {
            // Moving a future occurrence in the weekly schedule already put it on the board.
            if (deleting.has(next.id)) {
              patchState(store, { pendingDeletes: replaceQuest(store.pendingDeletes(), next.id, next) });
            } else if (store.quests().some(item => item.id === next.id)) {
              replaceQuestInStore(next.id, next);
            } else {
              patchState(store, { quests: [next, ...store.quests()] });
            }
          }
          applyMutationMeta(mutation);
          if (mutation.quest.completed) {
            feedback.triggerCelebration(mutation.quest.id);
            const parts = [`+${mutation.quest.rewardXp} XP`];
            if (mutation.awardedSkillXp && mutation.awardedSkillXp > 0) {
              parts.push(`+${mutation.awardedSkillXp} skill XP`);
            }
            if (mutation.spawnedQuest) {
              parts.push('next one queued');
            }
            feedback.showToast(parts.join(' · '));
          }
        } catch {
          replaceQuestInStore(quest.id, quest);
          feedback.showToast('Could not update quest');
        } finally {
          endChange(quest.id);
        }
      },

      async saveEdit(quest: Quest): Promise<void> {
        const draft = store.editDraft();
        if (!draft || busy(quest.id) || store.expandedQuestId() !== quest.id) return;
        const title = draft.title.trim();
        if (!title) {
          patchState(store, { editError: 'Enter a title to save this quest.' });
          return;
        }

        const tags = parseQuestTags(draft.tags);
        startChange(quest.id);
        try {
          // The PATCH contract treats null as unchanged and an empty string as clear.
          const mutation = await service.updateQuest(quest.id, buildQuestUpdateFromDraft(draft, tags, draft.notes.trim()));
          replaceQuestInStore(quest.id, mutation.quest);
          applyMutationMeta(mutation);
          if (store.editDraft() === draft) closeEdit();
        } catch {
          if (store.expandedQuestId() === quest.id) {
            patchState(store, { editError: 'Could not save changes. Please try again.' });
          }
        } finally {
          endChange(quest.id);
        }
      },

      scheduleToday,
      scheduleTomorrow(quest: Quest): Promise<boolean> {
        return scheduleQuest(quest, toISODate(addDays(startOfDay(new Date()), 1)), 'Moved to tomorrow');
      },
      clearQuestDueDate(quest: Quest): Promise<boolean> {
        return scheduleQuest(quest, null, 'Moved to inbox');
      },
      async pullNextQuestToToday(): Promise<void> {
        const quest = store.nextQueuedQuest();
        if (!quest || !await scheduleToday(quest)) return;
        patchState(store, { filter: 'today' });
        savePrefs();
      },

      beginDelete(quest: Quest): void {
        if (busy(quest.id) || deleting.has(quest.id)) return;
        deleting.add(quest.id);
        if (store.expandedQuestId() === quest.id) closeEdit();
        patchState(store, {
          quests: store.quests().filter((q) => q.id !== quest.id),
          pendingDeletes: [...store.pendingDeletes(), quest],
        });
        const timeoutId = window.setTimeout(() => void commitDelete(quest.id), DELETE_GRACE_MS);
        deleteTimers.set(quest.id, timeoutId);
        // Hide the plain toast — the undo toast renders from pendingDeletes.
        feedback.clearToast();
      },
      undoDelete(id: number): void {
        const timer = deleteTimers.get(id);
        if (timer !== undefined) window.clearTimeout(timer);
        deleteTimers.delete(id);
        const quest = store.pendingDeletes().find((q) => q.id === id);
        if (!quest) return;
        deleting.delete(id);
        patchState(store, {
          pendingDeletes: store.pendingDeletes().filter((q) => q.id !== id),
          quests: [quest, ...store.quests()],
        });
        feedback.clearToast();
      },

      /** Persist a manual reorder for the dragged section. `from`/`to` are
       *  indices within `sectionQuests` (the section's visible quests). */
      async reorderQuests(from: number, to: number, sectionQuests: Quest[]): Promise<void> {
        const moved = sectionQuests[from];
        if (!moved || from === to || sectionQuests.some(item => busy(item.id))) return;
        const previousOrder = new Map(store.quests().map(item => [item.id, item.sortOrder]));
        const reordered = [...sectionQuests];
        reordered.splice(from, 1);
        reordered.splice(to, 0, moved);

        const visibleIds = new Set(sectionQuests.map((q) => q.id));
        const others = store.quests().filter((q) => !visibleIds.has(q.id));
        patchState(store, {
          quests: [...reordered, ...others].map((quest, index) => ({ ...quest, sortOrder: index })),
        });

        try {
          await service.reorderQuests(reordered.map((q, index) => ({ id: q.id, sortOrder: index, type: q.type })));
        } catch {
          patchState(store, { quests: store.quests().map(item => ({
            ...item, sortOrder: previousOrder.get(item.id) ?? item.sortOrder,
          })) });
          feedback.showToast('Could not save order');
        }
      },

      // ===== subtasks ======================================================
      async addSubtask(quest: Quest): Promise<void> {
        const draft = (store.newSubtaskTitle()[quest.id] ?? '').trim();
        if (!draft || busy(quest.id)) return;
        startChange(quest.id);

        const optimistic = buildOptimisticSubtask(nextTemporaryId(), draft, quest.subtasks.length);
        replaceQuestInStore(quest.id, { ...quest, subtasks: [...quest.subtasks, optimistic] });
        patchState(store, { newSubtaskTitle: { ...store.newSubtaskTitle(), [quest.id]: '' } });

        try {
          const mutation = await service.addSubtask(quest.id, draft);
          replaceQuestInStore(quest.id, mutation.quest);
          applyMutationMeta(mutation);
        } catch {
          replaceQuestInStore(quest.id, quest);
          patchState(store, {
            editError: 'Could not add subtask. Please try again.',
            newSubtaskTitle: { ...store.newSubtaskTitle(), [quest.id]: draft },
          });
        } finally {
          endChange(quest.id);
        }
      },
      async toggleSubtask({ quest, subtask }: { quest: Quest; subtask: QuestSubtask }): Promise<void> {
        if (busy(quest.id)) return;
        startChange(quest.id);
        const completed = !subtask.completed;
        const updatedSubtask: QuestSubtask = {
          ...subtask,
          completed,
          completedAt: completed ? new Date().toISOString() : undefined,
        };
        replaceQuestInStore(quest.id, {
          ...quest,
          subtasks: quest.subtasks.map((s) => (s.id === subtask.id ? updatedSubtask : s)),
        });

        try {
          const mutation = await service.updateSubtask(quest.id, subtask.id, { completed });
          replaceQuestInStore(quest.id, mutation.quest);
          applyMutationMeta(mutation);
        } catch {
          replaceQuestInStore(quest.id, quest);
          patchState(store, { editError: 'Could not update subtask.' });
        } finally {
          endChange(quest.id);
        }
      },
      async deleteSubtask({ quest, subtask }: { quest: Quest; subtask: QuestSubtask }): Promise<void> {
        if (busy(quest.id)) return;
        startChange(quest.id);
        replaceQuestInStore(quest.id, { ...quest, subtasks: quest.subtasks.filter((s) => s.id !== subtask.id) });
        try {
          await service.deleteSubtask(quest.id, subtask.id);
        } catch {
          replaceQuestInStore(quest.id, quest);
          patchState(store, { editError: 'Could not delete subtask.' });
        } finally {
          endChange(quest.id);
        }
      },

      /** Leaving the board removes access to Undo. Finish pending deletes. */
      flushDeletes(): void {
        for (const [id, timer] of deleteTimers) {
          window.clearTimeout(timer);
          void commitDelete(id);
        }
        deleteTimers.clear();
      },
    };
  }),
  withHooks({
    onInit(store) {
      // Only the local view preferences load once here. The board data is
      // (re)loaded by the page on every `ionViewWillEnter`, because Ionic
      // keeps this page alive in the router outlet — so quests created
      // elsewhere (e.g. on a game's detail page) would otherwise never
      // appear until a full reload.
      store.loadPrefs();
    },
    onDestroy(store) {
      store.flushDeletes();
    },
  }),
);
