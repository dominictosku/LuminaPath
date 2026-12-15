# Architecture

Start with the [arc42 overview](arc42.md) for the main design decisions, a typical library request and the deployment risks.

LuminaPath is documented using the [C4 model](https://c4model.com/) — four nested levels of zoom:

| Level | Question it answers | Page |
|---|---|---|
| **1. System Context** | Who uses LuminaPath and what does it talk to? | [Context diagram](c4-context.md) |
| **2. Containers** | What deployable units make up the system? | [Container diagram](c4-container.md) |
| **3. Components** | What's inside each container? | Per-feature pages under [Features](../03-features/index.md) |
| **4. Code** | How are individual classes/files structured? | The code itself + IDE; we don't draw this level. |

Generated references that complement the above:

- [**API reference**](api-reference.md) — Swagger / OpenAPI at `/swagger`, the source of truth for endpoint shapes.
- [**Mobile component reference**](mobile-component-reference.md) — Compodoc-generated docs for the Angular app.

The why's behind each split live in the [Architecture Decision Records](../04-decisions/index.md).

## Tech inventory

| Layer | Technology |
|---|---|
| Backend API | .NET 10, ASP.NET Core, EF Core |
| User and admin pages | Blazor Server |
| Mobile / web app | Angular 21 + Ionic |
| Database | PostgreSQL 17 |
| Distributed cache | Redis |
| Storage | Local filesystem, Azure Blob, private Google Drive or S3 (pluggable) |
| Reverse proxy | nginx |
| Container runtime | Docker Compose |
| External catalog sources | IGDB (games), Google News / Steam (game news) |

## Repository layout

```
LuminaPath/
├── src/
│   ├── LuminaPath/                # ASP.NET Core API + Blazor pages
│   ├── LuminaPath.Core/           # Domain models, DTOs, mappings
│   ├── LuminaPath.Infrastructure/ # EF Core, repositories, integrations
│   ├── LuminaPath.MobileApp/      # Angular + Ionic frontend
│   └── LuminaPath.Tests/          # Backend unit + integration tests
├── compose.yml                   # Published API + frontend + DB + Redis
├── compose.dev.yml               # Local builds and debugging ports
├── compose.secrets.yml           # Optional password files
├── compose.vllm.yml              # Optional GPU AI services
└── docs/                          # You are here.
```
