import type { MediaKind } from './media-item.model';

/** Common library data for Journey and Statistics. */
export type StatisticKind = 'Games' | 'Anime' | 'Movies' | 'Series';

export type BacklogItem = {
  id: number;
  kind: StatisticKind;
  name: string;
  status: number;
  statusLabel: string;
  estimatedHours: number;
  consumedHours: number;
  remainingHours: number;
  completed: boolean;
  active: boolean;
  dropped: boolean;
  rating: number | null;
  genre: string;
  imageUrl?: string | null;
  startDate: Date | null;
  endDate: Date | null;
};

export const KIND_COLORS: Record<StatisticKind, string> = {
  Games: '#60a5fa',
  Anime: '#c084fc',
  Movies: '#fbbf24',
  Series: '#22d3ee',
};

export const KIND_ICONS: Record<StatisticKind, string> = {
  Games: 'game-controller-outline',
  Anime: 'tv-outline',
  Movies: 'film-outline',
  Series: 'layers-outline',
};

/**
 * Map a StatisticKind to the /library route's mediaKind query param.
 */
export function libraryKindFor(kind: StatisticKind): MediaKind {
  switch (kind) {
    case 'Games':
      return 'games';
    case 'Anime':
      return 'animes';
    case 'Movies':
      return 'movies';
    case 'Series':
      return 'series';
  }
}
