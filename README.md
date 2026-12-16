# Jetsam

Jetsam is a self-hosted media catalogue and playback application with a Vue frontend, an Express API, and SQLite persistence.

## Features

- Catalogue browsing, search, and metadata lookups
- User accounts, sessions, and two-factor authentication
- Favorites, watchlists, history, and reactions
- Friends, suggestions, watch parties, and chat
- Subtitle lookup integrations
- Artwork caching and optional trailer support
- Administrative account, database, and system tools

Only index, access, or distribute media that you own or are authorized to use. Follow applicable law and the terms of the services you configure.

## Repository layout

```text
.
├── .github/
│   ├── ISSUE_TEMPLATE/
│   └── workflows/
├── frontend/
│   ├── public/
│   └── src/
│       ├── components/
│       ├── router/
│       ├── stores/
│       ├── utils/
│       └── views/
└── server/
    ├── src/
    │   ├── config/       # Runtime and integration configuration
    │   ├── database/    # SQLite schema and migrations
    │   ├── routes/      # Auth, library, social, admin, and system routes
    │   ├── utils/       # Request parsing and shared utilities
    │   └── services/    # Catalogue, playback, and subtitle services
    ├── test/            # Node.js built-in tests\n    └── vendor/          # Small, documented dependency security patches
```

## Requirements

- Node.js 22.12 or newer
- npm
- Optional: ffmpeg and ffprobe for media processing, yt-dlp for trailer retrieval, and the sqlite3 CLI for the admin backup endpoint

## Development

Start the API:

```sh
cd server
npm ci
npm start
```

The API listens on 127.0.0.1:8787 by default. Runtime files are stored under the repository's data/, imgcache/, and tmp/ directories unless overridden.

Start the frontend in another terminal:

```sh
cd frontend
npm ci
npm run dev
```

Vite listens on 127.0.0.1:5173 and proxies /api requests to the backend. Set VITE_API_PROXY_TARGET to change the API target.

Create a production frontend build:

```sh
cd frontend
npm ci
npm run build
```

Run backend checks:

```sh
cd server
npm ci
npm run check
npm test
```

## Configuration

The server reads environment variables directly. It does not load .env files; server/.env.example is a reference for process managers and deployment environments.

Runtime paths are resolved from JETSAM_HOME (default: the repository root), not from the current working directory. The main path settings are JETSAM_DATA_DIR, JETSAM_DB, JETSAM_TMP_DIR, JETSAM_SESSION_DIR, JETSAM_IMG_DIR, JETSAM_TRAILER_DIR, and JETSAM_STORAGE_PATH.

Set JETSAM_YTDLP_PATH, JETSAM_FFMPEG_PATH, and JETSAM_FFPROBE_PATH to executable paths or command names available on PATH. Provider credentials are optional and are listed in the server environment example.

## Contributing

See CONTRIBUTING.md for development and pull request guidance. Report security issues using the process in SECURITY.md.

## License

Copyright (C) 2026 THEMPGUY. Jetsam is licensed under the GNU General Public License, version 3 or (at your option) any later version. See [LICENSE](LICENSE) for the complete terms.

Third-party dependencies remain under their respective licenses; see package metadata and lockfiles.
