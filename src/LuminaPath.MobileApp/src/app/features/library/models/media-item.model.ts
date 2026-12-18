import { MediaFile } from 'src/app/shared/models/media-file.model';

export type MediaKind = 'games' | 'animes' | 'movies' | 'series';

export interface UserMediaEntry {
  id: number;
  priority?: number | null;
  rating: number | null;
  startDate: Date | string | null;
  endDate: Date | string | null;
  status: number;
  timeSpend: number | null;
  personalNotes?: string | null;
  myGameInfo?: { trackedHours?: number | null } | null;
  currentWatchTimeMinutes?: number | null;
  currentEpisode?: number | null;
}

export interface MediaItem {
  id: number;
  name: string;
  description: string;
  releaseDate: Date | string | null;
  genre: string;
  image: MediaFile | null;
  kind: MediaKind;
  libraryEntry: UserMediaEntry | null;
  platforms?: number | null;
  playtime?: number | null;
  expectedWatchTimePerEpisodeMinutes?: number | null;
  expectedWatchTimeMinutes?: number | null;
  episodeCount?: number | null;
}

export type { LibraryEntryDetails } from 'src/app/shared/models/library-entry-details';
