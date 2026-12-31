import { BacklogItem, StatisticKind } from '../models/backlog-item.model';
import { mediaImageUrl } from 'src/app/shared/utils/media-url';
import { Anime } from '../models/anime.model';
import { Game } from '../models/games.model';
import { Movie } from '../models/movies.model';
import { Series } from '../models/series.model';
import { GameStatus, WatchStatus, gameStatusLabel, watchStatusLabel } from '../models/library-status.model';

export function fromGame(game: Game): BacklogItem {
  const status = Number(game.myGames?.status ?? -1);
  const estimatedHours = Number(game.playtime) || 0;
  const consumedHours = (Number(game.myGames?.timeSpend) || 0) + (Number(game.myGames?.myGameInfo?.trackedHours) || 0);
  return createItem({
    id: game.id,
    kind: 'Games',
    name: game.name,
    status,
    estimatedHours,
    consumedHours,
    completedStatus: GameStatus.Completed,
    activeStatus: GameStatus.Playing,
    droppedStatus: null,
    statusLabel: gameStatusLabel(status),
    rating: game.myGames?.rating ?? null,
    genre: game.genre ?? '',
    imageUrl: mediaImageUrl(game.image, '') || null,
    startDate: toDate(game.myGames?.startDate),
    endDate: toDate(game.myGames?.endDate),
  });
}

export function fromAnime(anime: Anime): BacklogItem {
  return fromWatchItem(
    'Anime',
    anime.id,
    anime.name,
    anime.myAnimes?.status,
    anime.expectedWatchTimeMinutes,
    anime.myAnimes?.currentWatchTimeMinutes,
    anime.myAnimes?.rating ?? null,
    anime.genre ?? '',
    mediaImageUrl(anime.image, '') || null,
    toDate(anime.myAnimes?.startDate),
    toDate(anime.myAnimes?.endDate),
  );
}

export function fromMovie(movie: Movie): BacklogItem {
  return fromWatchItem(
    'Movies',
    movie.id,
    movie.name,
    movie.myMovies?.status,
    movie.expectedWatchTimeMinutes,
    movie.myMovies?.currentWatchTimeMinutes,
    movie.myMovies?.rating ?? null,
    movie.genre ?? '',
    mediaImageUrl(movie.image, '') || null,
    toDate(movie.myMovies?.startDate),
    toDate(movie.myMovies?.endDate),
  );
}

export function fromSeries(series: Series): BacklogItem {
  return fromWatchItem(
    'Series',
    series.id,
    series.name,
    series.mySeries?.status,
    series.expectedWatchTimeMinutes,
    series.mySeries?.currentWatchTimeMinutes,
    series.mySeries?.rating ?? null,
    series.genre ?? '',
    mediaImageUrl(series.image, '') || null,
    toDate(series.mySeries?.startDate),
    toDate(series.mySeries?.endDate),
  );
}

function fromWatchItem(
  kind: StatisticKind,
  id: number,
  name: string,
  statusValue: number | null | undefined,
  expectedMinutes: number | null | undefined,
  watchedMinutes: number | null | undefined,
  rating: number | null,
  genre: string,
  imageUrl: string | null,
  startDate: Date | null,
  endDate: Date | null,
): BacklogItem {
  const status = Number(statusValue ?? -1);
  return createItem({
    id,
    kind,
    name,
    status,
    estimatedHours: (Number(expectedMinutes) || 0) / 60,
    consumedHours: (Number(watchedMinutes) || 0) / 60,
    completedStatus: WatchStatus.Completed,
    activeStatus: WatchStatus.Watching,
    droppedStatus: WatchStatus.Dropped,
    statusLabel: watchStatusLabel(status),
    rating,
    genre,
    imageUrl,
    startDate,
    endDate,
  });
}

function createItem(input: {
  id: number;
  kind: StatisticKind;
  name: string;
  status: number;
  estimatedHours: number;
  consumedHours: number;
  completedStatus: number;
  activeStatus: number;
  droppedStatus: number | null;
  statusLabel: string;
  rating: number | null;
  genre: string;
  imageUrl: string | null;
  startDate: Date | null;
  endDate: Date | null;
}): BacklogItem {
  return {
    id: input.id,
    kind: input.kind,
    name: input.name,
    status: input.status,
    statusLabel: input.statusLabel,
    estimatedHours: input.estimatedHours,
    consumedHours: input.consumedHours,
    remainingHours: Math.max(0, input.estimatedHours - input.consumedHours),
    completed: input.status === input.completedStatus,
    active: input.status === input.activeStatus,
    dropped: input.droppedStatus != null && input.status === input.droppedStatus,
    rating: input.rating != null ? Number(input.rating) : null,
    genre: input.genre ?? '',
    imageUrl: input.imageUrl,
    startDate: input.startDate,
    endDate: input.endDate,
  };
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  return isNaN(date.getTime()) ? null : date;
}
