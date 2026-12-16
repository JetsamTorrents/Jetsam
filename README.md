# Jetsam

Jetsam is a self-hosted media catalogue and playback application. This repository contains a Vue 3 frontend and a Node.js/Express backend, with SQLite persistence and optional torrent-backed playback components.

## Project layout

- `frontend/` - Vue 3 application built with Vite.
- `server/` - Express API, SQLite data layer, catalogue integrations, subtitle lookups, and playback modules.

Runtime databases, caches, generated build output, local environment files, dependency folders, and backups are intentionally excluded from version control.

## Requirements

- Node.js 22 or newer.
- npm.

## Frontend

```sh
cd frontend
npm ci
npm run dev
```

Vite listens on port `5173`. The frontend uses same-origin `/api` requests. For local development, configure a reverse proxy for `/api` to the backend address (default `http://127.0.0.1:8787`).

Create a production build with:

```sh
npm run build
```

## Backend

```sh
cd server
npm ci
HOST=127.0.0.1 PORT=8787 \
JETSAM_DB=./data/jetsam.db \
JETSAM_IMG_DIR=./data/images \
JETSAM_TRAILER_DIR=./data/trailers \
npm start
```

The API defaults to `127.0.0.1:8787`. The database and asset directories are runtime data and should be stored outside source control.

## Configuration

The backend reads configuration from environment variables. `server/.env.example` lists the supported variables; copy it as a reference when configuring your process manager. The application does not load `.env` files itself, so provide the variables through your shell, service manager, or deployment environment.

Optional integrations:

- `OMDB_API_KEY` - OMDb metadata lookup.
- `OPENSUBTITLES_API_KEY`, `OPENSUBTITLES_USERNAME`, `OPENSUBTITLES_PASSWORD`, `OPENSUBTITLES_USER_AGENT` - OpenSubtitles integration.
- `SUBDL_API_KEY` - SubDL subtitle lookup.
- `YTS_BASE_HOST` - catalogue provider host override.

## Content and legal use

Only index, access, or distribute media that you own or are authorized to use. Follow applicable copyright law, provider terms, and tracker rules. Operators are responsible for the content sources and services they configure.

## License

No license is currently specified. All rights remain with their respective owners.
