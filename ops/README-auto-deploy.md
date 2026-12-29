# Automatic deployment

The systemd timer and GitHub Actions workflow can run the same updater on a self-hosted Jetsam installation.

## GitHub Actions

The [Deploy workflow](../.github/workflows/deploy.yml) is manual. Add these repository settings:

| Name | Type | Value |
| --- | --- | --- |
| `DEPLOY_HOST` | Variable | Hostname or IPv4 address of your server |
| `DEPLOY_USER` | Variable | Dedicated deployment account |
| `DEPLOY_SSH_PRIVATE_KEY` | Secret | Private SSH key authorized for that account |
| `DEPLOY_KNOWN_HOSTS` | Secret | Verified SSH host-key line for the server |

Verify the server's SSH host-key fingerprint through a trusted channel before adding it to `DEPLOY_KNOWN_HOSTS`. The workflow requires strict host-key checking and does not use `ssh-keyscan` to trust an unverified key.

The remote account must be able to run the configured updater and restart only the application service. The workflow does not contain a server address or credentials.

## Host setup

The updater is also usable from a systemd timer. Review:

- `ops/jetsam-auto-deploy.sh`
- `ops/jetsam-auto-deploy.conf.example`
- `ops/systemd/jetsam-auto-deploy.service`
- `ops/systemd/jetsam-auto-deploy.timer`

Copy the example config to `/etc/jetsam-auto-deploy.conf` and set `APP_DIR`, `REPO_DIR`, `BACKUP_DIR`, `APP_SERVICE`, `APP_USER`, `APP_GROUP`, `DEPLOY_BRANCH`, and the health-check URLs for your own installation. `APP_USER` and `APP_GROUP` must match the systemd service account; both default to `jetsam`. Keep the file outside the repository, owned by root, and not writable by the deployment account.

Install the script as `/usr/local/bin/jetsam-auto-deploy`. The deployment account needs write access to its checkout, application files, backup directory and lock-file location. It also needs narrowly scoped passwordless permission to restart the configured application service.

## Deployment behavior

The script fetches the configured branch, requires the deployed revision to be an ancestor of the target, and rejects changes outside its allowlist. It runs backend checks and tests, builds the frontend, backs up the files it replaces, deploys, restarts the application and checks health.

Documentation and deployment metadata are accepted without triggering an application rollout. This includes README/docs, environment examples, the root deployment package files, `api/`, `vercel.json`, `wrangler.jsonc`, and `cloudflare/`. Backend dependency changes are installed in the isolated checkout first. The updater explicitly approves and rebuilds only `node-datachannel`, the native binding required by the WebRTC transport; other optional native install scripts remain blocked. It then swaps the validated `node_modules`, package manifest, and lockfile into the application directory. The staged install uses a readable `022` umask, and the swapped dependency tree is assigned to `APP_USER:APP_GROUP` before restart so an unprivileged systemd service can load its packages. The previous dependency tree and manifests remain in the deployment backup until the restarted service passes its health checks; a failed deployment restores them along with the application files.

The script does not back up or migrate the database. Back up persistent data separately.

For the first deployment, install the application manually and write its exact deployed Git commit to `$APP_DIR/.deployed-sha`. Automatic updates refuse to proceed without a verifiable baseline. Run the updater manually and test restore behavior before enabling the timer or workflow.
