# Quick Deploy

Jetsam's Quick Deploy options publish the Vue frontend and keep backend traffic on the same browser origin through a platform proxy. You still need a running Jetsam API server. Quick Deploy does not provision a private database, media storage, or backend process.

## Vercel

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FJetsamTorrents%2FJetsam&project-name=jetsam&env=JETSAM_API_ORIGIN&envDescription=HTTPS%20origin%20of%20the%20Jetsam%20API%20server%2C%20for%20example%20https%3A%2F%2Fjetsam.of.to)

The button opens Vercel's project creation flow at the repository root.

1. Set `JETSAM_API_ORIGIN` to the HTTPS origin of the API server, such as `https://jetsam.of.to`. If left unset, the proxy defaults to the official API.
2. Keep the build command `npm run build` and output directory `frontend/dist`.
3. Deploy the project.

The root `api/[...path].js` Node.js Function proxies API requests and WebSocket upgrades to the configured backend. It validates the browser's incoming origin against the Vercel deployment host before forwarding, preserves session cookies and request data, and presents the configured API origin to the backend. Vercel supports WebSockets on Functions, but connections are subject to the function duration limits for the selected plan. Test long playback sessions on a preview deployment before relying on this hosting option.

Changing `JETSAM_API_ORIGIN` requires a new deployment. Use an origin only, with no API path suffix, credentials, query string, or fragment.

## Cloudflare Workers

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FJetsamTorrents%2FJetsam)

The repository includes a root `wrangler.jsonc`, a small API proxy in `cloudflare/worker.js`, and root npm scripts that Cloudflare's Deploy button can detect.

1. Choose the GitHub repository and your Cloudflare account in the deployment flow.
2. The default `JETSAM_API_ORIGIN` is `https://jetsam.of.to`, so the deployed frontend uses the official API unless you change it.
3. For your own backend, change the Worker variable `JETSAM_API_ORIGIN` in Workers & Pages > your Worker > Settings > Variables and Secrets. Set it to the backend's HTTPS origin.
4. The setup flow should detect `npm run build` and `npm run deploy`. If it does not, set those as the Workers Builds build and deploy commands.

The Worker runs before static assets for API paths, item detail paths, and `/sitemap.xml`. API requests and WebSocket upgrades are proxied to the configured backend. Search-engine and social-preview crawler requests for `/watch/:id` and `/show/:id` are rewritten to the backend's server-rendered metadata page; ordinary browser requests still receive the Vue app. The sitemap path is rewritten to the backend sitemap endpoint. All other requests are served from the built frontend assets, with SPA route fallback enabled.

## Backend requirements

The frontend expects the full Jetsam API at the configured origin. Keep the backend on a host suitable for a persistent Node.js service and configure its database and storage separately. A self-hosted backend must include the configured API origin in `CORS_ORIGINS`. Do not point the frontend at a static-site URL or an API that implements only a subset of Jetsam's routes.

For a private, fully self-hosted installation, start with the [server deployment guide](../ops/README-auto-deploy.md) and the [backend environment example](../server/.env.example).

## Local validation

From the repository root:

```bash
npm install
npm test
npm run build
npx wrangler deploy --dry-run
```

For Vercel, use the deployment preview to verify API routes and WebSocket playback before assigning a production domain.
