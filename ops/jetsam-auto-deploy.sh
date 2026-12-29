#!/usr/bin/env bash
set -Eeuo pipefail

CONFIG_FILE="${JETSAM_DEPLOY_CONFIG:-/etc/jetsam-auto-deploy.conf}"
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

: "${NODE_BIN_DIR:=}"
if [[ -n "$NODE_BIN_DIR" ]]; then
  [[ -d "$NODE_BIN_DIR" ]] || { echo "[jetsam-deploy] NODE_BIN_DIR does not exist: $NODE_BIN_DIR" >&2; exit 1; }
  export PATH="$NODE_BIN_DIR:$PATH"
fi

: "${APP_DIR:?Set APP_DIR in the deployment config}"
: "${REPO_DIR:?Set REPO_DIR in the deployment config}"
: "${BACKUP_DIR:?Set BACKUP_DIR in the deployment config}"
: "${APP_SERVICE:?Set APP_SERVICE in the deployment config}"
: "${APP_USER:=jetsam}"
: "${APP_GROUP:=$APP_USER}"
: "${LOCAL_HEALTH_URL:?Set LOCAL_HEALTH_URL in the deployment config}"
: "${DEPLOY_BRANCH:=main}"
: "${PUBLIC_HEALTH_URL:=}"
: "${PUBLIC_HEALTH_RESOLVE:=}"
: "${REPOSITORY_URL:=https://github.com/JetsamTorrents/Jetsam.git}"

for command in git npm node rsync flock curl systemctl chown; do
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

