import { startOfDay } from 'src/app/shared/utils/date-helpers';
import { mediaImageUrl } from 'src/app/shared/utils/media-url';
import { AchievementInfo, Quest } from '../../quests/services/quest-board.service';
import { BrowseItem } from '../../release-calendar/models/browse.model';
import { BacklogItem, KIND_COLORS, KIND_ICONS } from '../../statistics/models/statistic.model';
import { galaxyLibraryKind } from '../../statistics/domain/media-galaxy.layout';
import {
  JOURNEY_CATEGORY_COLORS,
  JourneyCategory,
  JourneyEra,
  JourneyMilestone,
  JourneyPathData,
  JourneyVec3,
  PositionedMilestone,
} from '../models/journey.model';

export const JOURNEY_PATH_LENGTH = 132;
const MIN_T = 0.04;
const MAX_T = 0.96;

export type JourneySourceInput = {
  media: readonly BacklogItem[];
  quests: readonly Quest[];
  achievements: readonly AchievementInfo[];
  gameReleases: readonly BrowseItem[];
  animeReleases: readonly BrowseItem[];
  now?: Date;
};

/**
 * Sample a smooth 3D point along the winding LuminaPath centerline for t in [0, 1].
 * t = 0 is the earliest recorded past; t = 1 stretches toward the future horizon.
 */
export function sampleJourneyPath(t: number): JourneyVec3 {
  const clamped = Math.max(0, Math.min(1, t));
  const x = Math.sin(clamped * Math.PI * 2.4) * 6.8 + Math.sin(clamped * Math.PI * 0.85) * 2.8;
  const y = Math.sin(clamped * Math.PI * 1.8) * 1.35 + clamped * 2.4;
  const z = -clamped * JOURNEY_PATH_LENGTH;
  return { x, y, z };
}

/**
 * Approximate normalized forward tangent along the path at t.
 */
export function sampleJourneyTangent(t: number): JourneyVec3 {
  const eps = 0.002;
  const a = sampleJourneyPath(Math.max(0, t - eps));
  const b = sampleJourneyPath(Math.min(1, t + eps));
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
  return { x: dx / len, y: dy / len, z: dz / len };
}

/**
 * Collect and normalize milestones across media completions, quests,
 * achievements, and upcoming releases into a chronological stream.
 */
