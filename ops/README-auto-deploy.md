# Jetsam automatic production deployment

The NA VPS checks the public GitHub `main` branch every two minutes using
`jetsam-auto-deploy.timer`.

The deploy service uses a filesystem lock, fetches only `main`, validates the
changed-path allowlist, runs the server checks and tests, builds the frontend,
backs up the live application files, deploys the server/frontend source and
frontend build, then waits for the local API and HTTPS site to become healthy.
It updates `/opt/jetsam/.deployed-sha` only after successful health checks.

The deployer deliberately refuses changes to server dependency manifests and
unrecognized production paths. Those require a reviewed/manual rollout. It
never copies over `/etc/jetsam.env`, Nginx configuration, MariaDB data,
runtime data, cache, logs, or production `node_modules`.

Installed units:
- `ops/systemd/jetsam-auto-deploy.service`
- `ops/systemd/jetsam-auto-deploy.timer`

The timer and deploy script are installed on the NA VPS at
`/etc/systemd/system/` and `/usr/local/sbin/jetsam-auto-deploy`.
