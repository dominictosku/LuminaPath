import { GamingSession } from '../../planning/services/gaming-session.service';
import { Quest, QuestBoardState } from '../../quests/services/quest-board.service';
import { GameStatus, isGameBacklogStatus } from 'src/app/media/models/library-status.model';
import { startOfDay, toISODate } from 'src/app/shared/utils/date-helpers';
import { isDueByEndOfToday } from '../../quests/util/quest-due';

import {
  DashboardActivityItem,
  DashboardFocusItem,
  DashboardMediaItem,
  DashboardMetric,
} from '../models/dashboard.model';
import { dashboardItemRoute, isCompleted, daysUntil, progressOf, releaseDateOf, remainingLabel, statusLabel } from './dashboard-view.helpers';

/**
 * Pure derivations the home page uses to turn raw fetched data into the
 * cards / lists / metrics rendered by its sub-components. Each function
 * takes exactly what it needs — no `this`, no Angular — so the page can
 * stay thin and the math is unit-testable in isolation.
 */

export function getUpcomingReleases(mediaItems: DashboardMediaItem[], now: Date = new Date()): DashboardMediaItem[] {
  const today = startOfDay(now);
  return mediaItems
    .filter((item) => releaseDateOf(item) >= today)
    .sort((a, b) => releaseDateOf(a).getTime() - releaseDateOf(b).getTime())
    .slice(0, 5);
}

export function getBacklogItems(ownedItems: DashboardMediaItem[]): DashboardMediaItem[] {
  return ownedItems
    .filter((item) => item.kind === 'Game' ? isGameBacklogStatus(item.status) : item.status === GameStatus.Planned || item.status === GameStatus.OnHold)
    .sort((a, b) => b.remainingHours - a.remainingHours)
    .slice(0, 4);
}

export function nextSession(sessions: GamingSession[], now: Date = new Date()): GamingSession | null {
  return [...sessions]
    .filter((session) => !session.completed && new Date(session.scheduledAt) >= now)
    .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime())[0] ?? null;
}

export function openQuests(board: QuestBoardState | null): Quest[] {
  return board?.quests.filter((quest) => !quest.completed) ?? [];
}

export function completedQuests(board: QuestBoardState | null): Quest[] {
  return [...(board?.quests ?? [])]
    .filter((quest) => quest.completed)
    .sort(
      (a, b) =>
        new Date(b.completedAt ?? b.updatedAt ?? '').getTime() -
        new Date(a.completedAt ?? a.updatedAt ?? '').getTime(),
    );
}

export type MetricsInput = {
  libraryTotal: number;
  ownedItemCount: number;
  activeItemCount: number;
  completedItemCount: number;
  completionRate: number;
  remainingHours: number | null;
};

export function buildMetrics(input: MetricsInput): DashboardMetric[] {
  const ownedItems = input.libraryTotal || input.ownedItemCount;
  return [
    {
      label: 'Library',
      value: String(ownedItems),
      detail: 'Saved titles',
      icon: 'library-outline',
      tone: 'blue',
    },
    {
      label: 'Active',
      value: String(input.activeItemCount),
      detail: input.activeItemCount === 1 ? 'currently active item' : 'currently active items',
      icon: 'game-controller-outline',
      tone: 'green',
    },
    {
      label: 'Completed',
      value: String(input.completedItemCount),
      detail: `${input.completionRate}% completion rate`,
      icon: 'checkmark-done-outline',
      tone: 'amber',
    },
    {
      label: 'Backlog time',
      value: input.remainingHours === null ? 'Unavailable' : `${input.remainingHours}h`,
      detail: 'Estimated time remaining',
      icon: 'hourglass-outline',
      tone: 'rose',
    },
  ];
}

export type FocusInput = {
  sessions: GamingSession[];
  sessionsUnavailable?: boolean;
  board: QuestBoardState | null;
  upcomingReleases: DashboardMediaItem[];
  backlogItems: DashboardMediaItem[];
  now?: Date;
};

