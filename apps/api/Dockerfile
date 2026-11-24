# API image. Build context: the repository root (see docker-compose.yml).
# NOT YET BUILT OR TESTED: written in Phase 4.8 on a machine without Docker. Build and smoke-test it before relying on it.

FROM node:20-bookworm-slim AS build
# openssl: Prisma engines. python3/make/g++: native modules (bcrypt) when no prebuilt binary matches.
RUN apt-get update && apt-get install -y --no-install-recommends openssl python3 make g++ && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# Every workspace manifest is needed for `npm ci` to match the lockfile; only the API's dependencies are installed.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci --workspace=apps/api --include-workspace-root
COPY apps/api apps/api
RUN npx prisma generate --schema apps/api/prisma/schema.prisma \
 && npm run build --workspace=apps/api

FROM node:20-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    UPLOAD_DIR=/app/uploads
WORKDIR /app
# node_modules is kept whole (dev dependencies included) because `prisma migrate deploy` needs the Prisma CLI at start-up.
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/apps/api/package.json ./apps/api/package.json
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/api/prisma ./apps/api/prisma
RUN mkdir -p /app/uploads && chown -R node:node /app/uploads
USER node
WORKDIR /app/apps/api
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Apply pending migrations (never the seed), then start. A failed migration stops the container instead of serving a stale schema.
CMD ["sh", "-c", "npx prisma migrate deploy && exec node --max-old-space-size=512 dist/src/main"]
