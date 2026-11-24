# Web image: static build served by nginx, which also proxies /api to the API container (same origin, so the
# httpOnly refresh cookie works). Build context: the repository root (see docker-compose.yml).
# NOT YET BUILT OR TESTED: written in Phase 4.8 on a machine without Docker. Build and smoke-test it before relying on it.

FROM node:20-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci --workspace=apps/web --include-workspace-root
COPY apps/web apps/web
RUN npm run build --workspace=apps/web

FROM nginx:1.27-alpine
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
