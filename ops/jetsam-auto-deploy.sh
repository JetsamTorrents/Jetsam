#!/usr/bin/env bash
set -Eeuo pipefail
export PATH="/opt/nvm/versions/node/v26.13.0/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

APP=/opt/jetsam
REPO=/opt/jetsam-deploy/repo
LOCK=/run/lock/jetsam-auto-deploy.lock
BACKUP_ROOT=/var/backups
mkdir -p /opt/jetsam-deploy "$BACKUP_ROOT" /run/lock
exec 9>"$LOCK"
flock -n 9 || exit 0

log() { echo "[jetsam-auto-deploy] $*"; }
rollback() {
  local rc=$?
  if [[ -n "${BACKUP:-}" && -d "$BACKUP" ]]; then
    log "Deployment failed; restoring previous application files."
    [[ -d "$BACKUP/server-src" ]] && rsync -a --delete "$BACKUP/server-src/" "$APP/server/src/"
    [[ -d "$BACKUP/frontend-src" ]] && rsync -a --delete "$BACKUP/frontend-src/" "$APP/frontend/src/"
    [[ -d "$BACKUP/frontend-public" ]] && rsync -a --delete "$BACKUP/frontend-public/" "$APP/frontend/public/"
    [[ -f "$BACKUP/frontend-index.html" ]] && cp -a "$BACKUP/frontend-index.html" "$APP/frontend/index.html"
    [[ -d "$BACKUP/frontend-dist" ]] && rsync -a --delete "$BACKUP/frontend-dist/" "$APP/frontend/dist/"
    systemctl restart jetsam.service || true
  fi
  exit "$rc"
}

if [[ ! -d "$REPO/.git" ]]; then
  git clone --branch main --single-branch https://github.com/JetsamTorrents/Jetsam.git "$REPO"
fi
git -C "$REPO" fetch --prune origin main
TARGET=$(git -C "$REPO" rev-parse origin/main)
CURRENT=$(cat "$APP/.deployed-sha" 2>/dev/null || true)
if [[ "$TARGET" == "$CURRENT" ]]; then
  log "Already current at $TARGET"
  exit 0
fi
if [[ -z "$CURRENT" ]] || ! git -C "$REPO" cat-file -e "$CURRENT^{commit}" 2>/dev/null; then
  log "Cannot verify deployed baseline; refusing automatic deployment."
  exit 1
fi
if ! git -C "$REPO" merge-base --is-ancestor "$CURRENT" "$TARGET"; then
  log "GitHub main is not a descendant of the deployed commit; refusing automatic deployment."
  exit 1
fi

git -C "$REPO" checkout -q main
git -C "$REPO" reset --hard "$TARGET"
CHANGED=$(git -C "$REPO" diff --name-only "$CURRENT" "$TARGET")
while IFS= read -r path; do
  [[ -z "$path" ]] && continue
  case "$path" in
    frontend/src/*|frontend/public/*|frontend/index.html|frontend/vite.config.*|frontend/package.json|frontend/package-lock.json|server/src/*|server/test/*|ops/*|README*|docs/*|.github/*) ;;
    server/package.json|server/package-lock.json)
      log "Server dependency manifest changed; manual dependency rollout required."
      exit 1 ;;
    *)
      log "Unsupported deployment path '$path'; refusing partial rollout."
      exit 1 ;;
  esac
done <<< "$CHANGED"

cd "$REPO/server"
npm ci --no-audit --no-fund
npm run check
npm test
cd "$REPO/frontend"
npm ci --no-audit --no-fund
npm run build

BACKUP="$BACKUP_ROOT/jetsam-auto-deploy-$CURRENT"
mkdir -p "$BACKUP"
rsync -a --delete "$APP/server/src/" "$BACKUP/server-src/"
rsync -a --delete "$APP/frontend/src/" "$BACKUP/frontend-src/"
[[ -d "$APP/frontend/public" ]] && rsync -a --delete "$APP/frontend/public/" "$BACKUP/frontend-public/"
[[ -f "$APP/frontend/index.html" ]] && cp -a "$APP/frontend/index.html" "$BACKUP/frontend-index.html"
rsync -a --delete "$APP/frontend/dist/" "$BACKUP/frontend-dist/"
trap rollback ERR

rsync -a --delete "$REPO/server/src/" "$APP/server/src/"
rsync -a --delete "$REPO/frontend/src/" "$APP/frontend/src/"
if [[ -d "$REPO/frontend/public" ]]; then
  mkdir -p "$APP/frontend/public"
  rsync -a --delete "$REPO/frontend/public/" "$APP/frontend/public/"
fi
cp -a "$REPO/frontend/index.html" "$APP/frontend/index.html"
rsync -a --delete "$REPO/frontend/dist/" "$APP/frontend/dist/"
chown -R root:root "$APP/frontend/dist"
find "$APP/frontend/dist" -type d -exec chmod 755 {} +
find "$APP/frontend/dist" -type f -exec chmod 644 {} +

systemctl restart jetsam.service
ready=0
for _ in $(seq 1 60); do
  if curl -fsS --max-time 2 http://127.0.0.1:8787/api/kids-mode >/dev/null; then ready=1; break; fi
  sleep 1
done
[[ "$ready" == 1 ]]
curl -kfsS --resolve jetsam.of.to:443:127.0.0.1 https://jetsam.of.to/ >/dev/null
printf '%s\n' "$TARGET" > "$APP/.deployed-sha.tmp"
mv -f "$APP/.deployed-sha.tmp" "$APP/.deployed-sha"
trap - ERR
log "Deployed $TARGET successfully."
