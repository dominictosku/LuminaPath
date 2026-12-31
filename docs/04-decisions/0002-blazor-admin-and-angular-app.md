# ADR-0002 — Two front-ends: Blazor admin + Angular user app

- **Status**: Accepted
- **Date**: 2026-05-16
- **Deciders**: Dominic

## Context

LuminaPath ships two distinct user interfaces:

- An **Angular 21 + Ionic** app for everyday end-user use (library, quest board, planning, skill tree). Designed to run as a web SPA and as a Capacitor-wrapped native mobile app.
- A **Blazor Server** UI inside the API project for administration, account management and the existing server-rendered user pages.

This is unusual — most projects pick one. The question came up: should we collapse to one front-end and reduce the surface?

## Decision

We will keep both.

Angular is the primary client for everyday use. Blazor serves the administration
and account pages. The standalone ASP.NET Core host also runs Blazor versions of
Library, Catalog, Quests and other user pages.

### Route ownership

| Host | Paths | Handler |
|---|---|---|
| Shared Docker web origin | `/Admin`, `/Admin/**`, `/Account`, `/Account/**` | nginx forwards these to ASP.NET Core. The bare paths redirect to `/Admin/Overview` and `/Account/Login`. |
| Shared Docker web origin | `/settings`, `/library`, `/discover` and other app routes | Angular, including offline navigation |
| Standalone ASP.NET Core | `/Admin/Settings` and the existing `/settings` alias | Blazor administrator settings |
| Standalone ASP.NET Core | `/library`, `/catalog` and legacy `/Media/*` links | Blazor user pages |

Use `/Admin/Settings` for links to server settings on either host. When adding a
server route on the shared host, keep the nginx proxy rules and Angular's
`ngsw-config.json` navigation exclusions in sync. Test with a production web
build after the service worker has taken control. Development and native
builds disable the worker.

## Consequences

- **Positive**
    - User app stays mobile-first and ships native via Capacitor without dragging admin baggage along.
    - Admin features can be written in C# with direct access to services, no API design tax for one-off screens.
    - Each side can iterate on visuals independently — the user app can change its theme system without touching admin.
- **Negative**
    - Two component libraries to learn; theme tokens have to be defined in two places if we want visual parity.
    - Risk of admin features quietly drifting into "I'll just do it in Blazor because it's easier" when they should be in the user app.

## Alternatives considered

| Option | Why we didn't pick it |
|---|---|
| Angular only | Every admin tool would need a REST endpoint; high friction for one-off ops. |
| Blazor only | Mobile story is weaker; native wrapping via .NET MAUI / Hybrid is heavier than Capacitor for the use case. |
| Razor Pages for admin | No real win over Blazor and loses interactivity. |

## Links

- [`src/LuminaPath/`](../../src/LuminaPath/) — the Blazor + API project.
- [`src/LuminaPath.MobileApp/`](../../src/LuminaPath.MobileApp/) — the Angular app.
