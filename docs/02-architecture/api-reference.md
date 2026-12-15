# API reference

ASP.NET Core generates the OpenAPI schema from the backend. The frontend checks in a copy of that schema and the generated TypeScript definitions.

## Browsing the live API

Swagger and the OpenAPI document are available in development. The local HTTPS launch profile uses these URLs.

| Surface | URL |
|---|---|
| Swagger UI (interactive) | <https://localhost:7013/swagger> |
| OpenAPI JSON | <https://localhost:7013/openapi/v1.json> |

## Authentication for `Try it out`

Most endpoints require an authenticated user (cookie auth via ASP.NET Core Identity). To call them from Swagger UI:

1. POST to the login endpoint with your configured administrator (see [Docker setup](https://github.com/dominictosku/LuminaPath/blob/main/README.md#quick-docker-setup)).
2. The cookie sticks to the browser — `Try it out` will then succeed on protected routes.

## Controller surface

REST controllers are grouped by feature under `src/LuminaPath/Api/Controllers/`.

| Group | Controller | Purpose |
|---|---|---|
| Catalog | `GamesController`, `MoviesController`, `SeriesController`, `AnimesController` | Read public media metadata, list DLC / seasons. |
| Library | `MyGamesController`, `MyMoviesController`, `MySeriesController`, `MyAnimesController` | CRUD on user-owned library entries (status, rating, progress). |
| Library queries | `LibraryQueriesController` | User totals, game options and game releases in a date range. |
| Quests | `QuestsController` | Board, skills, per-game quests, subtasks, reorder. |
| Planning | `GamingSessionsController` | Scheduled & logged sessions, forecast input. |
| Social | `FriendsController`, `DirectMessagesController` | Friend graph, DMs. |
| Browse | `BrowseController` | Cross-type search across the catalog. |
| Files | `FilesController` | Cover uploads, served from local FS or Azure Blob. |
| Integrations | `SteamController`, `ChatController` | Steam linking, AI assistant streaming. |

## Checking the schema and TypeScript definitions

After restoring .NET dependencies and running `npm ci` in the mobile project, run these commands from the repository root.

- `node scripts/export-openapi.mjs --check` compares both generated files without overwriting them.
- `node scripts/export-openapi.mjs` updates both files after an intentional API change. Review and commit both together.

Angular services still own HTTP calls. The quest service uses types from `src/app/shared/api/openapi.generated.d.ts` and maps them to feature models.

## When to update this page

- **Don't** when you add a new endpoint — Swagger auto-discovers it.
- **Do** when you add a new controller *group* — add it to the table above so the catalog stays browsable.
- **Do** when authentication semantics change (new role, new auth flow).
