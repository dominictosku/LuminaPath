import { GameStatus, WatchStatus, gameStatusLabel, watchStatusLabel } from 'src/app/media/models/library-status.model';
import { releaseDateOfGame } from 'src/app/media/domain/game-library-metrics';
import { startOfDay } from 'src/app/shared/utils/date-helpers';
import { DashboardMediaItem } from '../models/dashboard.model';

/** Calendar date of the media item's release, or `Invalid Date` if unset. */
export function releaseDateOf(item: DashboardMediaItem): Date {
  return releaseDateOfGame(item);
}

/** "Today" / "Tomorrow" / "N days" relative to today. Empty if release date is invalid. */
export function daysUntil(item: DashboardMediaItem, now = new Date()): string {
  const date = releaseDateOf(item);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const today = startOfDay(now);
  const days = Math.round((startOfDay(date).getTime() - today.getTime()) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return `${days} days`;
}

/** Localised "Mon D, YYYY" or "No release date". */
export function releaseLabel(item: DashboardMediaItem): string {
  const date = releaseDateOf(item);
  if (Number.isNaN(date.getTime())) {
    return 'No release date';
  }
  return new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

export function statusLabel(item: DashboardMediaItem): string {
  return item.kind === 'Game' ? gameStatusLabel(item.status, 'Not started') : watchStatusLabel(item.status, 'Not started');
}

export function playedLabel(item: DashboardMediaItem): string {
  return `${Math.round(item.playedHours)}h logged`;
}

export function remainingLabel(item: DashboardMediaItem): string {
  if (isCompleted(item)) return 'Completed';
  return item.estimatedHours > 0 ? `~${Math.round(item.remainingHours)}h remaining` : 'Length unknown';
}

/** Actual episode progress when available; game hours remain explicitly estimates. */
export function progressSummary(item: DashboardMediaItem): string {
  if ((item.kind === 'Anime' || item.kind === 'Series') && item.currentEpisode != null) {
    return `Episode ${item.currentEpisode}${item.episodeCount ? ` of ${item.episodeCount}` : ''}`;
  }
  return `${playedLabel(item)} · ${remainingLabel(item)}`;
}

export function isCompleted(item: DashboardMediaItem): boolean {
  return item.status === (item.kind === 'Game' ? GameStatus.Completed : WatchStatus.Completed);
}

/** Completion wins over estimates. Episodic progress uses the actual episode count. */
export function progressOf(item: DashboardMediaItem): number {
  if (isCompleted(item)) return 100;
  if (item.episodeCount && item.currentEpisode != null) {
    return Math.min(100, Math.round(100 * item.currentEpisode / item.episodeCount));
  }
  const estimated = item.estimatedHours;
  if (estimated <= 0) return 0;
  return Math.min(100, Math.round((item.playedHours / estimated) * 100));
}

/** Route to the existing library detail view for each media kind. */
export function dashboardItemRoute(item: DashboardMediaItem): string[] {
  const paths = { Game: 'games', Anime: 'animes', Movie: 'movies', Series: 'series' };
  return ['/library', paths[item.kind], String(item.id)];
}
