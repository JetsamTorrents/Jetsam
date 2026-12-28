#!/usr/bin/env bash
set -Eeuo pipefail

CONFIG_FILE="\${JETSAM_DEPLOY_CONFIG:-/etc/jetsam-auto-deploy.conf}"
if [[ ! -r "$CONFIG_FILE" ]]; then
  echo "[jetsam-deploy] Missing config: $CONFIG_FILE" >&2
  exit 1
fi
if [[ -w "$CONFIG_FILE" && "$(id -u)" -ne 0 ]]; then
  echo "[jetsam-deploy] Config must not be writable by the deployment account." >&2
  exit 1
fi
# The config is an administrator-managed shell file. Keep it outside the repo.
# shellcheck source=/dev/null
source "$CONFIG_FILE"

: "\${APP_DIR:?Set APP_DIR in the deployment config}"
: "\${REPO_DIR:?Set REPO_DIR in the deployment config}"
: "\${BACKUP_DIR:?Set BACKUP_DIR in the deployment config}"
: "\${APP_SERVICE:?Set APP_SERVICE in the deployment config}"
: "\${LOCAL_HEALTH_URL:?Set LOCAL_HEALTH_URL in the deployment config}"
: "\${DEPLOY_BRANCH:=main}"
: "\${PUBLIC_HEALTH_URL:=}"
: "\${REPOSITORY_URL:=https://github.com/JetsamTorrents/Jetsam.git}"

for command in git npm node rsync flock curl systemctl; do
  command -v "$command" >/dev/null 2>&1 || {
    echo "[jetsam-deploy] Required command not found: $command" >&2
    exit 1
  }
done
node -e 'const [major, minor] = process.versions.node.split(".").map(Number); if (major < 22 || (major === 22 && minor < 14)) process.exit(1)' || {
  echo "[jetsam-deploy] Node.js 22.14 or newer is required." >&2
  exit 1
}
if [[ "$(id -u)" -ne 0 ]]; then
  command -v sudo >/dev/null 2>&1 || { echo "[jetsam-deploy] sudo is required to restart the app service." >&2; exit 1; }
fi

LOCK_FILE="\${LOCK_FILE:-$APP_DIR/.deploy.lock}"
DEPLOYED_SHA_FILE="$APP_DIR/.deployed-sha"
log() { printf '[jetsam-deploy] %s\n' "$*"; }
restart_app() {
  if [[ "$(id -u)" -eq 0 ]]; then
    systemctl restart "$APP_SERVICE"
  else
    sudo -n systemctl restart "$APP_SERVICE"
  fi
}

mkdir -p "$(dirname "$REPO_DIR")" "$BACKUP_DIR" "$(dirname "$LOCK_FILE")"
exec 9>"$LOCK_FILE"
flock -n 9 || { log "Another deployment is running; skipping."; exit 0; }

if [[ ! -d "$REPO_DIR/.git" ]]; then
  git clone --branch "$DEPLOY_BRANCH" --single-branch "$REPOSITORY_URL" "$REPO_DIR"
fi
ORIGIN="$(git -C "$REPO_DIR" remote get-url origin)"
if [[ "$ORIGIN" != "$REPOSITORY_URL" ]]; then
  log "Checkout origin does not match REPOSITORY_URL; refusing."
  exit 1
fi

git -C "$REPO_DIR" fetch --prune origin "$DEPLOY_BRANCH"
TARGET="$(git -C "$REPO_DIR" rev-parse "origin/$DEPLOY_BRANCH")"
CURRENT="$(cat "$DEPLOYED_SHA_FILE" 2>/dev/null || true)"
if [[ "$TARGET" == "$CURRENT" ]]; then
  log "Already current at $TARGET"
  exit 0
fi
if [[ -z "$CURRENT" ]] || ! git -C "$REPO_DIR" cat-file -e "$CURRENT^{commit}" 2>/dev/null; then
  log "Cannot verify deployed baseline; refusing automatic deployment."
  exit 1
fi
if ! git -C "$REPO_DIR" merge-base --is-ancestor "$CURRENT" "$TARGET"; then
  log "Remote branch is not a descendant of the deployed revision; refusing."
  exit 1
fi

