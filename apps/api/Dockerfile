
# =========================
# BUILDER
# =========================
FROM node:20-alpine AS builder

WORKDIR /app

# Install OpenSSL
RUN apk add --no-cache openssl

# Copy workspace configuration
COPY package*.json ./
COPY apps/api/package*.json ./apps/api/

# Install dependencies FIRST
RUN npm ci --workspace=apps/api

# Copy API source, Prisma schema and migrations
COPY apps/api ./apps/api

# Verify Prisma schema exists
RUN test -f apps/api/prisma/schema.prisma

# Generate Prisma Client AFTER installing dependencies
RUN npm run db:generate --workspace=@travel-agency/api

# Build NestJS application
RUN npm run build --workspace=@travel-agency/api


# =========================
# PRODUCTION RUNNER
# =========================
FROM node:20-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production

# Install OpenSSL
RUN apk add --no-cache openssl

# Copy dependencies and generated Prisma Client
COPY --from=builder /app/node_modules ./node_modules

# Copy API package configuration
COPY --from=builder /app/apps/api/package.json ./apps/api/package.json

# Copy compiled application
COPY --from=builder /app/apps/api/dist ./apps/api/dist

# Copy Prisma schema and migrations
COPY --from=builder /app/apps/api/prisma ./apps/api/prisma

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://localhost:3000/api/v1/health || exit 1

# Apply pending migrations and run the idempotent seed, then start the API
WORKDIR /app/apps/api
CMD ["sh", "-c", "/app/node_modules/.bin/prisma migrate deploy && node dist/prisma/seed.js && exec node --max-old-space-size=512 dist/src/main.js"]
