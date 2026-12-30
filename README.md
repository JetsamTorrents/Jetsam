# Jetsam

[![Open Jetsam](https://img.shields.io/badge/Open_Jetsam-jetsam.of.to-8b5cf6?style=for-the-badge)](https://jetsam.of.to)
[![GitHub Stars](https://img.shields.io/github/stars/JetsamTorrents/Jetsam?style=flat-square)](https://github.com/JetsamTorrents/Jetsam/stargazers)
[![GitHub Issues](https://img.shields.io/github/issues/JetsamTorrents/Jetsam?style=flat-square)](https://github.com/JetsamTorrents/Jetsam/issues)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue?style=flat-square)](https://github.com/JetsamTorrents/Jetsam/blob/main/LICENSE)

**Jetsam** is a self-hosted media catalog and streaming platform. Discover, organize, and stream movies and TV shows from multiple sources with a clean, modern interface.

## Features

| Feature | Description |
|---------|-------------|
| **Multi-Source** | Aggregates content from 30+ streaming and torrent providers |
| **High Quality** | Automatic quality detection with 4K, 1080p, 720p support |
| **Fast Streaming** | Optimized for low-latency playback |
| **Lightweight** | Minimal dependencies, fast startup |
| **Self-Hosted** | Full control over your data and privacy |
| **Cross-Platform** | Works on desktop, mobile, and TV devices |

### Supported Providers

**Streaming (18 providers):**
- VidSrc family (vidsrc.sh, vidsrc.to, vidsrc.cc, vidsrc.pk, vidsrc.mov)
- 2Embed, VidLink, VidCore, VidFast
- FileMoon, StreamTape, Uqload, DoodStream
- StreamWish, MultiStream, EmbedWave, VidHide, OnlyStream, SuperStream

**Torrent (15 providers):**
- YTS, 1337x, PirateBay, RARBG, Glodls
- KickassTorrents, TorrentGalaxy, EZTV, Nyaa, AnimeTosho
- LimeTorrents, TorrentFunk, SolidTorrents, TorrentQuest, EXT.to, BitSearch

**Metadata (5 providers):**
- Trakt.tv, TheTVDB, Watchmode, TMDB, AniList

## Quick Deploy

Deploy Jetsam instantly with your preferred platform:

| Platform | Quick Deploy | What it Hosts |
|----------|--------------|----------------|
| **Vercel** | [![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FJetsamTorrents%2FJetsam&project-name=jetsam&env=JETSAM_API_ORIGIN&envDescription=HTTPS%20origin%20of%20the%20Jetsam%20API%20server) | Frontend + API proxy |
| **Cloudflare** | [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FJetsamTorrents%2FJetsam) | Frontend + API proxy |
| **Docker** | [View Docker Setup](#docker) | Full backend + frontend |

**Note:** Quick deploy options host the frontend and proxy only. For a complete self-hosted setup with your own backend and database, see [Self-Hosting](#self-hosting).

## Running Locally

### Prerequisites

- Node.js 22.14 or newer
- npm or yarn
- SQLite (default) or MySQL/PostgreSQL

### Installation

1. Clone the repository:

```bash
git clone https://github.com/JetsamTorrents/Jetsam.git
cd Jetsam
```

2. Install dependencies:

```bash
# Install server dependencies
cd server
npm ci

# Install frontend dependencies
cd ../frontend
npm ci
```

3. Start the API server:

```bash
cd server
npm start
```

4. Start the frontend in a second terminal:

```bash
cd frontend
npm run dev
```

5. Open [http://localhost:5173](http://localhost:5173) in your browser.

## Configuration

Jetsam uses environment variables for configuration. See the example files for available options:

- [server/.env.example](server/.env.example) - Backend settings
- [frontend/.env.example](frontend/.env.example) - Frontend settings

### Database Support

- **SQLite** (default) - No setup required
- **MySQL / MariaDB** - Configure connection in `.env`
- **PostgreSQL** - Configure connection in `.env`

### Optional Dependencies

- **Redis** - For caching and session storage
- **FFmpeg** - For video processing (optional for catalog-only use)

## Self-Hosting

For production deployment, follow the [Self-Hosting Guide](ops/README-auto-deploy.md).

### Docker

```bash
# Build and run with Docker Compose
docker-compose up -d
```

See [docker-compose.yaml](docker-compose.yaml) for configuration options.

## Architecture

```
+------------------+     +------------------+     +------------------+
|                  |     |                  |     |                  |
|   Frontend       +---->+   API Server      +---->+   Database        |
|   (Vue 3)        |     |   (Express)      |     |   (SQLite/MySQL)  |
|                  |     |                  |     |                  |
+------------------+     +--------+---------+     +------------------+
                                     |
                                     v
+------------------+     +--------+---------+     +------------------+
|                  |     |                  |     |                  |
|   Streaming      +<----+   Providers       +---->+   Torrent/Stream  |
|   Clients        |     |   (30+ sources)   |     |   Sources        |
|                  |     |                  |     |                  |
+------------------+     +------------------+     +------------------+
```

## Quality Detection

Jetsam automatically detects video quality using:

1. **API Fields** - Primary method, extracts quality directly from provider APIs
2. **Video Metadata** - Fallback for streaming providers, fetches tiny segment (10-100KB) to extract resolution
3. **Torrent Metadata** - For torrent providers, extracts quality from filename or fetches first piece to analyze

This ensures accurate quality information without relying on unreliable text matching.

## Contributing

Contributions are welcome! Please read our [Contributing Guide](CONTRIBUTING.md) before submitting pull requests.

### Adding New Providers

1. Create a new provider file in `server/src/services/catalog/providers/`
2. Export a `create*Provider` function that returns provider methods
3. Add the provider to `server/src/services/catalog.js`
4. Ensure quality extraction uses API fields only (no text matching)

See existing providers for reference.

## License

Jetsam is licensed under the **GNU General Public License, version 3 or later** (GPL-3.0-or-later).

See [LICENSE](LICENSE) for the complete terms.

## Disclaimer

Jetsam is a tool for organizing and streaming media. Users are responsible for ensuring they have the legal right to access and distribute any content through this platform. The maintainers of Jetsam do not endorse or encourage the unauthorized distribution of copyrighted material.

## Links & Resources

| Resource | Link |
|----------|------|
| Official Instance | [jetsam.of.to](https://jetsam.of.to) |
| GitHub Repository | [JetsamTorrents/Jetsam](https://github.com/JetsamTorrents/Jetsam) |
| Issues & Bug Reports | [GitHub Issues](https://github.com/JetsamTorrents/Jetsam/issues) |
| Documentation | [Jetsam Docs](https://jetsam.of.to/docs) |
| Discord | [Join our Discord](https://discord.gg/jetsam) |

---

**Made with love for the streaming community.**

*Jetsam is not affiliated with or endorsed by any streaming service or content provider.*
