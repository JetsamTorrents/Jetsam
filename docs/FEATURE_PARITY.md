# Feature parity roadmap

This document tracks the feature areas reviewed in the archived [p-stream client](https://github.com/p-stream/p-stream) and its [documentation](https://github.com/p-stream/docs). The upstream project states that it is no longer maintained following legal pressure. Jetsam uses the repository as an architectural and feature reference only; this roadmap does not copy its implementation, branding, provider code, or deployment arrangements.

Feature parity is not a promise to implement every integration. Each item must fit Jetsam's architecture, have a lawful and maintainable data source, and preserve the rule that operators only configure media they are authorized to access.

## Existing Jetsam capabilities

| Area | Current behavior |
| --- | --- |
| Catalogue | Movie, TV, and anime browsing/search, item details, episode grouping, home shelves, recommendations, artwork cache |
| Playback | Multiple source selection, HLS and WSS/MSE transports, retry/failover, stream keepalive, resume progress, auto-next, intro skip |
| Subtitles | Provider search, language filtering, custom text styling, custom cue rendering |
| Accounts | Registration, login, 2FA, recovery codes, session management, password/email changes, account export |
| Library | History, favorites, watchlist, reactions, activity, leaderboard |
| Social | Friends, suggestions, watch parties, invites, chat, synchronized playback, host handoff |
| Safety | Server-enforced Kids Mode and filtered catalogue responses |
| Administration | User/session/stream/party controls, IP blocks, site settings, maintenance, backups, cache cleanup, diagnostics |
| Platform | Locales, WebSocket realtime, SQLite/MySQL/MariaDB/PostgreSQL adapters, optional Redis cache |

## Feature areas to build out

| Feature area | Reference capabilities | Jetsam status |
| --- | --- | --- |
| Discovery | Curated collections, richer category shelves, personalized discovery, similar-title views, random discovery | Partial: search, catalogue shelves, and recommendations exist; richer discovery views remain |
| Account portability | Cross-device preferences, encrypted backup/restore, import and migration flows, device-aware sessions | Partial: account export and session management exist; import, migration, and synced preferences remain |
| External watch services | Trakt account connection, history/bookmark synchronization, scrobbling | Not implemented |
| Metadata integrations | Dedicated metadata adapters and richer people, ratings, and availability data | Partial: catalogue metadata enrichment exists; provider coverage and normalized contracts need expansion |
| Player settings | Audio track selection, quality controls, subtitle translation, transcripts, skip-segment editing | Partial: subtitle search/style and transport selection exist; remaining controls need implementation |
| Playback devices | Dedicated Chromecast/AirPlay display adapters and resilient remote playback sessions | Partial: browser Remote Playback API prompt exists; dedicated device adapters remain |
| Player experience | Media Session integration, robust native PiP, configurable keyboard shortcuts, download/offline support | Partial: keyboard and pop-out behavior exist; remaining capabilities need implementation |
| Source integrations | A documented adapter contract and optional browser integration for operator-authorized sources | Not implemented as a general extension system |
| App delivery | Installable PWA, onboarding, TV-first navigation, device-specific setup | Not implemented |
| Localization | Expanded locale coverage and translation workflow | Partial: locale dictionaries exist; completeness and translation QA remain |

## Architecture direction

The p-stream player documentation separates UI atoms, base layout, display adapters, player-only hooks, internal components, and player state. Jetsam is adopting the same *separation of responsibilities* in Vue:

- `components/player/`: reusable visual controls.
- `features/player/composables/`: player-specific state and behavior.
- `features/player/services/`: transport and device integrations when they become independently reusable.
- `features/player/utils/`: pure player helpers.
- `views/Watch.vue`: route-level composition, item loading, and coordination between player features.

The API follows domain boundaries:

- `app.js`: Express application composition.
- `bootstrap.js`: process startup and background lifecycle.
- `routes/`: HTTP contracts by domain.
- `services/`: business logic and external integrations.
- `database/`: SQL dialect and cache boundaries.
- `realtime/`: WebSocket lifecycle and event transport.

## Implementation rules

1. Preserve existing routes, payloads, authentication rules, Kids Mode enforcement, and playback semantics unless a separately reviewed feature explicitly changes them.
2. Keep source selection deterministic. An explicitly selected unavailable source must fail clearly rather than silently selecting another.
3. Keep browser display adapters independent from Vue state; communicate through explicit events and interfaces.
4. Do not add provider integrations without an authorization model, source attribution, rate limits, and a clear failure policy.
5. Do not mark a feature complete based on a placeholder, static UI, or a unit test that only mirrors its implementation.
6. Split large views and services by behavior, with regression tests at their existing API and lifecycle boundaries.
