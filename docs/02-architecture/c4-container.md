# C4 Level 2 — Containers

This zoom level shows the **deployable units** that make up LuminaPath. Each box is a separate process / image in [`compose.yml`](https://github.com/dominictosku/LuminaPath/blob/main/compose.yml).

```mermaid
%%{init: {'theme':'dark'}}%%
flowchart TB
    user(["👤 User"])

    subgraph host["🖥️ Self-hosted host (Docker Compose)"]
        nginx["nginx<br/><i>Reverse proxy, TLS</i>"]
        api["api<br/><i>.NET 10 — REST API + Blazor pages</i>"]
        mobile["frontend<br/><i>Angular 21 + Ionic SPA</i>"]
        db[("postgres<br/><i>PostgreSQL 17</i>")]
        redis[("redis<br/><i>Distributed cache</i>")]
        storage["filesystem volume<br/><i>Cover art, uploads</i>"]
    end

    igdb["IGDB"]
    news["Google News / Steam"]

    user -- "HTTPS" --> nginx
    nginx -- "/" --> mobile
    nginx -- "/api/* &nbsp;/admin/*" --> api
    mobile -- "REST + cookies" --> api
    api -- "SQL" --> db
    api -- "GET/SET" --> redis
    api -- "read/write" --> storage
    api -. "metadata search" .-> igdb
    api -. "news fetch + cache" .-> news

    classDef container fill:#0f172a,stroke:#22d3ee,color:#fff
    classDef store fill:#1e293b,stroke:#fbbf24,color:#fff
    classDef person fill:#1e3a8a,stroke:#60a5fa,color:#fff
    classDef ext fill:#1f2937,stroke:#94a3b8,color:#fff
    class user person
    class nginx,api,mobile container
    class db,redis,storage store
    class igdb,news ext
```

## Containers in detail

### `api`

- **Tech**: .NET 10, ASP.NET Core, EF Core, Blazor Server
- **Source**: [`src/LuminaPath/`](../../src/LuminaPath/), [`src/LuminaPath.Core/`](../../src/LuminaPath.Core/), [`src/LuminaPath.Infrastructure/`](../../src/LuminaPath.Infrastructure/)
- **Responsibilities**:
    - REST API consumed by the mobile app (`/api/*`)
    - Blazor user workflows and administration (see [ADR-0003](../04-decisions/0003-blazor-user-workflows.md))
    - Auth (cookie-based)
    - Integration with external catalog / news sources
    - Database migrations run automatically in development. Production startup migrations require explicit configuration.
- **State**: Blazor keeps interactive sessions in memory. PostgreSQL and storage volumes hold durable data.

### `frontend`

- **Tech**: Angular 21, Ionic, Capacitor
- **Source**: [`src/LuminaPath.MobileApp/`](../../src/LuminaPath.MobileApp/)
- **Responsibilities**:
    - The user-facing UI for everyday tracking (library, quests, planning, skill tree)
    - Talks to the API exclusively over REST
    - Capacitor wraps the same build for Android/iOS
- **Theming**: per-media-mode tokens (games = blue, anime = pink, movies = green, series = yellow). See [global.scss](https://github.com/dominictosku/LuminaPath/blob/main/src/LuminaPath.MobileApp/src/global.scss).

### `postgres`

- **Tech**: PostgreSQL 17
- **Schema**: managed by EF Core migrations in [`src/LuminaPath.Infrastructure/Migrations/`](../../src/LuminaPath.Infrastructure/)
- **Migration operations**: see the [database migrations runbook](../05-runbooks/migrations.md).
- **Backup**: managed through the Blazor Settings background jobs tab.

### `redis`

- **Tech**: Redis
- **Use**: distributed cache for external API responses.

### `nginx`

- **Tech**: nginx
- **Config**: [`nginx/`](../../nginx/)
- **Role**: TLS termination, routing the mobile app and API behind one origin so cookies/CORS are simple.

## Deployment shapes

| Compose file | What it stands up | When to use |
|---|---|---|
| `compose.yml` | API + frontend + DB + Redis | Published-image deployment |
| `compose.dev.yml` | Local builds and loopback debugging ports | Development override |
| `compose.secrets.yml` | Password file mounts | Optional secrets override |
| `compose.vllm.yml` | GPU model server + API configuration | Optional `amd` or `nvidia` profile |

The main file also provides `tools` (pgAdmin) and `proxy` (TLS nginx) profiles.
The frontend contains its own nginx for same-origin API and admin routing;
the additional TLS proxy is optional.

## Container-level decisions

- [ADR-0003](../04-decisions/0003-blazor-user-workflows.md) explains which Blazor and Angular workflows we maintain.
- [Adding a media type](../backend-media-types.md) explains the catalog and personal tracking models.
