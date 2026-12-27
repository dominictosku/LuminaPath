import { AchievementInfo, Quest } from '../../quests/services/quest-board.service';
import { BrowseItem } from '../../release-calendar/models/browse.model';
import { BacklogItem } from '../../statistics/models/statistic.model';
import {
  buildJourneyPathData,
  collectJourneyMilestones,
  filterJourneyMilestones,
  sampleJourneyPath,
} from './journey-timeline.builder';

const NOW = new Date('2026-06-15T12:00:00.000Z');

function makeMedia(overrides: Partial<BacklogItem> = {}): BacklogItem {
  return {
    id: 1,
    kind: 'Games',
    name: 'Hades',
    status: 4,
    statusLabel: 'Completed',
    estimatedHours: 30,
    consumedHours: 42,
    remainingHours: 0,
    completed: true,
    active: false,
    dropped: false,
    rating: 9,
    genre: 'Roguelike',
    imageUrl: null,
    startDate: new Date('2026-05-01T00:00:00.000Z'),
    endDate: new Date('2026-05-20T00:00:00.000Z'),
    ...overrides,
  };
}

function makeQuest(overrides: Partial<Quest> = {}): Quest {
  return {
    id: 10,
    title: 'Finish chapter 3',
    type: 'main',
    priority: 'high',
    recurrence: 'none',
    tags: [],
    completed: false,
    rewardXp: 150,
    sortOrder: 0,
    subtasks: [],
    ...overrides,
  };
}

function makeRelease(overrides: Partial<BrowseItem> = {}): BrowseItem {
  return {
    id: 200,
    name: 'Silksong',
    description: '',
    releaseDate: '2026-07-01T00:00:00.000Z',
    genre: 'Metroidvania',
    kind: 'games',
    addedCount: 1,
    image: null,
    libraryEntry: { id: 1, status: 1 } as BrowseItem['libraryEntry'],
    ...overrides,
  };
}

describe('journey-timeline.builder', () => {
  it('collects and orders past media, quests, achievements, and future releases', () => {
    const achievements: AchievementInfo[] = [
      {
        code: 'first_quest',
        title: 'First Steps',
        description: 'Completed your first quest',
        icon: 'trophy-outline',
        unlockedAt: '2026-06-01T08:00:00.000Z',
      },
    ];

    const milestones = collectJourneyMilestones({
      now: NOW,
      media: [makeMedia()],
      quests: [
        makeQuest({ id: 11, title: 'Past quest', completed: true, completedAt: '2026-06-10T10:00:00.000Z' }),
        makeQuest({ id: 12, title: 'Future quest', completed: false, dueDate: '2026-06-22T00:00:00.000Z' }),
        makeQuest({ id: 13, title: 'Overdue ignored', completed: false, dueDate: '2026-06-01T00:00:00.000Z' }),
      ],
      achievements,
      gameReleases: [
        makeRelease({ id: 201, name: 'Old release', releaseDate: '2026-01-01T00:00:00.000Z' }),
        makeRelease({ id: 202, name: 'Upcoming RPG', releaseDate: '2026-07-10T00:00:00.000Z' }),
      ],
      animeReleases: [],
    });

    expect(milestones.map((m) => m.title)).toEqual([
      'Hades',
      'First Steps',
      'Past quest',
      'Future quest',
      'Upcoming RPG',
    ]);
    expect(milestones.map((m) => m.era)).toEqual(['past', 'past', 'past', 'future', 'future']);
    expect(filterJourneyMilestones(milestones, 'release')).toHaveLength(1);
    expect(filterJourneyMilestones(milestones, 'achievement')).toHaveLength(1);
  });

  it('positions past milestones before nowT and future milestones after nowT along the curve', () => {
    const milestones = collectJourneyMilestones({
      now: NOW,
      media: [
        makeMedia({ id: 1, endDate: new Date('2026-04-01T00:00:00.000Z') }),
        makeMedia({ id: 2, name: 'Arcane', kind: 'Series', endDate: new Date('2026-06-05T00:00:00.000Z') }),
      ],
      quests: [
        makeQuest({ id: 14, title: 'Today quest', completed: false, dueDate: '2026-06-15T12:00:00.000Z' }),
      ],
      achievements: [],
      gameReleases: [
        makeRelease({ id: 300, releaseDate: '2026-08-01T00:00:00.000Z' }),
      ],
      animeReleases: [],
    });

    const data = buildJourneyPathData(milestones);

    expect(data.pastCount).toBe(2);
    expect(data.futureCount).toBe(1);
    expect(data.milestones).toHaveLength(4);
    for (const item of data.milestones) {
      if (item.era === 'past') expect(item.t).toBeLessThan(data.nowT);
      if (item.era === 'future') expect(item.t).toBeGreaterThan(data.nowT);
      expect(item.position.y).toBeGreaterThan(item.anchor.y);
    }

    const start = sampleJourneyPath(0);
    const end = sampleJourneyPath(1);
    expect(end.z).toBeLessThan(start.z);
  });
});
