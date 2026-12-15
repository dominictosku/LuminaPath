# ADR-0003 — Keep user workflows in Blazor

- **Status** Accepted
- **Date** 2026-12-15

## Context

[ADR-0002](0002-blazor-admin-and-angular-app.md) separated the mobile experience from server administration. Blazor also provides a dashboard, catalog, library, quests, statistics and imports that users want to keep.

## Decision

Keep those Blazor workflows alongside the Angular and Ionic app. Use Angular for mobile-first features and Blazor for administration and server-rendered user workflows. Both can call the same application services through their respective entry points.

This supersedes the operator-only restriction in ADR-0002. The choice to maintain two interfaces still stands.

## Consequences

Both interfaces need regression coverage. Keep calculations and persistence rules in shared backend code where possible. Each interface owns its navigation, dialogs and display state.
