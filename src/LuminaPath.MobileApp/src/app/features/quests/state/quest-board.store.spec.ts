import { LibraryQueryService } from 'src/app/features/library/services/library-query.service';
import { SpyObj, createSpyObj } from 'src/app/testing/vitest-helpers';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { toISODate } from 'src/app/shared/utils/date-helpers';

import { QuestBoardStore } from './quest-board.store';
import {
  Quest,
  QuestBoardService,
  QuestBoardState,
  QuestMutationResult,
  QuestSkill,
} from '../services/quest-board.service';
import { QuestBoardFeedbackService } from '../services/quest-board-feedback.service';

function isoDate(date: Date): string {
  return toISODate(date);
}

function addDays(date: Date, days: number): Date {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
}

function makeQuest(overrides: Partial<Quest> = {}): Quest {
  return {
    id: 1,
    title: 'Quest',
    notes: null,
    type: 'sub',
    priority: 'medium',
    recurrence: 'none',
    dueDate: null,
    tags: [],
    completed: false,
    rewardXp: 75,
    sortOrder: 0,
    myGameId: null,
    gameName: null,
    skillId: null,
    skillName: null,
    subtasks: [],
    ...overrides,
  };
}

function makeSkill(overrides: Partial<QuestSkill> = {}): QuestSkill {
  return {
    id: 9,
    name: 'Programming',
    icon: 'code-slash-outline',
    color: '#2563eb',
    xp: 0,
    nodes: [],
    unlockedNodes: [],
    ...overrides,
  };
}

function makeBoard(overrides: Partial<QuestBoardState> = {}): QuestBoardState {
  return {
    xp: 0,
    currentStreakDays: 0,
    longestStreakDays: 0,
    lastCompletionDate: null,
    quests: [],
    skills: [],
    achievements: [],
    ...overrides,
  };
}

function makeMutation(quest: Quest, overrides: Partial<QuestMutationResult> = {}): QuestMutationResult {
  return {
    quest,
    spawnedQuest: null,
    totalXp: 0,
    currentStreakDays: 0,
    longestStreakDays: 0,
    awardedSkillXp: null,
    awardedSkillId: null,
    unlockedAchievements: [],
    ...overrides,
  };
}

