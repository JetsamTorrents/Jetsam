# Feature status

Jetsam uses [p-stream](https://github.com/p-stream/p-stream) as a reference for product and player ideas, not as a requirement to copy every feature.

## In place

- **Catalogue:** movie, series and anime browsing, search, details and recommendations.
- **Playback:** source selection, HLS/WSS transports, retry, resume, auto-next and intro skip.
- **Subtitles:** search, language selection and display customization.
- **Accounts:** registration, sessions, two-factor authentication and recovery codes.
- **Library:** history, favorites, watchlist and activity.
- **Social:** friends and synchronized watch parties.
- **Safety:** server-enforced Kids Mode.
- **Admin:** user, session, stream and party controls; site settings and diagnostics.
- **Platform:** localization, WebSocket events, SQL database adapters and optional Redis.

## Not implemented or incomplete

| Area | Remaining work |
| --- | --- |
| Discovery | More curated shelves, similar-title views and personalized discovery. |
| Account sync | Import, migration and synced preferences across devices. |
| Trakt | Account linking, history sync and scrobbling. |
| Metadata | Broader provider coverage and normalized metadata adapters. |
| Player | Audio-track selection, translation, transcripts and configurable shortcuts. |
| Casting | Dedicated Chromecast and AirPlay support beyond browser remote playback. |
| Offline | PWA installation and offline playback. |
| TV apps | TV-focused navigation and device-specific clients. |
| Localization | Complete translations and ongoing language QA. |

This is a working status list, not a promise of full feature parity. A feature is complete only when its implementation and behavior are tested.