git -C "$REPO_DIR" checkout -q "$DEPLOY_BRANCH"
git -C "$REPO_DIR" reset --hard "$TARGET"
CHANGED="$(git -C "$REPO_DIR" diff --name-only "$CURRENT" "$TARGET")"
RUNTIME_CHANGED=0
while IFS= read -r path; do
  [[ -z "$path" ]] && continue
  case "$path" in
    frontend/src/*|frontend/public/*|frontend/index.html|frontend/vite.config.*|frontend/package.json|frontend/package-lock.json|server/src/*)
      RUNTIME_CHANGED=1 ;;
    server/package.json|server/package-lock.json)
      log "Backend dependencies changed; use a reviewed dependency rollout."
      exit 1 ;;
    README*|LICENSE*|docs/*|ops/*|.github/*|server/test/*|frontend/.env.example|server/.env.example|api/*|vercel.json|wrangler.jsonc|cloudflare/*|package.json|package-lock.json)
      ;;
    *)
      log "Unsupported deployment path '$path'; refusing partial rollout."
      exit 1 ;;
  esac
done <<< "$CHANGED"

if [[ "$RUNTIME_CHANGED" -eq 0 ]]; then
  printf '%s\n' "$TARGET" > "$DEPLOYED_SHA_FILE.tmp"
  mv -f "$DEPLOYED_SHA_FILE.tmp" "$DEPLOYED_SHA_FILE"
  log "Revision updated; no runtime files changed."
  exit 0
fi

cd "$REPO_DIR/server"
npm ci --no-audit --no-fund
npm run check
npm test
cd "$REPO_DIR/frontend"
npm ci --no-audit --no-fund
npm run build

mkdir -p "$APP_DIR/server/src" "$APP_DIR/frontend/src" "$APP_DIR/frontend/public" "$APP_DIR/frontend/dist"
BACKUP="$BACKUP_DIR/jetsam-$(date -u +%Y%m%dT%H%M%SZ)-$CURRENT"
mkdir -p "$BACKUP"
rsync -a --delete "$APP_DIR/server/src/" "$BACKUP/server-src/"
rsync -a --delete "$APP_DIR/frontend/src/" "$BACKUP/frontend-src/"
rsync -a --delete "$APP_DIR/frontend/public/" "$BACKUP/frontend-public/"
rsync -a --delete "$APP_DIR/frontend/dist/" "$BACKUP/frontend-dist/"
if [[ -f "$APP_DIR/frontend/index.html" ]]; then
  cp -a "$APP_DIR/frontend/index.html" "$BACKUP/frontend-index.html"
  touch "$BACKUP/frontend-index-present"
fi

rollback() {
  local rc=$?
  trap - ERR
  log "Deployment failed; restoring application files."
  rsync -a --delete "$BACKUP/server-src/" "$APP_DIR/server/src/" || true
  rsync -a --delete "$BACKUP/frontend-src/" "$APP_DIR/frontend/src/" || true
  rsync -a --delete "$BACKUP/frontend-public/" "$APP_DIR/frontend/public/" || true
  rsync -a --delete "$BACKUP/frontend-dist/" "$APP_DIR/frontend/dist/" || true
  if [[ -f "$BACKUP/frontend-index-present" ]]; then
    cp -a "$BACKUP/frontend-index.html" "$APP_DIR/frontend/index.html" || true
  else
    rm -f "$APP_DIR/frontend/index.html"
  fi
  restart_app || true
  exit "$rc"
}
trap rollback ERR

rsync -a --delete "$REPO_DIR/server/src/" "$APP_DIR/server/src/"
rsync -a --delete "$REPO_DIR/frontend/src/" "$APP_DIR/frontend/src/"
rsync -a --delete "$REPO_DIR/frontend/public/" "$APP_DIR/frontend/public/"
cp -a "$REPO_DIR/frontend/index.html" "$APP_DIR/frontend/index.html"
rsync -a --delete "$REPO_DIR/frontend/dist/" "$APP_DIR/frontend/dist/"

restart_app
ready=0
for _ in $(seq 1 60); do
  if curl -fsS --max-time 2 "$LOCAL_HEALTH_URL" >/dev/null; then
    ready=1
    break
  fi
  sleep 1
done
[[ "$ready" -eq 1 ]]
if [[ -n "$PUBLIC_HEALTH_URL" ]]; then
  curl -fsS --max-time 15 "$PUBLIC_HEALTH_URL" >/dev/null
fi

printf '%s\n' "$TARGET" > "$DEPLOYED_SHA_FILE.tmp"
mv -f "$DEPLOYED_SHA_FILE.tmp" "$DEPLOYED_SHA_FILE"
trap - ERR
log "Deployed $TARGET successfully."
