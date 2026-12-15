# arc42 overview

## 1. Introduction and goals

LuminaPath lets people track games, movies, series and anime in a self-hosted library. Users need to keep their progress separate, and operators need to run and recover the system on a single home server.

## 2. Architecture constraints

The default installation uses Docker Compose and PostgreSQL. The same Angular and Ionic app must work in a browser and on mobile through Capacitor.

## 3. Context and scope

Users manage their libraries and plans. Operators manage the installation through the admin UI. External services such as IGDB supply catalog metadata. LuminaPath stores personal progress locally.

See the [C4 context diagram](c4-context.md) and [integrations](../03-features/integrations.md).

## 4. Solution strategy

Keep the catalog shared and give each user a separate entry for each title. Two people can rate the same game and log different playtimes without duplicating its catalog data.

## 5. Building block view

| Project | Responsibility |
|---|---|
| `LuminaPath.MobileApp` | Angular and Ionic user interface |
| `LuminaPath` | ASP.NET Core API and Blazor user and admin pages |
| `LuminaPath.Core` | Domain models, data transfer objects and mappings |
| `LuminaPath.Infrastructure` | Application services, EF Core persistence, storage and integrations |

## 6. Runtime view

When a user adds a game to their [library](../03-features/library.md), the app sends the game ID and tracking details to `POST /api/mygames`. The API identifies the signed-in user. The service saves a `MyGame` entry in PostgreSQL, and the API returns the new entry with `201 Created`.

## 7. Deployment view

Docker Compose starts the frontend, API, PostgreSQL and Redis cache. The frontend’s nginx serves the web app and forwards API requests. A separate TLS proxy is optional. See the [C4 container view](c4-container.md).

## 8. Cross-cutting concepts

Library reads and writes use the signed-in user’s ID to check ownership. Shared controllers and services apply this rule across [media types](../backend-media-types.md).

## 9. Architecture decisions

Angular supports mobile tracking. Blazor provides administration and user workflows such as library management, quests and statistics. [ADR-0003](../04-decisions/0003-blazor-user-workflows.md) explains how the two interfaces share responsibilities.

## 10. Quality requirements

- **Privacy** — If one user requests another user’s entry through `GET /api/mygames/{id}`, the API should return `404`.
- **Resilience** — If IGDB is unavailable, users should still be able to update progress on saved games.

## 11. Risks and technical debt

A database backup alone omits local uploads and data protection keys. Back up the `luminapath-data` volume alongside PostgreSQL. See the [storage runbook](../05-runbooks/storage-providers.md).

## 12. Glossary

`Media` describes a catalog title. `MyMedia` holds one user’s tracking data for that title. The [project glossary](../01-overview/index.md#glossary) covers quests, skills and forecasts.
