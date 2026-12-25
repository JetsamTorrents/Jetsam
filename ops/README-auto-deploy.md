# Automatic deployment

Jetsam includes an example deployment workflow for Linux hosts that use
systemd. It is intended as a starting point for operators who want to update
an instance from a Git repository without manually copying application files.

This document describes the repository's deployment approach. It does not
describe or identify any project's private production infrastructure.

## How it works

The example consists of:

- A deployment script that fetches the configured Git branch.
- A systemd oneshot service that runs the deployment script.
- A systemd timer that periodically starts the service.

Before applying an update, the script checks whether the target revision is
newer than the deployed revision, verifies that the update is a fast-forward,
and checks the changed paths against an allowlist. It then runs backend checks
and tests, builds the frontend, creates a backup of the application files it
will replace, deploys the update, and performs health checks.

If deployment fails after files have been replaced, the script attempts to
restore the saved application files and restart the application service.

## Before using it

The files in `ops/` are examples, not a universal installer. Review and adapt
them for your own host before enabling automatic deployment.

You will need:

- A Linux host with systemd.
- Git, Node.js (22.12 or newer), npm, and the tools used by the script
  (including `rsync`, `flock`, and `curl`).
- A separately configured Jetsam instance with its own environment, database,
  persistent data, reverse proxy, and application service.
- A deployment account with only the permissions required to update the
  application and restart its service.

## Configure your deployment

Review these files before installing anything:

| File | Purpose |
| ---- | ------- |
| `ops/jetsam-auto-deploy.sh` | Fetch, validate, build, back up, deploy, and check an update. |
| `ops/systemd/jetsam-auto-deploy.service` | systemd service template for running one deployment. |
| `ops/systemd/jetsam-auto-deploy.timer` | systemd timer template for periodic checks. |

At minimum, adapt the deployment script's application directory, checkout
location, backup location, Node.js environment, application service name, and
health-check URLs. Review its changed-path allowlist and backup/rollback
behavior against your own directory layout.

The service unit's execution path and account must match your installation.
Do not run a deployment as root unless your host genuinely requires it; prefer
a dedicated deployment account and narrowly scoped permissions.

Keep secrets and runtime configuration outside the Git checkout. Do not commit
environment files, database contents, user uploads, caches, logs, or private
keys to the repository.

## Deployment safeguards

The example intentionally stops when it cannot verify the deployed baseline,
when the remote branch is not a descendant of the deployed revision, or when
a changed path is not covered by its deployment allowlist.

Dependency-manifest changes should receive a deliberate dependency rollout.
Do not simply expand the allowlist to deploy them: update the dependency
installation and rollback procedure first.

A successful build is not sufficient proof that an instance is healthy. Keep
the local application health check and the externally reachable HTTPS check
appropriate to your own installation.

## Manual deployment

For a manually managed instance, use the normal update procedure for your
installation:

1. Review the release or commit you intend to deploy.
2. Back up the database and persistent application data.
3. Fetch and check out the intended revision.
4. Install dependency changes deliberately.
5. Run the backend checks and tests.
6. Build the frontend and deploy the application files.
7. Restart the application and verify the API, frontend, and WebSocket
   connection through your reverse proxy.

Do not assume that the example script is suitable for your host without
reviewing and adapting it first.
