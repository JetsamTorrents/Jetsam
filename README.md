# Jetsam

[![Open Jetsam](https://img.shields.io/badge/Open_Jetsam-jetsam.of.to-8b5cf6?style=for-the-badge)](https://jetsam.of.to)
[![Deploy workflow](https://img.shields.io/badge/Deploy_workflow-GitHub_Actions-2088FF?logo=githubactions&logoColor=white&style=for-the-badge)](https://github.com/JetsamTorrents/Jetsam/actions/workflows/deploy.yml)

Jetsam is a media catalogue and player. The official instance is [jetsam.of.to](https://jetsam.of.to).

## Features

- Catalogue browsing, search, and metadata lookups
- Accounts, sessions, and two-factor authentication
- Favorites, watchlists, history, and reactions
- Friends, suggestions, watch parties, and chat
- Subtitle lookup integrations and optional trailer support
- Administrative account, database, and system tools

Only index, access, or distribute media that you own or are authorized to use. Follow applicable law and the terms of the services you configure.

## Self-hosting

Start with the [self-hosting and deployment guide](ops/README-auto-deploy.md). The GitHub Actions workflow is an optional deployment mechanism for an already-installed instance; it does not provision a server.

## Development

Requirements: Node.js 22.14 or newer and npm.

Backend:

```bash
git clone https://github.com/JetsamTorrents/Jetsam.git
cd Jetsam/server
npm ci
npm start
```

Frontend, from a second terminal in the repository:

```bash
cd Jetsam/frontend
npm ci
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). The Vite dev server proxies `/api` to `http://127.0.0.1:8787` by default.

## Configuration and database support

Jetsam reads configuration from the process environment; it does not load `.env` files itself. See [server/.env.example](server/.env.example) and [frontend/.env.example](frontend/.env.example).

SQLite is the default database. MySQL, MariaDB and PostgreSQL are supported. MongoDB is not implemented. Redis and automatic FFmpeg setup are optional.

FFmpeg is optional for catalogue-only use. Run `npm run setup:ffmpeg` from `server/` for the checksum-verified installer, or opt in to startup downloads with `JETSAM_AUTO_DOWNLOAD_FFMPEG=true`. Existing system binaries and explicit `JETSAM_FFMPEG_PATH` / `JETSAM_FFPROBE_PATH` settings take precedence.

## Project links

- [Source code](https://github.com/JetsamTorrents/Jetsam)
- [Issue tracker](https://github.com/JetsamTorrents/Jetsam/issues)
- [Automatic deployment guide](ops/README-auto-deploy.md)
- [Client support matrix](docs/FEATURE_PARITY.md)
- [License](LICENSE) (GPL-3.0-or-later)
