import { computed, inject } from '@angular/core';
import { patchState, signalStoreFeature, type, withComputed, withMethods } from '@ngrx/signals';

import { QuestBoardFeedbackService } from '../services/quest-board-feedback.service';
import {
  Quest,
  QuestBoardService,
  QuestFolder,
  QuestFolderCreate,
  QuestFolderUpdate,
  QuestMutationResult,
} from '../services/quest-board.service';
import { QuestBoardStateShape } from './quest-board.state';
import {
  buildQuestDropListIds,
  collectKnownSectionsFromFolders,
  groupFoldersBySection,
  QuestFolderGroup,
  replaceQuest,
} from './quest-board.store-helpers';

/**
 * SignalStore feature slice encapsulating folder grouping, overview collapse
 * state, folder CRUD, quest-to-folder assignment, and manual folder ordering.
 */
export function withQuestBoardFolders() {
  return signalStoreFeature(
    { state: type<QuestBoardStateShape>() },
    withComputed((store) => ({
      unfiledQuestCount: computed(
        () => store.quests().filter((quest) => (quest.folderId ?? null) === null).length,
      ),
      folderGroups: computed<QuestFolderGroup[]>(() => groupFoldersBySection(store.folders())),
      knownSections: computed<string[]>(() => collectKnownSectionsFromFolders(store.folders())),
      questDropListIds: computed<string[]>(() => buildQuestDropListIds(store.folders())),
    })),
    withMethods((store) => {
      const service = inject(QuestBoardService);
      const feedback = inject(QuestBoardFeedbackService);

      const replaceQuestInStore = (id: number, updated: Quest): void => {
        patchState(store, { quests: replaceQuest(store.quests(), id, updated) });
      };

      const applyMutationMeta = (mutation: QuestMutationResult): void => {
        const known = new Set(store.achievements().map((a) => a.code));
        const fresh = (mutation.unlockedAchievements ?? []).filter((a) => !known.has(a.code));
        patchState(store, {
          xp: mutation.totalXp,
          currentStreakDays: mutation.currentStreakDays,
          longestStreakDays: mutation.longestStreakDays,
          ...(fresh.length ? { achievements: [...fresh, ...store.achievements()] } : {}),
        });
        if (fresh.length) {
          feedback.showAchievementToast(fresh[fresh.length - 1]);
        }
      };

      return {
        toggleFolderCollapsed(folderId: number): void {
          const next = new Set(store.collapsedFolderIds());
          if (next.has(folderId)) next.delete(folderId);
          else next.add(folderId);
          patchState(store, { collapsedFolderIds: next });
        },

        toggleUnfiledCollapsed(): void {
          patchState(store, { unfiledCollapsed: !store.unfiledCollapsed() });
        },

        toggleFolderReorder(): void {
          patchState(store, { folderReorderActive: !store.folderReorderActive() });
        },

        async createFolder(input: QuestFolderCreate): Promise<boolean> {
          try {
            const folder = await service.createFolder(input);
            patchState(store, { folders: [...store.folders(), folder] });
            return true;
          } catch {
            feedback.showToast('Could not create folder');
            return false;
          }
        },

        async updateFolder(id: number, patch: QuestFolderUpdate): Promise<boolean> {
          try {
            const updated = await service.updateFolder(id, patch);
            patchState(store, {
              folders: store.folders().map((f) => (f.id === id ? updated : f)),
              quests: store
                .quests()
                .map((quest) =>
                  quest.folderId === id ? { ...quest, folderName: updated.name, folderEmoji: updated.emoji } : quest,
                ),
            });
            return true;
          } catch {
            feedback.showToast('Could not save folder');
            return false;
          }
        },

        async deleteFolder(folder: QuestFolder): Promise<boolean> {
          try {
            await service.deleteFolder(folder.id);
            patchState(store, {
              folders: store.folders().filter((f) => f.id !== folder.id),
              quests: store
                .quests()
                .map((quest) =>
                  quest.folderId === folder.id
                    ? { ...quest, folderId: null, folderName: null, folderEmoji: null }
                    : quest,
                ),
            });
            return true;
          } catch {
            feedback.showToast('Could not delete folder');
            return false;
          }
        },

        async assignFolderToQuest(quest: Quest, folderId: number | null): Promise<void> {
          const previousFolderId = quest.folderId ?? null;
          if (previousFolderId === folderId) return;
          const folder = folderId == null ? null : store.folders().find((f) => f.id === folderId) ?? null;
          replaceQuestInStore(quest.id, {
            ...quest,
            folderId,
            folderName: folder?.name ?? null,
            folderEmoji: folder?.emoji ?? null,
          });
          try {
            const mutation = await service.updateQuest(quest.id, {
              folderId: folderId ?? undefined,
              clearFolder: folderId == null,
            });
            replaceQuestInStore(quest.id, mutation.quest);
            applyMutationMeta(mutation);
          } catch {
            replaceQuestInStore(quest.id, quest);
            feedback.showToast('Could not move quest');
          }
        },

        /** `from`/`to` index into the flat `folders` array (reorder mode). */
        async reorderFolders(from: number, to: number): Promise<void> {
          const folders = store.folders();
          if (from === to || from < 0 || from >= folders.length) return;
          const next = [...folders];
          const [moved] = next.splice(from, 1);
          next.splice(to, 0, moved);
          const payload = next.map((folder, index) => ({ id: folder.id, sortOrder: index }));
          patchState(store, { folders: next.map((folder, index) => ({ ...folder, sortOrder: index })) });
          try {
            await service.reorderFolders(payload);
          } catch {
            patchState(store, { folders });
            feedback.showToast('Could not save folder order');
          }
        },
      };
    }),
  );
}