describe('QuestBoardStore', () => {
  let questBoardService: SpyObj<QuestBoardService>;
  let libraryQueries: SpyObj<LibraryQueryService>;

  beforeEach(() => {
    localStorage.clear();

    questBoardService = createSpyObj<QuestBoardService>([
      'getBoard',
      'createQuest',
      'updateQuest',
      'deleteQuest',
      'reorderQuests',
      'saveSkills',
      'getQuestsForGame',
      'addSubtask',
      'updateSubtask',
      'deleteSubtask',
    ]);
    libraryQueries = createSpyObj<LibraryQueryService>(['gameOptions']);

    questBoardService.getBoard.mockResolvedValue(makeBoard());
    questBoardService.createQuest.mockImplementation(async (input) => makeMutation(makeQuest({ id: 20, title: input.title })));
    questBoardService.updateQuest.mockImplementation(async (id, input) =>
      makeMutation(
        makeQuest({
          id,
          title: input.title ?? 'Updated',
          completed: input.completed ?? false,
          dueDate: input.clearDueDate ? null : input.dueDate ?? null,
        }),
      ),
    );
    questBoardService.deleteQuest.mockResolvedValue();
    questBoardService.reorderQuests.mockResolvedValue();
    questBoardService.saveSkills.mockImplementation(async (state) => state);
    questBoardService.getQuestsForGame.mockResolvedValue([]);
    questBoardService.addSubtask.mockImplementation(async (questId, title) =>
      makeMutation(makeQuest({ id: questId, subtasks: [{ id: 4, title, completed: false, sortOrder: 0 }] })),
    );
    questBoardService.updateSubtask.mockImplementation(async (questId, subtaskId, input) =>
      makeMutation(
        makeQuest({
          id: questId,
          subtasks: [{ id: subtaskId, title: 'Prep', completed: input.completed ?? false, sortOrder: input.sortOrder ?? 0 }],
        }),
      ),
    );
    questBoardService.deleteSubtask.mockResolvedValue();
    libraryQueries.gameOptions.mockReturnValue(
      of([{ myGameId: 42, gameName: 'Hades', playtime: null }]),
    );

    TestBed.configureTestingModule({
      providers: [
        { provide: QuestBoardService, useValue: questBoardService },
        { provide: LibraryQueryService, useValue: libraryQueries },
        QuestBoardFeedbackService,
        QuestBoardStore,
      ],
    });
  });

  /** Inject the store and await the initial board + library load. */
  async function load(): Promise<InstanceType<typeof QuestBoardStore>> {
    const store = TestBed.inject(QuestBoardStore);
    await store.load();
    return store;
  }

  it('loads the board and library on init', async () => {
    questBoardService.getBoard.mockResolvedValue(
      makeBoard({
        xp: 240,
        currentStreakDays: 3,
        quests: [makeQuest({ id: 1, title: 'Ship tests' })],
        skills: [makeSkill({ nodes: ['Basics'], unlockedNodes: [0] })],
      }),
    );

    const store = await load();

    expect(store.isLoading()).toBe(false);
    expect(store.xp()).toBe(240);
    expect(store.stats().level).toBe(2);
    expect(store.quests().map((quest) => quest.title)).toEqual(['Ship tests']);
    expect(store.library()).toEqual([{ myGameId: 42, gameName: 'Hades' }]);
    expect(store.stats().unlockedNodeCount).toBe(1);
  });

  it('promotes a previously scheduled occurrence once and applies the skill XP delta on completion and reopen', async () => {
    const quest = makeQuest({ skillId: 9, recurrence: 'weekly' });
    const future = makeQuest({ id: 2, projectsQuestSeries: false });
    const promoted = { ...future, projectsQuestSeries: true };
    const completed = { ...quest, completed: true, projectsQuestSeries: false };
    questBoardService.getBoard.mockResolvedValue(makeBoard({
      quests: [quest, future], skills: [makeSkill({ xp: 20 })],
    }));
    questBoardService.updateQuest
      .mockResolvedValueOnce(makeMutation(completed, { spawnedQuest: promoted, awardedSkillId: 9, awardedSkillXp: 15 }))
      .mockResolvedValueOnce(makeMutation(quest, { awardedSkillId: 9, awardedSkillXp: -15 }));
    const store = await load();

    await store.toggleQuest(quest);
    expect(store.quests()).toEqual([completed, promoted]);
    expect(store.skills()[0].xp).toBe(35);
    await store.toggleQuest(completed);
    expect(store.skills()[0].xp).toBe(20);
  });

  it('keeps a promoted occurrence hidden during deletion and restores the updated version on undo', async () => {
    const quest = makeQuest();
    const future = makeQuest({ id: 2, projectsQuestSeries: false });
    const promoted = { ...future, projectsQuestSeries: true };
    questBoardService.getBoard.mockResolvedValue(makeBoard({ quests: [quest, future] }));
    questBoardService.updateQuest.mockResolvedValue(makeMutation({ ...quest, completed: true }, { spawnedQuest: promoted }));
    const store = await load();

    store.beginDelete(future);
    await store.toggleQuest(quest);
    expect(store.quests().map(q => q.id)).toEqual([quest.id]);
    store.undoDelete(future.id);
    expect(store.quests().filter(q => q.id === future.id)).toEqual([promoted]);
  });

  it('waits for a skill save before allowing another quest XP change', async () => {
    const quest = makeQuest({ skillId: 9 });
    questBoardService.getBoard.mockResolvedValue(makeBoard({ quests: [quest], skills: [makeSkill()] }));
    const store = await load();
    const training = store.trainSkill(store.skills()[0]);
    await store.toggleQuest(quest);
    expect(questBoardService.updateQuest).not.toHaveBeenCalled();
    await training;
    await store.toggleQuest(quest);
    expect(questBoardService.updateQuest).toHaveBeenCalledTimes(1);
  });

  it('filters visible quests by focus lane, search, and tags', async () => {
    const today = new Date();
    questBoardService.getBoard.mockResolvedValue(
      makeBoard({
        quests: [
          makeQuest({ id: 1, title: 'Today high', priority: 'high', dueDate: isoDate(today), tags: ['release'] }),
          makeQuest({ id: 2, title: 'Inbox low', priority: 'low', dueDate: null, tags: ['later'] }),
          makeQuest({ id: 3, title: 'Future', dueDate: isoDate(addDays(today, 5)), tags: ['release'] }),
          makeQuest({ id: 4, title: 'Done', completed: true, completedAt: today.toISOString(), dueDate: isoDate(today) }),
        ],
      }),
    );
    const store = await load();

    store.setFilter('today');
    expect(store.visibleQuests().map((quest) => quest.id)).toEqual([1, 4]);

    store.setFilter('inbox');
    expect(store.visibleQuests().map((quest) => quest.id)).toEqual([2]);

    store.setFilter('all');
    store.setSearchQuery('future');
    expect(store.visibleQuests().map((quest) => quest.id)).toEqual([3]);

    store.setSearchQuery('');
    store.selectTag('release');
    expect(store.visibleQuests().map((quest) => quest.id)).toEqual([1, 3]);
  });

  it('createQuest sends the submitted options and replaces the optimistic row', async () => {
    questBoardService.getBoard.mockResolvedValue(makeBoard({ skills: [makeSkill({ id: 9, name: 'Programming' })] }));
    const store = await load();

    const savedQuest = makeQuest({
      id: 77,
      title: 'Beat boss',
      type: 'main',
      priority: 'high',
      myGameId: 42,
      gameName: 'Hades',
      skillId: 9,
      skillName: 'Programming',
    });
    questBoardService.createQuest.mockResolvedValue(makeMutation(savedQuest, { totalXp: 25 }));

    await store.createQuest({
      title: 'Beat boss',
      type: 'main',
      priority: 'high',
      recurrence: 'none',
      dueDate: isoDate(new Date()),
      myGameId: 42,
      skillId: 9,
      folderId: 3,
    });

    expect(questBoardService.createQuest).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Beat boss', type: 'main', priority: 'high', myGameId: 42, skillId: 9, folderId: 3 }),
    );
    expect(store.quests()).toEqual([savedQuest]);
    expect(store.xp()).toBe(25);
    expect(store.quickAddType()).toBe('main');
    expect(store.quickAddPriority()).toBe('high');
  });

  it('clearQuestDueDate updates due date and sends clearDueDate', async () => {
    const quest = makeQuest({ id: 5, title: 'Plan', dueDate: isoDate(new Date()) });
    questBoardService.getBoard.mockResolvedValue(makeBoard({ quests: [quest] }));
    questBoardService.updateQuest.mockResolvedValue(makeMutation(makeQuest({ ...quest, dueDate: null })));
    const store = await load();
    const feedback = TestBed.inject(QuestBoardFeedbackService);

    await store.clearQuestDueDate(store.quests()[0]);

    expect(questBoardService.updateQuest).toHaveBeenCalledWith(5, { dueDate: undefined, clearDueDate: true });
    expect(store.quests()[0].dueDate).toBeNull();
    expect(feedback.toastMessage()).toBe('Moved to inbox');
  });

  it('addSubtask, toggleSubtask, and deleteSubtask use the current subtask API', async () => {
    questBoardService.getBoard.mockResolvedValue(makeBoard({ quests: [makeQuest({ id: 6, title: 'Quest', subtasks: [] })] }));
    const store = await load();
    store.setSubtaskDraft(6, '  Prep  ');

    await store.addSubtask(store.quests()[0]);
    expect(questBoardService.addSubtask).toHaveBeenCalledWith(6, 'Prep');
    expect(store.quests()[0].subtasks[0]).toEqual(expect.objectContaining({ id: 4, title: 'Prep' }));

    const subtask = store.quests()[0].subtasks[0];
    questBoardService.updateSubtask.mockResolvedValue(makeMutation(makeQuest({ id: 6, subtasks: [{ ...subtask, completed: true }] })));
    await store.toggleSubtask({ quest: store.quests()[0], subtask });
    expect(questBoardService.updateSubtask).toHaveBeenCalledWith(6, 4, { completed: true });

    await store.deleteSubtask({ quest: store.quests()[0], subtask: store.quests()[0].subtasks[0] });
    expect(questBoardService.deleteSubtask).toHaveBeenCalledWith(6, 4);
    expect(store.quests()[0].subtasks).toEqual([]);
  });

  it('saveSkill creates a minimal skill without predefined nodes', async () => {
    const store = await load();
    questBoardService.saveSkills.mockImplementation(async (state) => ({
      ...state,
      skills: state.skills.map((skill, index) => ({ ...skill, id: index + 1 })),
    }));

    await store.saveSkill({ name: 'Programming', icon: 'code-slash-outline', color: '#2563eb' }, null);

    expect(questBoardService.saveSkills).toHaveBeenCalled();
    const sent = questBoardService.saveSkills.mock.lastCall![0];
    expect(sent.skills[0]).toEqual(expect.objectContaining({ name: 'Programming', nodes: [], unlockedNodes: [] }));
    expect(store.skills()[0].id).toBe(1);
  });

  it('reorderQuests persists reordered ids and updates local order', async () => {
    const first = makeQuest({ id: 1, title: 'First', sortOrder: 0 });
    const second = makeQuest({ id: 2, title: 'Second', sortOrder: 1 });
    questBoardService.getBoard.mockResolvedValue(makeBoard({ quests: [first, second] }));
    const store = await load();
    store.setFilter('inbox');

    await store.reorderQuests(1, 0, store.visibleQuests());

    expect(store.quests().map((quest) => quest.id)).toEqual([2, 1]);
    expect(questBoardService.reorderQuests).toHaveBeenCalledWith([
      { id: 2, sortOrder: 0, type: 'sub' },
      { id: 1, sortOrder: 1, type: 'sub' },
    ]);
  });

  it('keeps a deleted quest out of refreshed boards and undoes it exactly once', async () => {
    const quest = makeQuest();
    questBoardService.getBoard.mockResolvedValue(makeBoard({ quests: [quest] }));
    const store = await load();
    store.toggleExpand(quest);
    store.beginDelete(quest);
    store.beginDelete(quest);
    await store.load();
    expect(store.selectedQuest()).toBeNull();
    expect(store.quests()).toEqual([]);
    expect(store.pendingDeletes()).toHaveLength(1);
    store.undoDelete(quest.id);
    store.flushDeletes();
    expect(store.quests()).toEqual([quest]);
    expect(questBoardService.deleteQuest).not.toHaveBeenCalled();
  });

  it('does not restore a deleted quest from an earlier board request', async () => {
    const quest = makeQuest();
    const board = makeBoard({ quests: [quest] });
    questBoardService.getBoard.mockResolvedValue(board);
    const store = await load();
    let resolve!: (board: QuestBoardState) => void;
    questBoardService.getBoard.mockReturnValueOnce(new Promise(done => resolve = done));
    const refresh = store.load();
    store.beginDelete(quest);
    store.flushDeletes();
    await Promise.resolve();
    resolve(board);
    await refresh;
    expect(store.quests()).toEqual([]);
  });

  it('finishes pending deletes on exit and restores the row if deletion fails', async () => {
    const quest = makeQuest();
    questBoardService.getBoard.mockResolvedValue(makeBoard({ quests: [quest] }));
    questBoardService.deleteQuest.mockRejectedValueOnce(new Error('offline'));
    const store = await load();
    store.beginDelete(quest);
    store.flushDeletes();
    await Promise.resolve();
    expect(questBoardService.deleteQuest).toHaveBeenCalledOnce();
    expect(store.pendingDeletes()).toEqual([]);
    expect(store.quests()).toEqual([quest]);
  });

  it('saves only once and does not close a different draft when a response arrives late', async () => {
    const quests = [makeQuest(), makeQuest({ id: 2, title: 'Other quest' })];
    questBoardService.getBoard.mockResolvedValue(makeBoard({ quests }));
    const store = await load();
    store.toggleExpand(quests[0]);
    store.setEditDraft({ ...store.editDraft()!, title: 'Updated' });
    const saving = store.saveEdit(quests[0]);
    void store.saveEdit(quests[0]);
    store.toggleExpand(quests[1]);
    await saving;
    expect(questBoardService.updateQuest).toHaveBeenCalledOnce();
    expect(store.quests()[0].title).toBe('Updated');
    expect(store.editDraft()?.title).toBe('Other quest');
  });

  it('preserves failed quick capture and subtask text for retry', async () => {
    const quest = makeQuest();
    questBoardService.getBoard.mockResolvedValue(makeBoard({ quests: [quest] }));
    questBoardService.createQuest.mockRejectedValueOnce(new Error('offline'));
    questBoardService.addSubtask.mockRejectedValueOnce(new Error('offline'));
    const store = await load();
    await store.createQuest({
      title: 'Save me', type: 'main', priority: 'high', recurrence: 'none',
      dueDate: null, myGameId: 42, skillId: null,
    });
    expect(store.quickAddPreset()).toMatchObject({ title: 'Save me', myGameId: 42 });
    expect(store.quests()).toEqual([quest]);
    store.toggleExpand(quest);
    store.setSubtaskDraft(quest.id, 'Buy milk');
    await store.addSubtask(quest);
    expect(store.subtaskDraft(quest.id)).toBe('Buy milk');
    expect(store.editError()).toContain('subtask');
  });

  it('leaves the active filter and order intact after failed scheduling and reorder', async () => {
    const quests = [makeQuest(), makeQuest({ id: 2, priority: 'high', sortOrder: 1 })];
    questBoardService.getBoard.mockResolvedValue(makeBoard({ quests }));
    questBoardService.updateQuest.mockRejectedValueOnce(new Error('offline'));
    questBoardService.reorderQuests.mockRejectedValueOnce(new Error('offline'));
    const store = await load();
    store.setFilter('inbox');
    await store.pullNextQuestToToday();
    expect(store.filter()).toBe('inbox');
    await store.reorderQuests(0, 1, quests);
    expect(store.visibleQuests().map(item => item.id)).toEqual([1, 2]);
  });

  it('never replaces the skill list from a failed board load', async () => {
    questBoardService.getBoard.mockRejectedValueOnce(new Error('offline'));
    const store = await load();
    expect(store.hasBoard()).toBe(false);
    expect(await store.saveSkill({ name: 'Sketch', icon: 'star', color: '#123' }, null)).toBe(false);
    expect(questBoardService.saveSkills).not.toHaveBeenCalled();
  });

  it('does not award XP or add a skill if the server rejects the change', async () => {
    const skill = makeSkill({ nodes: ['Read'] });
    questBoardService.getBoard.mockResolvedValue(makeBoard({ xp: 8, skills: [skill] }));
    questBoardService.saveSkills.mockRejectedValue(new Error('offline'));
    const store = await load();
    await store.trainSkill(skill);
    await store.unlockNode({ skill, nodeIndex: 0 });
    expect(await store.saveSkill({ name: 'Sketch', icon: 'star', color: '#123' }, null)).toBe(false);
    expect(store.skills()).toEqual([skill]);
    expect(store.xp()).toBe(8);
    expect(store.savingSkills()).toBe(false);
  });
});