export function collectJourneyMilestones(input: JourneySourceInput): JourneyMilestone[] {
  const now = input.now ?? new Date();
  const todayStart = startOfDay(now).getTime();
  const tomorrowStart = todayStart + 86_400_000;
  const milestones: JourneyMilestone[] = [];

  // 1. Media completions & started milestones
  for (const item of input.media) {
    const milestoneDate = item.completed
      ? (item.endDate ?? item.startDate)
      : item.active
        ? item.startDate
        : null;
    if (!milestoneDate) continue;

    const era = eraForDate(milestoneDate, todayStart, tomorrowStart);
    const hours = item.consumedHours > 0 ? `${Math.round(item.consumedHours * 10) / 10}h` : '';
    const rating = item.rating ? `★ ${item.rating}/10` : '';
    const details = [rating, hours].filter(Boolean).join(' · ');

    milestones.push({
      id: `media:${item.kind}:${item.id}`,
      category: 'media',
      era,
      date: milestoneDate,
      title: item.name,
      subtitle: item.completed ? `Completed ${item.kind.toLowerCase()}` : `Active ${item.kind.toLowerCase()}`,
      badge: item.kind,
      color: KIND_COLORS[item.kind],
      icon: KIND_ICONS[item.kind],
      imageUrl: item.imageUrl ?? null,
      detailText: details || item.statusLabel,
      featured: (item.rating ?? 0) >= 9 || item.consumedHours >= 45,
      route: ['/library'],
      queryParams: { mediaKind: galaxyLibraryKind(item.kind), mediaId: item.id },
    });
  }

  // 2. Completed quests (past/today) & scheduled upcoming quests (today/future)
  for (const quest of input.quests) {
    if (quest.completed && quest.completedAt) {
      const doneDate = toValidDate(quest.completedAt);
      if (!doneDate) continue;
      milestones.push({
        id: `quest:done:${quest.id}`,
        category: 'quest',
        era: eraForDate(doneDate, todayStart, tomorrowStart),
        date: doneDate,
        title: quest.title,
        subtitle: quest.skillName ? `Quest · ${quest.skillName}` : 'Completed quest',
        badge: `+${quest.rewardXp} XP`,
        color: JOURNEY_CATEGORY_COLORS.quest,
        icon: 'checkmark-circle',
        detailText: quest.gameName ? `Linked to ${quest.gameName}` : `${quest.type.toUpperCase()} quest`,
        featured: quest.type === 'main' || quest.rewardXp >= 120,
        route: ['/quests'],
        queryParams: { questId: quest.id },
      });
    } else if (!quest.completed && quest.dueDate) {
      const due = toValidDate(quest.dueDate);
      if (!due || due.getTime() < todayStart) continue;
      milestones.push({
        id: `quest:due:${quest.id}`,
        category: 'quest',
        era: eraForDate(due, todayStart, tomorrowStart),
        date: due,
        title: quest.title,
        subtitle: 'Scheduled quest',
        badge: quest.priority === 'high' ? 'High priority' : 'Upcoming',
        color: '#2dd4bf',
        icon: 'flag-outline',
        detailText: quest.skillName ? `Trains ${quest.skillName}` : `${quest.rewardXp} XP reward`,
        featured: quest.priority === 'high' || quest.type === 'main',
        route: ['/quests'],
        queryParams: { questId: quest.id },
      });
    }
  }

  // 3. Unlocked achievements
  for (const achievement of input.achievements) {
    const unlocked = toValidDate(achievement.unlockedAt);
    if (!unlocked) continue;
    milestones.push({
      id: `achievement:${achievement.code}`,
      category: 'achievement',
      era: eraForDate(unlocked, todayStart, tomorrowStart),
      date: unlocked,
      title: achievement.title,
      subtitle: 'Achievement unlocked',
      badge: 'Milestone',
      color: JOURNEY_CATEGORY_COLORS.achievement,
      icon: achievement.icon || 'trophy-outline',
      detailText: achievement.description,
      featured: true,
      route: ['/quests'],
    });
  }

  // 4. Upcoming game & anime releases on the horizon
  const pushReleases = (
    releases: readonly BrowseItem[],
    kindLabel: 'Game release' | 'Anime release',
    kindKey: 'games' | 'animes',
    color: string,
    icon: string,
  ) => {
    const seen = new Set<number>();
    for (const release of releases) {
      if (seen.has(release.id)) continue;
      const relDate = toValidDate(release.releaseDate);
      if (!relDate || relDate.getTime() < todayStart) continue;
      seen.add(release.id);

      const daysAway = Math.max(0, Math.ceil((startOfDay(relDate).getTime() - todayStart) / 86_400_000));
      const countdown = daysAway === 0 ? 'Releases today' : daysAway === 1 ? 'Tomorrow' : `In ${daysAway} days`;

      const inLibrary = Boolean(release.libraryEntry);
      milestones.push({
        id: `release:${kindKey}:${release.id}`,
        category: 'release',
        era: daysAway === 0 ? 'present' : 'future',
        date: relDate,
        title: release.name,
        subtitle: kindLabel,
        badge: countdown,
        color,
        icon,
        imageUrl: mediaImageUrl(release.image, '') || null,
        detailText: release.genre || (inLibrary ? 'In your library' : 'Upcoming release'),
        featured: inLibrary,
        route: inLibrary ? ['/library'] : ['/discover/releases'],
        queryParams: inLibrary ? { mediaKind: kindKey, mediaId: release.id } : undefined,
      });
    }
  };

  pushReleases(input.gameReleases, 'Game release', 'games', '#818cf8', 'game-controller-outline');
  pushReleases(input.animeReleases, 'Anime release', 'animes', '#e879f9', 'tv-outline');

  milestones.sort((a, b) => a.date.getTime() - b.date.getTime() || a.id.localeCompare(b.id));

  // Cap very large histories while preserving the full future horizon and most
  // recent past milestones so the 3D path stays readable and fast.
  const pastOrPresent = milestones.filter((m) => m.era !== 'future');
  const future = milestones.filter((m) => m.era === 'future');
  const trimmedPast = pastOrPresent.slice(-90);
  const trimmedFuture = future.slice(0, 45);

  return [...trimmedPast, ...trimmedFuture];
}

