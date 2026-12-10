import { computed, inject } from '@angular/core';
import { patchState, signalStoreFeature, type, withComputed, withMethods } from '@ngrx/signals';
import type { SkillTreeBranch } from 'src/app/features/skill-tree/models/skill-tree.model';
import {
  parseNodeId,
  questSkillsToBranches,
  unlockedNodeIdsFor,
} from 'src/app/features/skill-tree/util/skill-adapter';
import { startOfDay, toISODate } from 'src/app/shared/utils/date-helpers';

import { SkillForm } from '../components/skill-modal/skill-modal.component';
import { QuestBoardFeedbackService } from '../services/quest-board-feedback.service';
import { QuestBoardPreferencesService } from '../services/quest-board-preferences.service';
import { QuestBoardService, QuestBoardState, QuestSkill } from '../services/quest-board.service';
import { nextTemporaryId, QuestBoardStateShape } from './quest-board.state';
import { getSkillNodeState, replaceSkill } from './quest-board.store-helpers';

/**
 * SignalStore feature slice encapsulating all skill-tree state derivations and
 * mutations for {@link QuestBoardStore}.
 */
export function withQuestBoardSkills() {
  return signalStoreFeature(
    { state: type<QuestBoardStateShape>() },
    withComputed((store) => ({
      skillTreeBranches: computed<SkillTreeBranch[]>(() => questSkillsToBranches(store.skills())),
      skillTreeUnlockedNodeIds: computed<string[]>(() => unlockedNodeIdsFor(store.skills())),
    })),
    withMethods((store) => {
      const service = inject(QuestBoardService);
      const feedback = inject(QuestBoardFeedbackService);
      const preferences = inject(QuestBoardPreferencesService);

      const replaceSkillInStore = (id: number, updated: QuestSkill): void => {
        patchState(store, { skills: replaceSkill(store.skills(), id, updated) });
      };

      const applyBoard = (board: QuestBoardState): void => {
        patchState(store, {
          xp: board.xp,
          currentStreakDays: board.currentStreakDays,
          longestStreakDays: board.longestStreakDays,
          quests: board.quests,
          skills: board.skills,
          folders: board.folders ?? [],
          achievements: board.achievements,
        });
      };

      const persistSkills = async (): Promise<boolean> => {
        try {
          applyBoard(
            await service.saveSkills({
              xp: store.xp(),
              currentStreakDays: store.currentStreakDays(),
              longestStreakDays: store.longestStreakDays(),
              lastCompletionDate: null,
              quests: store.quests(),
              skills: store.skills(),
              achievements: store.achievements(),
            }),
          );
          return true;
        } catch {
          feedback.showToast('Progress could not be saved');
          return false;
        }
      };

      const unlockSkillNode = async (skill: QuestSkill, nodeIndex: number): Promise<void> => {
        if (skill.unlockedNodes.includes(nodeIndex)) return;
        if (getSkillNodeState(skill, nodeIndex) === 'locked') {
          feedback.showToast('Unlock the previous node first');
          return;
        }
        replaceSkillInStore(skill.id, {
          ...skill,
          unlockedNodes: [...skill.unlockedNodes, nodeIndex],
          xp: skill.xp + 25,
        });
        patchState(store, { xp: store.xp() + 25 });
        feedback.showToast(`${skill.nodes[nodeIndex]} unlocked`);
        await persistSkills();
      };

      return {
        async trainSkill(skill: QuestSkill): Promise<void> {
          replaceSkillInStore(skill.id, { ...skill, xp: skill.xp + 40 });
          patchState(store, { xp: store.xp() + 15 });
          feedback.showToast(`${skill.name} training complete`);
          await persistSkills();
        },

        unlockNode({ skill, nodeIndex }: { skill: QuestSkill; nodeIndex: number }): Promise<void> {
          return unlockSkillNode(skill, nodeIndex);
        },

        async saveSkill(form: SkillForm, editingSkillId: number | null): Promise<void> {
          const name = form.name.trim();
          if (!name) return;

          if (editingSkillId !== null) {
            const skill = store.skills().find((item) => item.id === editingSkillId);
            if (!skill) return;
            replaceSkillInStore(editingSkillId, { ...skill, name, icon: form.icon, color: form.color });
            feedback.showToast(`${name} updated`);
            await persistSkills();
            return;
          }

          patchState(store, {
            skills: [
              ...store.skills(),
              { id: nextTemporaryId(), name, icon: form.icon, color: form.color, xp: 0, nodes: [], unlockedNodes: [] },
            ],
          });
          feedback.showToast(`${name} added to your skill tree`);
          await persistSkills();
        },

        async deleteSkill(skillId: number): Promise<void> {
          const skill = store.skills().find((item) => item.id === skillId);
          if (!skill) return;
          const previousSkills = store.skills();
          patchState(store, { skills: previousSkills.filter((item) => item.id !== skillId) });
          feedback.showToast(`${skill.name} deleted`);
          if (!(await persistSkills())) {
            patchState(store, { skills: previousSkills });
          }
        },

        async addNode(skillId: number, nodeName: string): Promise<void> {
          const skill = store.skills().find((item) => item.id === skillId);
          const name = nodeName.trim();
          if (!skill || !name) return;
          replaceSkillInStore(skillId, { ...skill, nodes: [...skill.nodes, name] });
          feedback.showToast(`${name} added`);
          await persistSkills();
        },

        startNodeQuest({ skill, node }: { skill: QuestSkill; node: string }): void {
          patchState(store, {
            mode: 'quests',
            filter: 'today',
            quickAddType: 'sub',
            quickAddPriority: 'medium',
            quickAddPreset: {
              title: `Practice: ${node}`,
              dueDate: toISODate(startOfDay(new Date())),
              skillId: skill.id,
              advancedOpen: true,
            },
          });
          preferences.save({
            filter: store.filter(),
            quickAddType: store.quickAddType(),
            quickAddPriority: store.quickAddPriority(),
            quickAddRecurrence: store.quickAddRecurrence(),
            questViewMode: store.questViewMode(),
          });
          feedback.showToast(`${skill.name} quest draft ready`);
        },

        async handleSkillTreeNodeUnlocked(event: { nodeId: string }): Promise<void> {
          const parsed = parseNodeId(event.nodeId);
          if (!parsed) return;
          const skill = store.skills().find((item) => item.id === parsed.skillId);
          if (!skill) return;
          await unlockSkillNode(skill, parsed.nodeIndex);
        },
      };
    }),
  );
}