export function buildFocusItems(input: FocusInput): DashboardFocusItem[] {
  const now = input.now ?? new Date();
  const session = nextSession(input.sessions, now);
  const opens = openQuests(input.board);
  const dueQuests = opens.filter(quest => isDueByEndOfToday(quest, now)).length;
  const nextRelease = input.upcomingReleases[0] ?? null;
  const backlogPick = input.backlogItems[0] ?? null;

  return [
    {
      route: ['/weekly-schedule'],
      queryParams: session ? { sessionId: session.id, date: toISODate(new Date(session.scheduledAt)) } : undefined,
      actionLabel: session ? 'View session' : 'Open schedule',
      title: input.sessionsUnavailable ? 'Open schedule' : session ? session.gameName || 'Gaming session' : 'Plan a session',
      detail: input.sessionsUnavailable ? 'Sessions unavailable' : session
        ? `${formatShortDateTime(session.scheduledAt)} · ${session.durationMinutes} min`
        : 'No gaming session scheduled in the next two weeks',
      icon: 'calendar-clear-outline',
      tone: 'blue',
    },
    {
      route: ['/quests'],
      queryParams: dueQuests ? { filter: 'today' } : undefined,
      actionLabel: 'Open quests',
      title: !input.board ? 'Open quests' : dueQuests
        ? dueQuests === 1 ? '1 quest needs attention' : `${dueQuests} quests need attention`
        : 'Quest board is calm',
      detail: !input.board ? 'Quest counts unavailable' : dueQuests
        ? 'Due today or overdue'
        : `${opens.length} open quest${opens.length === 1 ? '' : 's'}`,
      icon: dueQuests ? 'alert-circle-outline' : 'checkbox-outline',
      tone: dueQuests ? 'amber' : 'green',
    },
    {
      route: nextRelease ? dashboardItemRoute(nextRelease) : ['/discover/releases'],
      actionLabel: nextRelease ? 'View release' : 'Explore releases',
      title: nextRelease?.name ?? 'No upcoming release',
      detail: nextRelease
        ? `${daysUntil(nextRelease, now)} · ${nextRelease.kind}`
        : 'Explore the release calendar',
      icon: 'sparkles-outline',
      tone: 'rose',
    },
    {
      route: backlogPick ? dashboardItemRoute(backlogPick) : ['/discover'],
      actionLabel: backlogPick ? 'View title' : 'Find a title',
      title: backlogPick?.name ?? 'Backlog is clear',
      detail: backlogPick
        ? `${remainingLabel(backlogPick)} · ${statusLabel(backlogPick)}`
        : 'No planned commitment found',
      icon: 'hourglass-outline',
      tone: 'blue',
    },
  ];
}

export type ActivityInput = {
  sessions: GamingSession[];
  board: QuestBoardState | null;
  upcomingReleases: DashboardMediaItem[];
  recentItems: DashboardMediaItem[];
  now?: Date;
};

/** Mixed timeline of "what's next" rows — capped at 8 because the rail is
 *  bounded. Order is: upcoming sessions, recent quest completions, upcoming
 *  releases, recently-added library items. */
export function buildActivityItems(input: ActivityInput): DashboardActivityItem[] {
  const items: DashboardActivityItem[] = [];
  const now = input.now ?? new Date();
  const session = nextSession(input.sessions, now);

  if (session) {
    items.push({
      title: session.gameName || 'Gaming session',
      detail: `Session ${formatShortDateTime(session.scheduledAt)}`,
      icon: 'time-outline',
    });
  }

  for (const quest of completedQuests(input.board).slice(0, 3)) {
    items.push({
      title: quest.title,
      detail: `Quest completed${quest.gameName ? ' · ' + quest.gameName : ''}`,
      icon: 'checkmark-done-outline',
    });
  }

  for (const release of input.upcomingReleases.slice(0, 2)) {
    items.push({
      title: release.name,
      detail: `Releases ${daysUntil(release, now)} · ${release.kind}`,
      icon: 'calendar-clear-outline',
    });
  }

  for (const item of input.recentItems.slice(0, 3)) {
    items.push({
      title: item.name,
      detail: `Recently added · ${item.kind}`,
      icon: 'library-outline',
    });
  }

  return items.slice(0, 8);
}

/** "Featured" hero pick: first active, fallback to next release, fallback to most recent. */
export function pickFeaturedItem(
  playingItems: DashboardMediaItem[],
  upcomingReleases: DashboardMediaItem[],
  recentItems: DashboardMediaItem[],
): DashboardMediaItem | null {
  return playingItems[0] ?? upcomingReleases[0] ?? recentItems[0] ?? null;
}

export function topPlayingItems(ownedItems: DashboardMediaItem[]): DashboardMediaItem[] {
  return ownedItems
    .filter((item) => item.status === GameStatus.Playing)
    .sort((a, b) => progressOf(b) - progressOf(a))
    .slice(0, 4);
}

export function mostRecentItems(mediaItems: DashboardMediaItem[]): DashboardMediaItem[] {
  return [...mediaItems].sort((a, b) => b.id - a.id).slice(0, 8);
}

export function sumRemainingHours(items: DashboardMediaItem[]): number {
  return Math.round(items.reduce((sum, item) => sum + item.remainingHours, 0));
}

export function sumPlayedHours(items: DashboardMediaItem[]): number {
  return Math.round(items.reduce((sum, item) => sum + item.playedHours, 0));
}

export function completionRateFor(ownedItems: DashboardMediaItem[]): { completed: number; rate: number } {
  const completed = ownedItems.filter(isCompleted).length;
  const rate = ownedItems.length === 0 ? 0 : Math.round((completed / ownedItems.length) * 100);
  return { completed, rate };
}

function formatShortDateTime(value: string): string {
  return new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}
