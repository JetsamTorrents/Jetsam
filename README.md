# Jetsam

Jetsam is a self-hosted media catalogue and playback application. The repository contains a Vue 3 client, an Express API, relational database adapters, realtime services, and production operations tooling.

> Only configure media sources and distribute content that you own or are authorized to access. You are responsible for the services, sources, and media configured on your instance.

## Features

### Catalogue and discovery
- Movie, television, and anime catalogue browsing and search
- Item detail pages, season and episode grouping, and episode navigation
- Home catalogue shelves, recommendations, and metadata enrichment
- Artwork caching, trailer metadata, and public catalogue URLs
- Kids Mode with server-side filtering and fail-closed handling for unknown ratings

### Playback
- Multiple source selection with stable source IDs and display names
- Automatic transport selection with HLS and WSS/MSE playback paths
- Source retry, explicit source switching, and failover to another available source
- Stream session heartbeats over WebSocket with HTTP fallback
- Watch progress, resume position, automatic next episode, and intro skipping
- Subtitle search, language selection, custom subtitle styling, and subtitle rendering
- Custom media/torrent sessions for sources the operator is authorized to use
- Browser remote-playback prompt when the browser and device support it, plus a pop-out player window

### Accounts and library
- Account registration, login, password and email changes
- Two-factor authentication, recovery codes, and session revocation
- Watch history, favorites, watchlist, reactions, and recommendations
- Account data export and per-user activity history

### Social and realtime
- Friends, friend requests, and suggestions
- Watch parties, invitations, synchronized playback, and party chat
- Presence, host handoff, and a watch-time leaderboard

### Administration
- User, session, stream, and party management
- IP blocks, maintenance mode, announcements, and site settings
- Database maintenance, backups, artwork cleanup, and subtitle diagnostics
- Stream error inspection and administrative activity history

### Platform
- Vue 3, Vue Router, Pinia, and Vite frontend
- Express API with WebSocket realtime endpoints
- SQLite by default, with MySQL, MariaDB, and PostgreSQL adapters
- Optional Redis cache
- Localized interface dictionaries
- Optional FFmpeg/FFprobe setup; automatic download is opt-in

## Repository layout

Jetsam is a monorepo because the browser client, API process, and production tooling are versioned and tested together. The `frontend/` and `server/` boundaries are intentional: they have separate dependency trees, build steps, runtime environments, and deployment concerns. Shared release history and CI stay at the repository root.

```text
.
├── .github/
│   └── workflows/                 # CI
├── docs/
│   └── FEATURE_PARITY.md          # Feature audit and parity roadmap
├── frontend/
│   ├── public/                    # Static files, security metadata, and SEO assets
│   ├── src/
│   │   ├── bootstrap/             # Startup and browser compatibility
│   │   ├── components/
│   │   │   └── player/            # Reusable player controls
│   │   ├── features/
│   │   │   └── player/
│   │   │       └── composables/   # Player-domain state and behavior
│   │   ├── i18n/
│   │   │   └── locales/           # Translated interface strings
│   │   ├── router/                # Client-side routes
│   │   ├── stores/                # Pinia application state
│   │   ├── utils/                 # Shared browser utilities
│   │   └── views/                 # Route-level pages
│   ├── package.json
│   └── vite.config.mjs
├── ops/
│   ├── systemd/                   # Production deploy service and timer
│   ├── jetsam-auto-deploy.sh
│   └── README-auto-deploy.md
└── server/
    ├── scripts/                   # Checks and optional setup commands
    ├── src/
    │   ├── app.js                 # Express app composition and route wiring
    │   ├── bootstrap.js           # Database-ready process startup
    │   ├── config/                # Runtime configuration
    │   ├── database/              # SQL dialects, adapters, and cache
    │   ├── realtime/              # WebSocket upgrades and event handling
    │   ├── routes/                # HTTP route registrars by domain
    │   ├── services/              # Auth, catalogue, media, social, and admin logic
    │   └── utils/                 # Request and token utilities
    ├── test/                      # Node.js regression tests
    ├── vendor/                    # Small, documented vendored patches
    └── package.json
```

### Why the client and API are separate

The frontend runs in the browser and is built by Vite. The API runs under Node.js and owns authentication, database access, catalogue operations, stream sessions, and realtime connections. Keeping them as separate packages prevents browser-only code from entering the server bundle and server-only dependencies from entering the client build.

