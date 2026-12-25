# Jetsam

[![Open Jetsam](https://img.shields.io/badge/Open_Jetsam-jetsam.of.to-8b5cf6?style=for-the-badge)](https://jetsam.of.to)
[![Deploy with GitHub Actions](https://img.shields.io/badge/Deploy_with_GitHub_Actions-2088FF?logo=githubactions&logoColor=white&style=for-the-badge)](https://github.com/JetsamTorrents/Jetsam/actions/workflows/deploy.yml)

A media catalogue and player. The official instance is [jetsam.of.to](https://jetsam.of.to).

## Quick Deploy

Use the official instance, or deploy your own server with the [GitHub Actions workflow](https://github.com/JetsamTorrents/Jetsam/actions/workflows/deploy.yml).

The deployment workflow requires a self-hosted Jetsam installation and the repository secrets and variables described in [Automatic deployment](ops/README-auto-deploy.md). It does not provision a server or expose any maintainer infrastructure.

## Links And Resources

| Service | Link | Source |
| --- | --- | --- |
| Official instance | [Jetsam](https://jetsam.of.to) | — |
| Source code | [GitHub](https://github.com/JetsamTorrents/Jetsam) | [repository](https://github.com/JetsamTorrents/Jetsam) |
| Self-hosting | [deployment guide](ops/README-auto-deploy.md) | [ops](ops/) |
| Configuration | [environment example](server/.env.example) | [backend](server/) |
| Issues | [issue tracker](https://github.com/JetsamTorrents/Jetsam/issues) | — |

## Running Locally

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

## Updating an Instance

For a manually managed clone:

```bash
git fetch origin
git checkout main
git pull --ff-only origin main
```

Review configuration and back up persistent data before deploying. Automated deployments are available through the GitHub Actions button above after the host and repository secrets are configured.

## Configuration

Jetsam reads configuration from the process environment; it does not load `.env` files itself. See [server/.env.example](server/.env.example) and [frontend/.env.example](frontend/.env.example).

SQLite is the default database. MySQL, MariaDB and PostgreSQL are supported. MongoDB is not implemented. Redis and automatic FFmpeg setup are optional.

## License

[GPL-3.0-or-later](LICENSE).
