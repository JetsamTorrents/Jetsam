# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS frontend-build
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run check:i18n && npm run build

FROM node:22-bookworm AS server-dependencies
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
COPY server/vendor/ip ./vendor/ip
RUN npm ci --omit=dev

FROM node:22-bookworm-slim AS server
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    JETSAM_DATA_DIR=data \
    JETSAM_TMP_DIR=tmp \
    JETSAM_IMG_DIR=imgcache
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates ffmpeg sqlite3 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=server-dependencies --chown=node:node /app/server/node_modules ./server/node_modules
COPY --chown=node:node server ./server
RUN mkdir -p /app/data /app/tmp /app/imgcache \
    && chown -R node:node /app/data /app/tmp /app/imgcache
USER node
WORKDIR /app/server
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "src/index.js"]

FROM nginx:stable-alpine AS web
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=frontend-build /app/frontend/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1