LOCK_FILE="${LOCK_FILE:-$APP_DIR/.deploy.lock}"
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
DEPENDENCIES_CHANGED=0
while IFS= read -r path; do
  [[ -z "$path" ]] && continue
  case "$path" in
    frontend/src/*|frontend/public/*|frontend/index.html|frontend/vite.config.*|frontend/package.json|frontend/package-lock.json|server/src/*|server/scripts/*|server/vendor/*)
      RUNTIME_CHANGED=1 ;;
    server/package.json|server/package-lock.json)
      RUNTIME_CHANGED=1
      DEPENDENCIES_CHANGED=1 ;;
    README*|CONTRIBUTING.md|LICENSE*|docs/*|ops/*|.github/*|server/test/*|frontend/scripts/*|frontend/.env.example|server/.env.example|api/*|vercel.json|wrangler.jsonc|cloudflare/*|package.json|package-lock.json)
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

umask 022
cd "$REPO_DIR/server"
npm ci --no-audit --no-fund
# npm 11 blocks unreviewed dependency install scripts. Approve only the
# WebRTC native binding used by the stream transport, then build it explicitly.
npm install-scripts approve node-datachannel
npm rebuild node-datachannel
npm run check
npm test
cd "$REPO_DIR/frontend"
npm ci --no-audit --no-fund
npm run build

mkdir -p "$APP_DIR/server/src" "$APP_DIR/server/scripts" "$APP_DIR/frontend/src" "$APP_DIR/frontend/public" "$APP_DIR/frontend/dist"
BACKUP="$BACKUP_DIR/jetsam-$(date -u +%Y%m%dT%H%M%SZ)-$CURRENT"
mkdir -p "$BACKUP" "$APP_DIR/server"
if [[ "$DEPENDENCIES_CHANGED" -eq 1 ]]; then
  if [[ -f "$APP_DIR/server/package.json" ]]; then
    cp -a "$APP_DIR/server/package.json" "$BACKUP/server-package.json"
    touch "$BACKUP/server-package-json-present"
  else
    touch "$BACKUP/server-package-json-absent"
  fi
  if [[ -f "$APP_DIR/server/package-lock.json" ]]; then
    cp -a "$APP_DIR/server/package-lock.json" "$BACKUP/server-package-lock.json"
    touch "$BACKUP/server-package-lock-present"
  else
    touch "$BACKUP/server-package-lock-absent"
  fi
  if [[ -d "$APP_DIR/server/node_modules" ]]; then
    touch "$BACKUP/server-node-modules-present"
  else
    touch "$BACKUP/server-node-modules-absent"
  fi
fi
rsync -a --delete "$APP_DIR/server/src/" "$BACKUP/server-src/"
if [[ -d "$APP_DIR/server/vendor" ]]; then
  rsync -a --delete "$APP_DIR/server/vendor/" "$BACKUP/server-vendor/"
else
  touch "$BACKUP/server-vendor-absent"
fi
if [[ -d "$APP_DIR/server/scripts" ]]; then
  rsync -a --delete "$APP_DIR/server/scripts/" "$BACKUP/server-scripts/"
else
  touch "$BACKUP/server-scripts-absent"
fi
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
  if [[ -f "$BACKUP/server-vendor-absent" ]]; then
    rm -rf "$APP_DIR/server/vendor" || true
  else
    mkdir -p "$APP_DIR/server/vendor"
    rsync -a --delete "$BACKUP/server-vendor/" "$APP_DIR/server/vendor/" || true
  fi
  rsync -a --delete "$BACKUP/frontend-src/" "$APP_DIR/frontend/src/" || true
  rsync -a --delete "$BACKUP/frontend-public/" "$APP_DIR/frontend/public/" || true
  rsync -a --delete "$BACKUP/frontend-dist/" "$APP_DIR/frontend/dist/" || true
  if [[ -f "$BACKUP/frontend-index-present" ]]; then
    cp -a "$BACKUP/frontend-index.html" "$APP_DIR/frontend/index.html" || true
  else
    rm -f "$APP_DIR/frontend/index.html"
  fi
  if [[ "$DEPENDENCIES_CHANGED" -eq 1 ]]; then
    if [[ -d "$BACKUP/server-node_modules" ]]; then
      rm -rf "$APP_DIR/server/node_modules" || true
      mv "$BACKUP/server-node_modules" "$APP_DIR/server/node_modules" || true
    elif [[ -f "$BACKUP/server-node_modules-absent" ]]; then
      rm -rf "$APP_DIR/server/node_modules" || true
    fi
    if [[ -f "$BACKUP/server-package-json-present" ]]; then
      cp -a "$BACKUP/server-package.json" "$APP_DIR/server/package.json" || true
    elif [[ -f "$BACKUP/server-package-json-absent" ]]; then
      rm -f "$APP_DIR/server/package.json" || true
    fi
    if [[ -f "$BACKUP/server-package-lock-present" ]]; then
      cp -a "$BACKUP/server-package-lock.json" "$APP_DIR/server/package-lock.json" || true
    elif [[ -f "$BACKUP/server-package-lock-absent" ]]; then
      rm -f "$APP_DIR/server/package-lock.json" || true
    fi
  fi
  restart_app || true
  exit "$rc"
}
trap rollback ERR

if [[ "$DEPENDENCIES_CHANGED" -eq 1 ]]; then
  # Install and test in the isolated checkout first. Swap the complete
  # node_modules tree only after validation, keeping the previous tree in the
  # deployment backup until the restarted service passes its health check.
  if [[ ! -d "$REPO_DIR/server/node_modules" ]]; then
    log "Staged server node_modules are missing; refusing dependency rollout."
    exit 1
  fi
  if [[ -d "$APP_DIR/server/node_modules" ]]; then
    mv "$APP_DIR/server/node_modules" "$BACKUP/server-node_modules"
  fi
  cp -a "$REPO_DIR/server/package.json" "$APP_DIR/server/package.json"
  cp -a "$REPO_DIR/server/package-lock.json" "$APP_DIR/server/package-lock.json"
  mv "$REPO_DIR/server/node_modules" "$APP_DIR/server/node_modules"
  if [[ "$(id -u)" -eq 0 ]]; then
    chown -R "$APP_USER:$APP_GROUP" "$APP_DIR/server/node_modules"
  else
    sudo -n chown -R "$APP_USER:$APP_GROUP" "$APP_DIR/server/node_modules"
  fi
fi

rsync -a --delete "$REPO_DIR/server/src/" "$APP_DIR/server/src/"
mkdir -p "$APP_DIR/server/vendor"
rsync -a --delete "$REPO_DIR/server/vendor/" "$APP_DIR/server/vendor/"
rsync -a --delete "$REPO_DIR/server/scripts/" "$APP_DIR/server/scripts/"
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
  if [[ -n "$PUBLIC_HEALTH_RESOLVE" ]]; then
    curl -fsS --max-time 15 --resolve "$PUBLIC_HEALTH_RESOLVE" "$PUBLIC_HEALTH_URL" >/dev/null
  else
    curl -fsS --max-time 15 "$PUBLIC_HEALTH_URL" >/dev/null
  fi
fi

printf '%s\n' "$TARGET" > "$DEPLOYED_SHA_FILE.tmp"
mv -f "$DEPLOYED_SHA_FILE.tmp" "$DEPLOYED_SHA_FILE"
trap - ERR
if [[ "$DEPENDENCIES_CHANGED" -eq 1 ]]; then
  rm -rf "$BACKUP/server-node_modules"
fi
log "Deployed $TARGET successfully."
