# Library

The library is where a user keeps track of every game, movie, series and anime they own, plan to consume, or have finished. Each library entry holds **status** (Planned / Playing / Completed / etc.), **rating**, **progress** (episode, playtime, dates) and free-form **personal notes**.

## Everyday navigation

- **Library** (`/library`) opens your saved titles. Resetting filters keeps you in your personal collection.
- **Discover** (`/discover`) searches the full catalog, with tabs for games, movies, series and anime. **Add media** in Library opens Discover.
- **Releases** (`/discover/releases`) is a separate Discover view for game months and anime seasons. Existing `/browse` links redirect here.
- Open a poster for full details, or use its add/edit action for tracking. New entries offer **Add to backlog**, with optional tracking fields under **Edit tracking details**. Existing entries open those fields immediately.
- Active search, status, platform, release and smart filters appear as removable chips, including when advanced filters are collapsed.
- Home puts active titles first, with **Start session**, **Log time**, and **Update progress** actions. Starting a game session uses the existing local timer; open the running session to stop and save it. Game hours are described as estimates, while available episode counts are shown directly.

## Game DLCs

### Blazor

Use **My library → DLCs** for the DLCs you track and **Discover → DLCs** for the full catalog. Search either tab by DLC or base game title. **All media** and **Games** count base titles separately from DLCs. Game cards show how many DLCs you track in My library and how many are available in Discover.

Open a base game to see **Downloadable content**. Choose **+ Add** to track a DLC or select its title to open its details. The **DLC for** link opens the parent. You can track a DLC without adding the parent. Catalog editors can use **Create DLC** on the base game, or **Edit catalog → Parent Game (DLC)** on an existing entry to change or clear the link.

### Angular

Open a game’s **Overview** to see its downloadable content. Each card shows your own library status, and opens the DLC’s details. Use the **DLC of** link to return to the base game.

Administrators and editors can use **Add DLC** on a base game. Choose **Create new DLC** to create a title with the parent already selected, or **Link existing game** to search for a standalone title. The game create and edit forms also have a **Parent game (DLC)** field. A game with its own DLCs cannot become a DLC.

**Unlink** returns a DLC to the main catalog and keeps everyone’s tracking data. Deleting a base game from the shared catalog also deletes its linked DLCs and their library entries. Unlink any that should be kept before deleting the base game.

## Where it lives

