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
import { QuestBoardService, QuestSkill } from '../services/quest-board.service';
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

      // The API replaces the entire skill list and total XP in one request.
      // Publish a single confirmed result so retries never award XP twice.
      const persistSkills = async (skills: QuestSkill[], message: string, xpDelta = 0): Promise<boolean> => {
        if (store.savingSkills()) return false;
        if (store.errorMessage() || !store.hasBoard()) {
          feedback.showToast('Reload the quest board before changing skills.');
          return false;
        }
        if (store.isLoading() || store.busyQuestIds().length) {
          feedback.showToast('Please wait for your quests to finish updating.');
          return false;
        }
        patchState(store, { savingSkills: true });
        try {
          const board = await service.saveSkills({
            xp: store.xp() + xpDelta,
            currentStreakDays: store.currentStreakDays(),
            longestStreakDays: store.longestStreakDays(),
            lastCompletionDate: null,
            quests: store.quests(),
            skills,
            achievements: store.achievements(),
          });
          const links = new Map(board.skills.map(skill => [skill.id, skill.name]));
          patchState(store, {
            xp: board.xp,
            skills: board.skills,
            achievements: board.achievements,
            // Preserve pending deletions and any unrelated quest edits.
            quests: store.quests().map(quest => {
              if (quest.skillId == null) return quest;
              const skillName = links.get(quest.skillId);
              return skillName ? { ...quest, skillName } : { ...quest, skillId: null, skillName: null };
            }),
          });
          feedback.showToast(message);
          return true;
        } catch {
          feedback.showToast('Progress could not be saved. Please try again.');
          return false;
        } finally {
          patchState(store, { savingSkills: false });
        }
      };

      const unlockSkillNode = async (skill: QuestSkill, nodeIndex: number): Promise<void> => {
        if (!skill.nodes[nodeIndex] || skill.unlockedNodes.includes(nodeIndex)) return;
        if (getSkillNodeState(skill, nodeIndex) === 'locked') {
          feedback.showToast('Unlock the previous node first');
          return;
        }
        const updated = { ...skill, unlockedNodes: [...skill.unlockedNodes, nodeIndex], xp: skill.xp + 25 };
        await persistSkills(replaceSkill(store.skills(), skill.id, updated), skill.nodes[nodeIndex] + ' unlocked', 25);
      };

      return {
        async trainSkill(skill: QuestSkill): Promise<void> {
          const updated = { ...skill, xp: skill.xp + 40 };
          await persistSkills(replaceSkill(store.skills(), skill.id, updated), skill.name + ' training complete', 15);
        },

        unlockNode({ skill, nodeIndex }: { skill: QuestSkill; nodeIndex: number }): Promise<void> {
          return unlockSkillNode(skill, nodeIndex);
        },

        async saveSkill(form: SkillForm, editingSkillId: number | null): Promise<boolean> {
          const name = form.name.trim();
          if (!name) return false;
          if (editingSkillId !== null) {
            const skill = store.skills().find(item => item.id === editingSkillId);
            if (!skill) return false;
            const updated = { ...skill, ...form, name };
            return persistSkills(replaceSkill(store.skills(), skill.id, updated), name + ' updated');
          }
          const skill = { ...form, name, id: nextTemporaryId(), xp: 0, nodes: [], unlockedNodes: [] };
          return persistSkills([...store.skills(), skill], name + ' added to your skill tree');
        },

        async deleteSkill(skillId: number): Promise<void> {
          const skill = store.skills().find(item => item.id === skillId);
          if (!skill) return;
          await persistSkills(store.skills().filter(item => item.id !== skillId), skill.name + ' deleted');
        },

        async addNode(skillId: number, nodeName: string): Promise<boolean> {
          const skill = store.skills().find(item => item.id === skillId);
          const name = nodeName.trim();
          if (!skill || !name) return false;
          const updated = { ...skill, nodes: [...skill.nodes, name] };
          return persistSkills(replaceSkill(store.skills(), skill.id, updated), name + ' added');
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