The API is split again by responsibility:
- `app.js` composes middleware, services, and route registrars.
- `bootstrap.js` waits for database initialization, performs startup cleanup, starts background sweeps, and attaches realtime services.
- `routes/` owns HTTP contracts.
- `services/` owns reusable domain behavior.
- `database/` owns SQL provider differences and cache configuration.

The player follows the same direction: route-level UI belongs in views, reusable controls belong in components, and player-specific behavior belongs in player composables and services. Large player and catalogue modules are being decomposed without changing their public behavior in one risky rewrite.

## Requirements

- Node.js 22.12 or newer
- npm
- A supported SQL database (SQLite is the default)
- Optional Redis for shared cache storage
- Optional FFmpeg and FFprobe for media processing
- Optional provider credentials listed in `server/.env.example`

## Run locally

Start the API:

```sh
cd server
npm ci
npm start
```

The API listens on `127.0.0.1:8787` by default.

Start the client in another terminal:

```sh
cd frontend
npm ci
npm run dev
```

Vite listens on `127.0.0.1:5173` and proxies `/api` requests to `http://127.0.0.1:8787`. Set `VITE_API_PROXY_TARGET` to use a different API address.

Build the client:

```sh
cd frontend
npm run build
```

Run API checks and tests:

```sh
cd server
npm run check
npm test
```

## Configuration

The API reads environment variables from its process environment. It does not automatically load a `.env` file; `server/.env.example` documents the available settings for a process manager or deployment environment.

### Database

SQLite is the default and stores its database under the configured data directory.

For an external SQL database, set the provider and connection URL:

```dotenv
JETSAM_DATABASE_PROVIDER=mariadb
JETSAM_DATABASE_URL=mariadb://jetsam:change-me@127.0.0.1:3306/jetsam
```

Supported providers are `sqlite`, `mysql`, `mariadb`, and `postgres`. Configure `JETSAM_DATABASE_SSL` and the pool bounds where appropriate. Use a dedicated database user with only the permissions the application requires.

### Cache

The in-memory cache is the default. Redis can be enabled with:

```dotenv
JETSAM_CACHE_PROVIDER=redis
JETSAM_REDIS_URL=rediss://user:password@redis.example:6379
```

### Runtime paths and integrations

The main path settings are `JETSAM_HOME`, `JETSAM_DATA_DIR`, `JETSAM_DB`, `JETSAM_TMP_DIR`, `JETSAM_SESSION_DIR`, `JETSAM_IMG_DIR`, `JETSAM_TRAILER_DIR`, and `JETSAM_STORAGE_PATH`.

Optional integration settings are documented in `server/.env.example`, including OMDb, subtitle providers, and custom YTS host configuration.

### FFmpeg

FFmpeg is optional for catalogue-only use. Run `npm run setup:ffmpeg` from `server/` to install a checksum-verified static GPL build on supported Linux x86-64 and ARM64 hosts. Startup downloads are disabled by default; set `JETSAM_AUTO_DOWNLOAD_FFMPEG=true` to opt in. Existing system binaries and explicit `JETSAM_FFMPEG_PATH` / `JETSAM_FFPROBE_PATH` settings take precedence.

## Self-hosting and deployment

Place the frontend build behind your HTTPS web server and proxy API and WebSocket traffic to the API listener. Keep the API bound to a private interface unless it is intentionally exposed behind a trusted reverse proxy. Configure the public origin and allowed CORS origins for the domains you actually operate.

The production auto-deploy timer and its path allowlist are documented in [ops/README-auto-deploy.md](ops/README-auto-deploy.md). It tracks the public `main` branch; dependency-manifest changes and unrecognized production paths require a reviewed manual rollout. Runtime data, database files, secrets, web-server configuration, and production dependencies are not overwritten by the deploy script.

## Feature parity direction

Jetsam is expanding its player, discovery, account, and integration architecture using the feature categories documented in [the parity roadmap](docs/FEATURE_PARITY.md). The roadmap distinguishes existing behavior from features that still need implementation; a reference application's feature list is not treated as proof that Jetsam already supports those features.

## License

Copyright (C) 2026 THEMPGUY. Jetsam is licensed under the GNU General Public License, version 3 or (at your option) any later version. See [LICENSE](LICENSE).

Third-party dependencies and vendored components remain under their respective licenses.