| Concern | Path |
|---|---|
| Domain entities | [`src/LuminaPath.Core/Models/MyGame.cs`](../../src/LuminaPath.Core/Models/), `MyAnime.cs`, `MyMovie.cs`, `MySeries.cs` |
| Service layer (per type) | [`src/LuminaPath.Infrastructure/Services/Media/`](../../src/LuminaPath.Infrastructure/Services/Media/) |
| REST controllers | [`MyGamesController`](https://github.com/dominictosku/LuminaPath/blob/main/src/LuminaPath/Api/Controllers/Media/UserLibrary/MyGamesController.cs), `MyAnimesController`, `MyMoviesController`, `MySeriesController` (all extend `UserMediaController`) |
| Mobile library list | [`features/library/`](../../src/LuminaPath.MobileApp/src/app/features/library/) |
| Mobile detail pages | [`features/games/pages/my-game-details.page.ts`](../../src/LuminaPath.MobileApp/src/app/features/games/pages/), `features/movies/` and the shared `features/library/components/episodic-details-modal/` for anime and series |
| Shared media facade | [`media/services/media-library.facade.ts`](https://github.com/dominictosku/LuminaPath/blob/main/src/LuminaPath.MobileApp/src/app/media/services/media-library.facade.ts) |

The Angular Library page opens media details and owns the URL for each modal.
Shared models, status rules, API services, and state live under `src/app/media`.
The game and movie detail pages consume those services. The anime and series
adapters in `media/adapters` share an episodic detail view. Journey and Statistics
use the same mapping in `media/domain/backlog.mappers.ts`.

The catalog uses a shared `Media` table with a discriminator. Each user tracks titles through separate library entries. See [adding a media type](../backend-media-types.md).

## Routes

| Action | Method + path |
|---|---|
| Count my top-level titles by activity | `GET /api/library/summary` |
| List my game choices | `GET /api/library/game-options?search=...` |
| Get game releases in a window of up to 150 days | `GET /api/library/releases?from=...&to=...` |
| List a game’s DLCs with my library status | `GET /api/games/{id}/dlcs` |
| Link or unlink a game (catalog editors) | `PUT /api/games/{id}/parent` with `expectedParentId` and `parentGameId` (null to unlink) |
| List my games | `GET /api/mygames` |
| Get one | `GET /api/mygames/{id}` |
| Add to library | `POST /api/mygames` |
| Update (status, rating, dates, episode, notes) | `PUT /api/mygames/{id}` |
| Remove from library | `DELETE /api/mygames/{id}` |

Same shape for `myanimes`, `mymovies`, `myseries`. Full schema in [Swagger](../02-architecture/api-reference.md).

## Happy path — adding a game to the library

```mermaid
sequenceDiagram
    actor User
    participant Page as Library page<br/>(Angular)
    participant Facade as MediaLibraryFacade
    participant Svc as MyGameService
    participant API as MyGamesController
    participant DB as PostgreSQL

    User->>Page: Picks a game, opens "Add to library" dialog
    Page->>Page: toLibraryEntryDetails(form) — normalize fields
    Page->>Facade: addToLibrary(gameId, details)
    Facade->>Svc: addToLibrary(gameId, details)
    Svc->>API: POST /api/mygames {gameId, status, ...}
    API->>DB: INSERT INTO my_games
    DB-->>API: New row (with id)
    API-->>Svc: 201 Created + MyGameDto
    Svc-->>Facade: UserMediaEntry
    Facade-->>Page: UserMediaEntry
    Page->>Page: applyFilters() — update visible list
    Page-->>User: Game shows badge & status, "Library" haptic fires
```

## Happy path — advancing one episode (anime / series)

```mermaid
sequenceDiagram
    actor User
    participant Page as Episodic details
    participant Svc as MyAnimeService
    participant API as MyAnimesController
    participant DB as PostgreSQL

    User->>Page: Taps "Watch ep. N/M"
    Page->>Page: Compute next episode + status<br/>(bump status to Watching;<br/>set Completed + endDate if last)
    Page->>Svc: updateLibraryEntry(myAnimeId, animeId, patch)
    Svc->>API: PUT /api/myanimes/{id}
    API->>DB: UPDATE my_animes SET current_episode, status, end_date
    DB-->>API: Updated row
    API-->>Svc: 200 OK + MyAnimeDto
    Svc-->>Page: MyAnimeDto
    Page->>Page: loadAnime(animeId) — refetch full state
    Page-->>User: Progress bar moves, primary action label updates
```

## Happy path — removing from library

```mermaid
sequenceDiagram
    actor User
    participant Page as detail page
    participant Sheet as ActionSheetController
    participant Alert as AlertController
    participant Svc as MyXService
    participant API as MyXController
    participant DB as PostgreSQL

    User->>Page: Taps overflow (⋮) in toolbar
    Page->>Sheet: openMoreMenu()
    Sheet-->>User: Action sheet with "Remove from library"
    User->>Sheet: Taps "Remove from library"
    Sheet->>Alert: confirmRemoveFromLibrary()
    Alert-->>User: "Remove from library?" with Keep / Remove
    User->>Alert: Taps Remove
    Alert->>Svc: delete(myId)
    Svc->>API: DELETE /api/mygames/{id} (or anime/movie/series)
    API->>DB: Delete user tracking entry
    DB-->>API: Entry removed
    API-->>Svc: 200 OK
    Svc-->>Page: void
    Page->>Page: loadX() — page falls back to "Not in library"
```

## Edge cases & known limitations

| Case | Behaviour |
|---|---|
| Add to library while offline | Offline mode is read-only. The library page displays an error if saving fails. |
| Episode count unknown (`totalEpisodes = 0`) | "Watch episode N" still works; status never auto-bumps to Completed (no end marker). |
| Already at last episode | Primary action becomes **Mark completed**; tapping again with status=3 turns into **Replay** (reset to ep 0, status=Watching). |
| Personal notes (markdown) | Rendered client-side; server stores plain text. No image embeds, no scripts. |
| Library entry for a DLC | The DLC has its own `MyGame` row; the parent game's library status is independent. |
| Remove a game | Linked quests and gaming sessions remain. Their `MyGameId` is cleared. |

## Theming

Library pages use the global `--app-chrome-*` and `--app-theme-accent-*` tokens defined in [`global.scss`](https://github.com/dominictosku/LuminaPath/blob/main/src/LuminaPath.MobileApp/src/global.scss). When the active `body.theme-*` class changes (driven by `MediaModeService`), the same component re-skins automatically — games are blue, anime pink, movies green, series yellow.

## Related decisions

- [ADR-0003](../04-decisions/0003-blazor-user-workflows.md) covers library management in Angular and Blazor.
