import { Injectable } from '@angular/core';
import { capitalize, formatHoursMinutes } from 'src/app/shared/utils/format';
import { platformLabelFromValue } from '../../games/models/games.model';
import { LibraryEntryDetails, MediaItem, UserMediaEntry } from '../models/media-item.model';
import { MediaLibraryForm, MediaStatusOption } from '../models/media-library-form.model';
import { MediaModeOption } from 'src/app/shared/services/media-mode.service';
import { GameStatus, WATCH_STATUS_LABELS, WatchStatus } from '../models/library-status.model';
import {
  expectedHoursOf,
  isEpisodeMode,
  isGamesMode,
  libraryEntry,
  playedOf,
  progressOf,
  remainingOf,
  statusOf,
} from '../domain/media-library-metrics';

@Injectable({
  providedIn: 'root',
})
export class MediaLibraryViewService {
  private readonly releaseDateFormat = new Intl.DateTimeFormat('en', {
    month: 'short', day: 'numeric', year: 'numeric',
  });

  readonly gameStatusOptions: MediaStatusOption[] = [
    { label: 'On hold', value: GameStatus.OnHold },
    { label: 'Planned', value: GameStatus.Planned },
    { label: 'Playing', value: GameStatus.Playing },
    { label: 'Story complete', value: GameStatus.StoryComplete },
    { label: 'Completed', value: GameStatus.Completed },
    { label: 'Main game', value: GameStatus.MainGame },
  ];

  readonly watchStatusOptions: MediaStatusOption[] = [
    { label: WATCH_STATUS_LABELS[WatchStatus.OnHold], value: WatchStatus.OnHold },
    { label: WATCH_STATUS_LABELS[WatchStatus.Planned], value: WatchStatus.Planned },
    { label: WATCH_STATUS_LABELS[WatchStatus.Watching], value: WatchStatus.Watching },
    { label: WATCH_STATUS_LABELS[WatchStatus.Completed], value: WatchStatus.Completed },
    { label: WATCH_STATUS_LABELS[WatchStatus.Dropped], value: WatchStatus.Dropped },
  ];

  isGamesMode(mode: MediaModeOption): boolean {
    return isGamesMode(mode);
  }

  isEpisodeMode(mode: MediaModeOption): boolean {
    return isEpisodeMode(mode);
  }

  statusOptions(mode: MediaModeOption): MediaStatusOption[] {
    return this.isGamesMode(mode) ? this.gameStatusOptions : this.watchStatusOptions;
  }

  heroTitle(mode: MediaModeOption): string {
    switch (mode.id) {
      case 'animes':
        return 'Find what to watch next.';
      case 'movies':
        return 'Plan the next movie night.';
      case 'series':
        return 'Keep every episode on track.';
      case 'games':
      default:
        return 'Find what to play next.';
    }
  }

  heroDescription(mode: MediaModeOption): string {
    return `Browse the catalog, track your owned ${mode.label.toLowerCase()}, and keep your backlog readable.`;
  }

  resultTitle(count: number, mode: MediaModeOption): string {
    return `${count} ${count === 1 ? mode.singular : mode.label.toLowerCase()}`;
  }

  emptyTitle(mode: MediaModeOption): string {
    return `No ${mode.label.toLowerCase()} match`;
  }

  platformLabel(value: number | null | undefined): string {
    return platformLabelFromValue(value);
  }

  statusLabel(item: MediaItem, mode: MediaModeOption): string {
    const status = this.statusOptions(mode).find((option) => option.value === this.statusOf(item));
    return status?.label ?? 'Catalog';
  }

  releaseLabel(item: MediaItem): string {
    const date = item.releaseDate ? new Date(item.releaseDate) : null;

    if (!date || Number.isNaN(date.getTime())) {
      return 'No date';
    }

    return this.releaseDateFormat.format(date);
  }

  progressOf(item: MediaItem, mode: MediaModeOption): number {
    return progressOf(item, mode);
  }

  playedLabel(item: MediaItem, mode: MediaModeOption): string {
    return this.isGamesMode(mode)
      ? `${Math.round(this.playedOf(item, mode))}h played`
      : `${Math.round(this.playedOf(item, mode) * 60)}m watched`;
  }

  trackingSummary(item: MediaItem, mode: MediaModeOption): string {
    if (this.isEpisodeMode(mode)) return this.episodeLabel(item, mode);
    return `${this.playedLabel(item, mode)} · ${this.remainingLabel(item, mode)}`;
  }

