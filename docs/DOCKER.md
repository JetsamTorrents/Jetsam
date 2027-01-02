# Docker deployment

Jetsam ships with a Compose stack with a Node.js API container and an Nginx frontend container. The frontend proxies API and WebSocket traffic to the private backend service.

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

Outbound connections and DNS resolutions to private or reserved addresses are blocked at the process level (SSRF protection for custom torrents and streaming). Hosts named in `JETSAM_DATABASE_URL` and `JETSAM_REDIS_URL` are permitted automatically; additional internal destinations can be permitted with `JETSAM_EGRESS_PERMIT_HOSTS` (comma-separated).

Torrent NAT traversal (UPnP and NAT-PMP) is disabled by default. On a host with a public IP there is no gateway to map ports through, so it only produced failed discovery attempts. Set `JETSAM_TORRENT_NAT_TRAVERSAL=1` if the server runs behind a NAT you control; the gateway address must also be reachable under the egress rules above.

The server image includes FFmpeg and SQLite command-line tools. Automatic FFmpeg downloads are disabled in the container.

## Administrator access

An account name does not grant administrator privileges. To bootstrap a new SQLite installation, first register the intended account, inspect its user ID, then promote it through the database:

```bash
docker compose exec server sqlite3 /app/data/jetsam.db 'SELECT id, username FROM users;'
docker compose exec server sqlite3 /app/data/jetsam.db 'UPDATE users SET is_admin=1 WHERE id=<USER_ID>;'
```

For an externally managed database, run the equivalent update through its trusted administrative connection. Existing administrator flags are preserved across upgrades.

Custom torrent uploads require a signed-in account. Administrators can disable custom-torrent creation and playback from the Admin settings page; the switch applies to uploads, direct torrent playback, and existing custom sources. Public HTTP(S) web seeds remain enabled only through DNS-pinned requests with redirect and byte-range validation.

## Updates

```bash
git pull
docker compose build --pull
docker compose up -d
```

The database and cache volumes are not replaced by rebuilding the images. Take a backup before updating.

## Reverse proxy

Terminate HTTPS at a trusted reverse proxy and forward traffic to the loopback-bound web port. Preserve the `Upgrade` and `Connection` headers for WebSockets and allow long-lived API responses. Set `PUBLIC_URL` and `CORS_ORIGINS` to the HTTPS origin users visit.

The backend does not trust forwarded headers by default. Set `TRUST_PROXY` to the exact IPs of trusted proxies, or to a CIDR used only by a dedicated proxy network, so client IPs and IP-based limits are resolved correctly. Do not use `true` or broad private-network ranges; pin proxy addresses or use an isolated subnet when container IPs are dynamic.

Stream bearer tokens remain in query strings for compatibility with HLS, WebSocket, native, and older playback clients. The bundled Nginx configuration disables access logging for `/api/stream/`, `/legacy/watch/`, and `/legacy-stream/`, while retaining error logs for operational diagnosis. Any additional reverse proxy or CDN must suppress or redact query strings on those paths in access logs and ensure error logs do not record request URIs; otherwise logs can capture playback credentials.

Do not publish the backend port directly. The Compose network keeps it available only to the frontend container and other explicitly attached services.


## Standalone backend image

The backend is published independently of the frontend as:

\`\`\`text
ghcr.io/jetsamtorrents/jetsam-server:latest
\`\`\`

The image contains the Express API, WebSocket services, FFmpeg, and SQLite tools. It does not contain Nginx or frontend build output. It listens on port \`8787\` and should be deployed behind HTTPS at a stable public API origin. Persist \`/app/data\`, \`/app/tmp\`, and \`/app/imgcache\` using the hosting platform's persistent storage.

The GitHub Actions workflow \`.github/workflows/publish-server.yml\` builds the Dockerfile's \`server\` target for \`linux/amd64\`. Pull requests build without publishing. Pushes to the default branch publish \`latest\` and a commit-SHA tag; version tags also publish the matching version tag. The workflow uses the repository's \`GITHUB_TOKEN\` and does not require a personal registry token.

If the GHCR package is private after its first publication, change the package visibility to **Public** in the package settings to allow hosts to pull it without registry credentials. Otherwise, configure a read-only GHCR token in the host's private-registry credentials.

### Hosting the frontend elsewhere

A Vercel frontend can use the Docker backend without running the Nginx image. Set the Vercel project environment variable:

\`\`\`text
JETSAM_API_ORIGIN=https://api.example.com
\`\`\`

Replace the example with the HTTPS origin that routes to the backend container. The existing Vercel API proxy in \`api/[...path].js\` forwards API and WebSocket requests to this origin, so the browser can continue using same-origin \`/api\` requests. Deploy the frontend normally with the repository's existing Vercel configuration.

For a frontend hosted somewhere other than Vercel, configure its API base/proxy to the backend origin and allow that frontend origin in the backend's \`CORS_ORIGINS\` setting when making browser-direct cross-origin requests. Keep the backend behind HTTPS and do not expose its raw port without a trusted proxy.

## Standalone backend image

The backend is published independently of the frontend as:

```text
ghcr.io/jetsamtorrents/jetsam-server:latest
```

The image contains the Express API, WebSocket services, FFmpeg, and SQLite tools. It does not contain Nginx or frontend build output. It listens on port `8787` and should be deployed behind HTTPS at a stable public API origin. Persist `/app/data`, `/app/tmp`, and `/app/imgcache` using the hosting platform's persistent storage.

The GitHub Actions workflow `.github/workflows/publish-server.yml` builds the Dockerfile's `server` target for `linux/amd64`. Pull requests build without publishing. Pushes to the default branch publish `latest` and a commit-SHA tag; version tags also publish the matching version tag. The workflow uses the repository's `GITHUB_TOKEN` and does not require a personal registry token.

If the GHCR package is private after its first publication, change the package visibility to **Public** in the package settings to allow hosts to pull it without registry credentials. Otherwise, configure a read-only GHCR token in the host's private-registry credentials.

### Hosting the frontend elsewhere

A Vercel frontend can use the Docker backend without running the Nginx image. Set the Vercel project environment variable:

```text
JETSAM_API_ORIGIN=https://api.example.com
```

Replace the example with the HTTPS origin that routes to the backend container. The existing Vercel API proxy in `api/[...path].js` forwards API and WebSocket requests to this origin, so the browser can continue using same-origin `/api` requests. Deploy the frontend normally with the repository's existing Vercel configuration.

For a frontend hosted somewhere other than Vercel, configure its API base/proxy to the backend origin and allow that frontend origin in the backend's `CORS_ORIGINS` setting when making browser-direct cross-origin requests. Keep the backend behind HTTPS and do not expose its raw port without a trusted proxy.
