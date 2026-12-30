# Jetsam

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/jetsam-banner-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset=".github/assets/jetsam-banner-light.svg">
    <img alt="Jetsam" src=".github/assets/jetsam-banner-light.svg" width="100%">
  </picture>
</p>

## Quick Deploy

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FJetsamTorrents%2FJetsam&project-name=jetsam&env=JETSAM_API_ORIGIN&envDescription=HTTPS%20origin%20of%20the%20Jetsam%20API%20server)
[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/JetsamTorrents/Jetsam)

**NOTE: To self-host, more setup is required. Check the [docs](https://docs.jetsam.of.to) to properly set up!!!!**

## Links And Resources

| Service | Link | Source Code |
| --- | --- | --- |
| Jetsam Docs | [docs](https://docs.jetsam.of.to) | [JetsamTorrents/Jetsam](https://github.com/JetsamTorrents/Jetsam) |
| Frontend | [Jetsam](https://jetsam.of.to) | [JetsamTorrents/Jetsam/frontend](https://github.com/JetsamTorrents/Jetsam/tree/main/frontend) |
| Backend | [Jetsam API](https://api.jetsam.of.to) | [JetsamTorrents/Jetsam/server](https://github.com/JetsamTorrents/Jetsam/tree/main/server) |
| Discord | [jetsam.of.to/discord](https://jetsam.of.to/discord) | [Discord redirect](frontend/src/views/Discord.vue) |
| Docker deployment | [Docker guide](docs/DOCKER.md) | [Dockerfile](Dockerfile) and [Compose](compose.yaml) |
| Architecture | [Architecture guide](docs/ARCHITECTURE.md) | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Support | [SUPPORT.md](SUPPORT.md) | [GitHub Issues](https://github.com/JetsamTorrents/Jetsam/issues) |

**_I provide these if you are not able to host yourself, though I do encourage hosting the frontend._**

## Referrers

- [FMHY](https://fmhy.net)

## Self-hosting with Docker

Docker Compose builds the Vue frontend and Express API as separate images. Nginx serves the frontend and proxies API and WebSocket traffic to the private backend container.

```bash
git clone https://github.com/JetsamTorrents/Jetsam.git
cd Jetsam
cp .env.docker.example .env
docker compose up --build -d
```

Open [http://localhost:8080](http://localhost:8080). Set `PUBLIC_URL` and `CORS_ORIGINS` in `.env` when using a domain or reverse proxy. SQLite is the default database; the database, temporary files, and image cache are stored in named Docker volumes. See [docs/DOCKER.md](docs/DOCKER.md) for configuration and update instructions.

## Running Locally

Type the following commands into your terminal / command line to run Jetsam locally

```bash
git clone https://github.com/JetsamTorrents/Jetsam.git
cd Jetsam
npm install
npm run dev
```
