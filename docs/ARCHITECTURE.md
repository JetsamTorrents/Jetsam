# Architecture

## Runtime components

| Path | Responsibility |
| --- | --- |
| `frontend/` | Vue application and Vite build |
| `server/` | Express API, WebSocket services, catalog integrations, database adapters, and backend tests |
| `api/` | Vercel API and WebSocket proxy entry point |
| `cloudflare/` | Cloudflare Worker proxy and tests |
| `ops/` | Self-hosting deployment scripts and systemd units |
| `docs/` | Deployment and project documentation |
| `docker/` | Nginx configuration for the containerized frontend |

## Request flow

The browser loads the Vue application from the selected frontend host. API calls and WebSocket upgrades use the same origin. Vercel and Cloudflare forward those requests to the configured API origin; the Docker Nginx service forwards them to the private Express service on the Compose network.

The Express application composes route modules around shared authentication, database, catalog, and stream services. Realtime keepalive, party updates, and media transport upgrades attach to the same HTTP server.

## Persistence and optional services

SQLite is the default relational database. MySQL, MariaDB, and PostgreSQL adapters are available. MongoDB is not implemented. The cache uses process memory by default and can use an external Redis service when configured.

The application stores its database, temporary session/stream files, and image cache in separate configurable directories. Deployments should persist the data directory and back up it independently from container images.

The in-memory rate limiter caps its identity map at 10,000 keys. When full, new identities share a bounded overflow budget per exact `(maximum, window)` policy: their requests count together and are rejected once the shared policy limit is reached, until those events expire. Overflow state holds at most 32 policies and 10,000 events per policy; additional policies fail closed until a policy bucket expires. Existing identities retain independent counters, and expired map entries are pruned to make room.

## Verification

Backend checks and tests run from `server/`:

```bash
npm ci
npm run check
npm test
```

Frontend checks and builds run from `frontend/`:

```bash
npm ci
npm run check:i18n
npm run build
```

The Docker build runs the frontend locale check and production build, then creates separate backend and frontend runtime targets.
