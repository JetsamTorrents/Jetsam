# Docker deployment

Jetsam ships a Compose stack with a Node.js API container and an Nginx frontend container. The frontend proxies API and WebSocket traffic to the private backend service.

## Requirements

- Docker Engine
- Docker Compose v2

## Start

```bash
git clone https://github.com/JetsamTorrents/Jetsam.git
cd Jetsam
cp .env.docker.example .env
```

Set `PUBLIC_URL` and `CORS_ORIGINS` to the exact public origin when using a domain. Keep the default loopback bind when placing a TLS reverse proxy on the Docker host.

```bash
docker compose up --build -d
docker compose ps
docker compose logs -f server
```

The frontend is available at `http://localhost:8080` with the default environment. The API is not published on the host; only the Nginx frontend port is exposed.

## Persistent data

Compose creates named volumes for:

| Volume | Contents |
| --- | --- |
| `jetsam-data` | SQLite database and managed media tools |
| `jetsam-tmp` | Temporary stream/session data and generated trailer cache |
| `jetsam-images` | Cached artwork |

`docker compose down` stops and removes containers but keeps these volumes. **`docker compose down -v` deletes the volumes and all data stored in them.**

Back up persistent volumes before upgrades or maintenance.

## Configuration

The default deployment uses SQLite and the in-memory cache. The Compose file passes optional metadata and subtitle API credentials from `.env`.

For an externally managed database, set:

- `JETSAM_DATABASE_PROVIDER` to `mysql`, `mariadb`, or `postgres`
- `JETSAM_DATABASE_URL` to the matching connection URL

For an externally managed Redis cache, set `JETSAM_CACHE_PROVIDER=redis` and `JETSAM_REDIS_URL`. Compose does not provision external SQL or Redis services.

The server image includes FFmpeg and SQLite command-line tools. Automatic FFmpeg downloads are disabled in the container.

## Updates

```bash
git pull
docker compose build --pull
docker compose up -d
```

The database and cache volumes are not replaced by rebuilding the images. Take a backup before updating.

## Reverse proxy

Terminate HTTPS at a trusted reverse proxy and forward traffic to the loopback-bound web port. Preserve the `Upgrade` and `Connection` headers for WebSockets and allow long-lived API responses. Set `PUBLIC_URL` and `CORS_ORIGINS` to the HTTPS origin users visit.

Do not publish the backend port directly. The Compose network keeps it available only to the frontend container and other explicitly attached services.
