# Architecture

Jetsam is organized as a browser client, an API server, and deployment-specific entry points. The repository keeps those concerns separate rather than combining them into one runtime.

## Components

| Path | Responsibility |
| --- | --- |
| `frontend/` | Vue application, Vite build, browser-side routing and playback UI. |
| `server/` | Express API, provider integrations, playback services, persistence adapters, and backend tests. |
| `api/` | Vercel serverless entry points and same-origin API proxying. |
| `cloudflare/` | Cloudflare Worker deployment and its tests. |
| `ops/` | Self-hosted installation, service operation, and deployment automation. |
| `docs/` | User-facing deployment and compatibility documentation. |

## Request flow

The browser loads the Vue application and sends API requests through the configured same-origin proxy. The Vercel and Cloudflare deployment targets provide their own proxy entry points, including WebSocket forwarding where supported by the platform.

The Express server owns application APIs and backend work. The frontend does not connect directly to the server's database.

## Persistence and optional services

SQLite is the default database. MySQL, MariaDB, and PostgreSQL are supported by the server's persistence layer. Redis is optional. FFmpeg is optional for catalogue-only use and is used by workflows that require media processing.

MongoDB is not currently implemented. Do not describe it as a supported database until an adapter and tests exist.

## Development and verification

Install dependencies independently in `frontend/` and `server/` using `npm ci`.

- Frontend: `npm run check:i18n` and `npm run build`.
- Backend: `npm run check` and `npm test`.
- Deployment targets: the root CI job validates the deployment script, tests the Cloudflare worker package, builds the frontend, and performs a Wrangler dry run.

The GitHub Actions workflow runs the frontend and backend checks across the supported Node.js matrix. Production deployment is a separate manual workflow and is not part of ordinary pull-request validation.

## Change boundaries

- Keep browser-only behavior in `frontend/`.
- Keep API, provider, and persistence behavior in `server/`.
- Keep platform-specific routing in the matching deployment directory.
- Add regression tests alongside backend behavior changes.
- Update environment examples and deployment docs whenever configuration changes.

When changing cross-cutting behavior, preserve the API contract between the frontend, deployment proxy, and Express server.