  /** Only measured watch progress gets a percentage; game time is an estimate. */
  measuredProgress(item: MediaItem, mode: MediaModeOption): number | null {
    if (!item.libraryEntry || this.isGamesMode(mode)) return null;
    if (this.isEpisodeMode(mode)) {
      return item.episodeCount && item.episodeCount > 0
        ? Math.min(100, Math.round((item.libraryEntry.currentEpisode ?? 0) / item.episodeCount * 100)) : null;
    }
    return this.expectedHoursOf(item, mode) > 0 ? this.progressOf(item, mode) : null;
  }

  remainingLabel(item: MediaItem, mode: MediaModeOption): string {
    if (this.expectedHoursOf(item, mode) <= 0) return 'Length unknown';
    return this.isGamesMode(mode)
      ? `~${Math.round(this.remainingOf(item, mode))}h remaining`
      : `~${Math.round(this.remainingOf(item, mode) * 60)}m remaining`;
  }

  durationLabel(item: MediaItem, mode: MediaModeOption): string {
    if (this.isGamesMode(mode)) {
      return `${item.playtime || 0}h`;
    }

    const minutes = Number(item.expectedWatchTimeMinutes) || Math.round((Number(item.playtime) || 0) * 60);
    return formatHoursMinutes(minutes);
  }

  episodeLabel(item: MediaItem, mode: MediaModeOption): string {
    if (!this.isEpisodeMode(mode)) {
      return '';
    }

    const currentEpisode = Number(item.libraryEntry?.currentEpisode) || 0;
    const episodeCount = Number(item.episodeCount) || 0;
    return episodeCount > 0 ? `Episode ${currentEpisode} of ${episodeCount}` : `Episode ${currentEpisode}`;
  }

  mediaTypeLabel(item: MediaItem, mode: MediaModeOption): string {
    if (this.isGamesMode(mode)) {
      return this.platformLabel(item.platforms);
    }

    if (this.isEpisodeMode(mode)) {
      return this.episodeLabel(item, mode);
    }

    return capitalize(item.kind.slice(0, -1) || mode.singular);
  }

  hasLibraryEntry(item: MediaItem): boolean {
    return !!item.libraryEntry;
  }

  remainingOf(item: MediaItem, mode: MediaModeOption): number {
    return remainingOf(item, mode);
  }

  statusOf(item: MediaItem): number {
    return statusOf(item);
  }

  createLibraryForm(item: MediaItem | null, mode: MediaModeOption): MediaLibraryForm {
    const entry = item?.libraryEntry;
    const minutes = entry?.currentWatchTimeMinutes;

    return {
      status: Number(entry?.status ?? GameStatus.Planned),
      timeSpend: !this.isGamesMode(mode) && minutes != null ? minutes / 60 : entry?.timeSpend ?? 0,
      priority: entry ? entry.priority : 0,
      personalNotes: entry?.personalNotes,
      rating: entry?.rating ?? null,
      startDate: this.dateInputValue(entry?.startDate),
      endDate: this.dateInputValue(entry?.endDate),
      currentEpisode: entry?.currentEpisode ?? null,
    };
  }

  toLibraryEntryDetails(form: MediaLibraryForm, mode: MediaModeOption): LibraryEntryDetails {
    return {
      status: Number(form.status),
      timeSpend: this.numberOrNull(form.timeSpend),
      priority: form.priority,
      personalNotes: form.personalNotes,
      rating: this.numberOrNull(form.rating),
      startDate: form.startDate || null,
      endDate: form.endDate || null,
      currentEpisode: this.isEpisodeMode(mode) ? this.numberOrNull(form.currentEpisode) : null,
    };
  }

  libraryEntry(item: MediaItem): UserMediaEntry | null {
    return libraryEntry(item);
  }

  playedOf(item: MediaItem, mode: MediaModeOption): number {
    return playedOf(item, mode);
  }

  private expectedHoursOf(item: MediaItem, mode: MediaModeOption): number {
    return expectedHoursOf(item, mode);
  }

  private dateInputValue(value: Date | string | null | undefined): string {
    if (!value) {
      return '';
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return '';
    }

    return date.toISOString().slice(0, 10);
  }

  private numberOrNull(value: number | string | null): number | null {
    if (value === null || value === '') {
      return null;
    }

    const numericValue = Number(value);
    return Number.isFinite(numericValue) ? numericValue : null;
  }

}
