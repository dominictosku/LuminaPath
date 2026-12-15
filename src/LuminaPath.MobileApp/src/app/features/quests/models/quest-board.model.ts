export type QuestType = 'main' | 'sub' | 'faction';

export type QuestPriority = 'low' | 'medium' | 'high';

export type QuestRecurrence = 'none' | 'daily' | 'weekly' | 'monthly';

export type QuestEditScope = 'occurrence' | 'series';

export type Quest = {
  id: number;
  title: string;
  notes?: string | null;
  type: QuestType;
  priority: QuestPriority;
  recurrence: QuestRecurrence;
  dueDate?: string | null;
  scheduledStartAt?: string | null;
  scheduledEndAt?: string | null;
  questSeriesId?: number | null;
  overridesQuestSeries?: boolean;
  seriesOccurrenceDate?: string | null;
  projectsQuestSeries?: boolean;
  seriesRecurrence?: QuestRecurrence | null;
  seriesScheduledStartAt?: string | null;
  seriesScheduledEndAt?: string | null;
  tags: string[];
  completed: boolean;
  completedAt?: string;
  createdAt?: string;
  updatedAt?: string;
  rewardXp: number;
  sortOrder: number;
  myGameId?: number | null;
  gameName?: string | null;
  skillId?: number | null;
  skillName?: string | null;
  folderId?: number | null;
  folderName?: string | null;
  folderEmoji?: string | null;
  subtasks: QuestSubtask[];
};

export type QuestFolder = {
  id: number;
  name: string;
  emoji: string;
  color?: string | null;
  sectionName?: string | null;
  sortOrder: number;
};

export type QuestFolderCreate = {
  name: string;
  emoji: string;
  color?: string | null;
  sectionName?: string | null;
};

export type QuestFolderUpdate = {
  name?: string;
  emoji?: string;
  color?: string | null;
  clearColor?: boolean;
  sectionName?: string | null;
  clearSectionName?: boolean;
  sortOrder?: number;
};

export type QuestSubtask = {
  id: number;
  title: string;
  completed: boolean;
  completedAt?: string;
  sortOrder: number;
};

export type QuestCreate = {
  title: string;
  notes?: string | null;
  type?: QuestType;
  priority?: QuestPriority;
  recurrence?: QuestRecurrence;
  dueDate?: string | null;
  scheduledStartAt?: string | null;
  scheduledEndAt?: string | null;
  tags?: string[];
  myGameId?: number | null;
  skillId?: number | null;
  folderId?: number | null;
};

export type QuestUpdate = {
  title?: string;
  notes?: string | null;
  type?: QuestType;
  priority?: QuestPriority;
  recurrence?: QuestRecurrence;
  dueDate?: string | null;
  clearDueDate?: boolean;
  scheduledStartAt?: string | null;
  scheduledEndAt?: string | null;
  clearSchedule?: boolean;
  editScope?: QuestEditScope;
  tags?: string[];
  completed?: boolean;
  myGameId?: number | null;
  clearMyGame?: boolean;
  sortOrder?: number;
  skillId?: number | null;
  clearSkill?: boolean;
  folderId?: number | null;
  clearFolder?: boolean;
};

export type QuestOccurrenceCreate = {
  occurrenceDate: string;
  scheduledStartAt?: string | null;
  scheduledEndAt?: string | null;
};

export type QuestSubtaskUpdate = {
  title?: string;
  completed?: boolean;
  sortOrder?: number;
};

export type QuestReorderItem = {
  id: number;
  sortOrder: number;
  type: QuestType;
};

export type QuestMutationResult = {
  quest: Quest;
  spawnedQuest?: Quest | null;
  totalXp: number;
  currentStreakDays: number;
  longestStreakDays: number;
  awardedSkillXp?: number | null;
  awardedSkillId?: number | null;
  unlockedAchievements: AchievementInfo[];
};

export type AchievementInfo = {
  code: string;
  title: string;
  description: string;
  icon: string;
  unlockedAt: string;
};

export type QuestSkill = {
  id: number;
  name: string;
  icon: string;
  color: string;
  xp: number;
  nodes: string[];
  unlockedNodes: number[];
};

export type QuestBoardState = {
  xp: number;
  currentStreakDays: number;
  longestStreakDays: number;
  lastCompletionDate?: string | null;
  quests: Quest[];
  skills: QuestSkill[];
  /**
   * Optional so existing test fixtures + dashboard derivation snapshots
   * stay compile-clean. `toState()` always returns a real array.
   */
  folders?: QuestFolder[];
  achievements: AchievementInfo[];
};