/**
 * Filter milestones by category (null returns all).
 */
export function filterJourneyMilestones(
  milestones: readonly JourneyMilestone[],
  category: JourneyCategory | null,
): JourneyMilestone[] {
  if (!category) return [...milestones];
  return milestones.filter((item) => item.category === category);
}

/**
 * Place chronological milestones cleanly along the 3D LuminaPath, anchoring
 * the "Today" portal between past and future milestones.
 */
export function buildJourneyPathData(
  milestones: readonly JourneyMilestone[],
): JourneyPathData {
  const past = milestones.filter((item) => item.era === 'past');
  const present = milestones.filter((item) => item.era === 'present');
  const future = milestones.filter((item) => item.era === 'future');

  if (!milestones.length) {
    return {
      milestones: [],
      nowT: 0.5,
      pastCount: 0,
      futureCount: 0,
    };
  }

  // Reserve balanced space on the path for Past vs Future so the "Today" portal
  // sits naturally where the user expects it.
  let nowT: number;
  if (!past.length && !future.length) {
    nowT = 0.5;
  } else if (!past.length) {
    nowT = 0.16;
  } else if (!future.length) {
    nowT = 0.84;
  } else {
    const ratio = past.length / (past.length + future.length);
    nowT = Math.max(0.24, Math.min(0.76, ratio));
  }

  const positioned: PositionedMilestone[] = [];
  const gap = 0.032;

  // Place past milestones along [MIN_T, nowT - gap]
  const pastEnd = Math.max(MIN_T, nowT - gap);
  past.forEach((item, index) => {
    const t = past.length === 1
      ? (MIN_T + pastEnd) * 0.5
      : MIN_T + (index / (past.length - 1)) * (pastEnd - MIN_T);
    positioned.push(positionMilestone(item, t, positioned.length));
  });

  // Place present milestones tightly clustered around nowT
  present.forEach((item, index) => {
    const spread = present.length === 1 ? 0 : ((index / (present.length - 1)) - 0.5) * 0.036;
    positioned.push(positionMilestone(item, Math.max(MIN_T, Math.min(MAX_T, nowT + spread)), positioned.length));
  });

  // Place future milestones along [nowT + gap, MAX_T]
  const futureStart = Math.min(MAX_T, nowT + gap);
  future.forEach((item, index) => {
    const t = future.length === 1
      ? (futureStart + MAX_T) * 0.5
      : futureStart + (index / (future.length - 1)) * (MAX_T - futureStart);
    positioned.push(positionMilestone(item, t, positioned.length));
  });

  return {
    milestones: positioned,
    nowT,
    pastCount: past.length,
    futureCount: future.length,
  };
}

function positionMilestone(
  item: JourneyMilestone,
  t: number,
  orderIndex: number,
): PositionedMilestone {
  const anchor = sampleJourneyPath(t);
  const tangent = sampleJourneyTangent(t);

  // Horizontal normal perpendicular to path tangent in XZ plane.
  const nx = -tangent.z;
  const nz = tangent.x;
  const nLen = Math.sqrt(nx * nx + nz * nz) || 1;
  const side = orderIndex % 2 === 0 ? -1 : 1;
  const lateral = (item.featured ? 3.2 : 2.6) + ((orderIndex % 3) * 0.45);
  const lift = (item.featured ? 2.15 : 1.55) + ((orderIndex % 4) * 0.28);

  const position: JourneyVec3 = {
    x: anchor.x + (nx / nLen) * side * lateral,
    y: anchor.y + lift,
    z: anchor.z + (nz / nLen) * side * lateral,
  };

  return {
    ...item,
    t,
    anchor,
    position,
    radius: item.featured ? 0.54 : 0.4,
  };
}

function eraForDate(date: Date, todayStart: number, tomorrowStart: number): JourneyEra {
  const time = date.getTime();
  if (time < todayStart) return 'past';
  if (time < tomorrowStart) return 'present';
  return 'future';
}

function toValidDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return isNaN(parsed.getTime()) ? null : parsed;
}
