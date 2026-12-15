import { Game } from '../models/games.model';
import type { GameWithFlexibleLibrary } from '../models/my-game.model';
import { parseDateOrNull, toDateInputValue } from 'src/app/shared/utils/date-helpers';
import {
  CreateMediaForm,
  emptyCreateForm,
} from 'src/app/features/library/components/library-create-dialog/library-create-dialog.model';

/** Send only catalog fields so EF never upserts personal tracking or child DLCs. */
export function buildCatalogPut(game: GameWithFlexibleLibrary, name: string, form: CreateMediaForm): Game {
  return Object.assign(new Game(), {
    id: game.id,
    name,
    description: form.description,
    releaseDate: parseDateOrNull(form.releaseDate) ?? game.releaseDate,
    genre: form.genre,
    platforms: form.platforms,
    playtime: form.playtime ?? 0,
    parentGameId: game.parentGameId ?? null,
    parentGameName: game.parentGameName ?? null,
    image: form.cover ?? game.image,
    myGames: null,
    dlcs: null,
  });
}

/** Maps the loaded Game into the create-dialog form draft for editing. */
export function gameToCreateForm(game: GameWithFlexibleLibrary): CreateMediaForm {
  const blank = emptyCreateForm();
  return {
    ...blank,
    name: game.name ?? '',
    description: game.description ?? '',
    releaseDate: toDateInputValue(game.releaseDate),
    genre: game.genre ?? '',
    platforms: Number(game.platforms ?? 0),
    playtime: game.playtime ?? null,
    // Always render the edit form with the toggle off; it's hidden anyway
    // in edit mode but keep the data shape consistent.
    createLibraryEntry: false,
    cover: game.image ?? null,
    coverPreviewUrl: null,
  };
}
