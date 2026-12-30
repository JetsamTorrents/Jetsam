# Jetsam

[![Open Jetsam](https://img.shields.io/badge/Open_Jetsam-jetsam.of.to-8b5cf6?style=for-the-badge)](https://jetsam.of.to)
[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FJetsamTorrents%2FJetsam&project-name=jetsam&env=JETSAM_API_ORIGIN&envDescription=HTTPS%20origin%20of%20the%20Jetsam%20API%20server%2C%20for%20example%20https%3A%2F%2Fjetsam.of.to)
[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FJetsamTorrents%2FJetsam)
[![CI](https://github.com/JetsamTorrents/Jetsam/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/JetsamTorrents/Jetsam/actions/workflows/ci.yml)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/License-GPL--3.0--or--later-blue.svg)](LICENSE)
[![Deploy workflow](https://img.shields.io/badge/Deploy_workflow-GitHub_Actions-2088FF?logo=githubactions&logoColor=white&style=for-the-badge)](https://github.com/JetsamTorrents/Jetsam/actions/workflows/deploy.yml)

Jetsam is a self-hosted media catalogue and player with a Vue frontend, an Express API, and persistent storage. The official instance is [jetsam.of.to](https://jetsam.of.to).

## Overview

- **Self-hosted:** run the API and database on infrastructure you control.
- **Modern web client:** Vue application built with Vite.
- **Flexible persistence:** SQLite by default, with MySQL, MariaDB, and PostgreSQL support.
- **Provider-based catalogue:** separate metadata and media-source integrations.
- **Multiple deployment targets:** self-hosted Node.js, Vercel, and Cloudflare Workers.

Only index, access, or distribute media that you own or are authorized to use. Follow applicable law and the terms of the services you configure.

## Quick Deploy

Deploy the frontend to Vercel or Cloudflare. Both options keep API requests on the same browser origin through a platform proxy, including the WebSocket endpoints used by realtime playback features.

| Platform | Quick deploy | What it hosts |
| --- | --- | --- |
| Vercel | [Deploy with Vercel](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FJetsamTorrents%2FJetsam&project-name=jetsam&env=JETSAM_API_ORIGIN&envDescription=HTTPS%20origin%20of%20the%20Jetsam%20API%20server%2C%20for%20example%20https%3A%2F%2Fjetsam.of.to) | Vue frontend and Node.js API/WebSocket proxy function |
| Cloudflare Workers | [Deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FJetsamTorrents%2FJetsam) | Vue frontend assets and an API/WebSocket proxy Worker |

**Important:** Quick Deploy hosts the frontend and its same-origin proxy only. It does not create a private backend, database, or media storage. Both templates default to the official API at `https://jetsam.of.to`. Set `JETSAM_API_ORIGIN` to the HTTPS origin of your own API if you run a separate backend. A self-hosted backend must include that origin in `CORS_ORIGINS`. See the [Quick Deploy guide](docs/QUICK-DEPLOY.md) for setup details and platform limits.

## Project layout

```text
Jetsam/
├── api/          # Vercel entry points and API proxy
├── cloudflare/   # Cloudflare Worker and deployment tests
├── docs/         # Architecture, deployment, and compatibility docs
├── frontend/     # Vue application and Vite build
├── ops/          # Self-hosted operations and deployment automation
└── server/       # Express API, providers, persistence, and tests
```

See [Architecture](docs/ARCHITECTURE.md) for component boundaries and request flow.

## Links and Resources

| Resource | Link |
| --- | --- |
| Official instance | [jetsam.of.to](https://jetsam.of.to) |
| Source code | [GitHub](https://github.com/JetsamTorrents/Jetsam) |
| Issues and bug reports | [Issue tracker](https://github.com/JetsamTorrents/Jetsam/issues) |
| Quick Deploy setup | [Vercel and Cloudflare guide](docs/QUICK-DEPLOY.md) |
| Self-hosting and server deployment | [Deployment guide](ops/README-auto-deploy.md) |
| Architecture | [System overview](docs/ARCHITECTURE.md) |
| Client support | [Feature parity matrix](docs/FEATURE_PARITY.md) |
| Contributing | [CONTRIBUTING.md](CONTRIBUTING.md) |
| Support | [SUPPORT.md](SUPPORT.md) |
| Security | [SECURITY.md](SECURITY.md) |
| Code of Conduct | [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) |
| License | [GPL-3.0-or-later](LICENSE) |

## Running Locally

Requirements: Node.js 22.14 or newer and npm.

Start the API in one terminal:

```bash
git clone https://github.com/JetsamTorrents/Jetsam.git
cd Jetsam/server
npm ci
npm start
```

Start the frontend in a second terminal:

```bash
cd Jetsam/frontend
npm ci
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). The Vite development server proxies `/api` to `http://127.0.0.1:8787` by default. Set `VITE_API_PROXY_TARGET` to change that development target.

## Configuration and Database Support

The server reads configuration from its process environment; it does not load `.env` files itself. See [server/.env.example](server/.env.example) for backend settings and [frontend/.env.example](frontend/.env.example) for Vite development settings.

SQLite is the default database. MySQL, MariaDB, and PostgreSQL are supported. MongoDB is not implemented. Redis and automatic FFmpeg setup are optional.

FFmpeg is optional for catalogue-only use. Run `npm run setup:ffmpeg` from `server/` for the checksum-verified installer, or opt in to startup downloads with `JETSAM_AUTO_DOWNLOAD_FFMPEG=true`. Existing system binaries and explicit `JETSAM_FFMPEG_PATH` / `JETSAM_FFPROBE_PATH` settings take precedence.

## Updating a Self-hosted Instance

For an existing server installation, follow the [self-hosting and automatic deployment guide](ops/README-auto-deploy.md). The GitHub Actions workflow is a manual deployment mechanism for an already-installed instance; it does not provision a server.

## License

Copyright (C) 2026 THEMPGUY. Jetsam is licensed under the GNU General Public License, version 3 or (at your option) any later version. See [LICENSE](LICENSE) for the complete terms.

Third-party dependencies remain under their respective licenses; see package metadata and lockfiles.
