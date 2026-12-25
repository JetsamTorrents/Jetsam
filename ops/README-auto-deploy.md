# Automatic deployment

The files in this directory are an optional systemd-based updater for a self-hosted Jetsam instance. They are templates: configure and review them for your own machine before enabling the timer.

## What it does

The timer checks the configured Git branch. The script verifies that the update is a fast-forward, rejects unsupported file changes, runs backend checks and tests, builds the frontend, backs up the files it replaces, deploys, restarts the app and checks its health. If the deployment fails after files are replaced, it attempts to restore the backup.

## Requirements

- Linux with systemd.
- Node.js 22.12 or newer, npm, Git, rsync, curl, flock and sudo.
- A working Jetsam installation and a dedicated deployment account.
- A service account with write access only to its checkout, application files and backup directory.

## Configure

1. Create a dedicated account named `jetsam-deploy` (or change the service unit to your chosen account).
2. Copy `ops/jetsam-auto-deploy.conf.example` to `/etc/jetsam-auto-deploy.conf` and edit every path, service name, branch and health URL for your installation.
3. Keep the config outside the Git checkout. Make it owned by root and readable, but not writable, by the deployment account.
4. Create the configured application, checkout and backup directories. Give the deployment account only the access it needs.
5. Install `ops/jetsam-auto-deploy.sh` as `/usr/local/bin/jetsam-auto-deploy` and make it executable.
6. Install the systemd service and timer templates. The service expects the config at `/etc/jetsam-auto-deploy.conf`.
7. Allow the deployment account to restart only the configured application service using a narrowly scoped sudoers rule. The script uses `sudo -n systemctl restart` when it is not running as root.
8. Before enabling the timer, run the script manually and confirm the health checks match your instance.

The example config uses generic sample paths and a sample local health endpoint. Replace them; they are not required Jetsam paths or a production layout.

## Limits

- Changes to backend dependency manifests are rejected for a separate, reviewed dependency rollout.
- Changes outside the deployment allowlist stop the update rather than being partially deployed.
- The script does not back up or migrate your database. Back up persistent data separately.
- Keep secrets, environment files, uploads, logs and database files out of the repository.
- Review the script's allowlist and backup scope whenever the application layout changes.

Enable the timer only after a successful manual deployment and a tested restore procedure.
