import { type IBasicInfo } from "src/app/core/entities/basic-info";
import { MediaFile } from "src/app/shared/models/media-file.model";

export class Game implements IBasicInfo {
  id: number;
  name: string;
  description: string;
  releaseDate: Date;
  genre: string;
  platforms: number;
  playtime: number;
  parentGameId: number | null;
  parentGameName: string | null;
  dlcs: GameSummary[] | null;
  myGames: MyGame | null;
  image: MediaFile | null;

  constructor(
    name?: string | null,
    description?: string | null,
    releaseDate?: Date | null,
    genre?: string | null,
    platforms?: number | null,
    playtime?: number | null,
    myGame?: MyGame | null) {
    this.id = 0;
    this.name = name ?? "";
    this.description = description ?? "";
    this.releaseDate = releaseDate ?? new Date;
    this.genre = genre ?? "";
    this.platforms = platforms ?? 0;
    this.playtime = playtime ?? 0;
    this.parentGameId = null;
    this.parentGameName = null;
    this.dlcs = null;
    this.myGames = myGame ?? null;
    this.image = null;
  }
}

export interface GameSummary {
  id: number;
  name: string;
  description?: string | null;
  releaseDate?: Date | string | null;
  platforms?: number;
  playtime?: number | null;
  image?: MediaFile | null;
  parentGameId?: number | null;
  libraryStatus?: number | null;
}

export class MyGame implements IBasicInfo {
  id: number;
  priority?: number | null;
  rating: number | null;
  startDate: Date | null;
  endDate: Date | null;
  status: number;
  timeSpend: number | null;
  gameId: number;
  personalNotes: string | null;
  game: Game | null;
  myGameInfo: MyGameInfo | null;

  constructor(gameId: number) {
    this.id = 0;
    this.rating = null;
    this.startDate = null;
    this.endDate = null;
    this.status = 1;
    this.timeSpend = 0;
    this.game = null;
    this.gameId = gameId;
    this.personalNotes = null;
    this.myGameInfo = null;
  }
}

export class MyGameInfo {
  id: number;
  myGameId: number;
  trackedHours: number;
  firstPlayed: Date | null;
  lastPlayed: Date | null;

  constructor() {
    this.id = 0;
    this.myGameId = 0;
    this.trackedHours = 0;
    this.firstPlayed = null;
    this.lastPlayed = null;
  }
}

export interface GameNewsItem {
  title: string;
  summary: string;
  url: string;
  source: string;
  provider: 'Steam' | 'GoogleNews' | string;
  publishedAt: string | null;
}

export const Platforms = [
  { label: "PlayStation 4", value: 1 },
  { label: "PlayStation 5", value: 2 },
  { label: "Switch", value: 4 },
  { label: "PC", value: 8 },
  { label: "XBOX", value: 16 },
];

export function platformLabelFromValue(value: number | null | undefined): string {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue) || numericValue <= 0) {
    return 'Unknown';
  }

  const exact = Platforms.find((platform) => platform.value === numericValue);
  if (exact) {
    return exact.label;
  }

  const labels = Platforms
    .filter((platform) => (numericValue & platform.value) === platform.value)
    .map((platform) => platform.label);

  return labels.length ? labels.join(', ') : 'Unknown';
}
