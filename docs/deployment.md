# Deployment, operations, backup and recovery

Audience: whoever installs and runs the system. Written in Phase 4.8 (2026-11-24).

> **Status of the container setup:** `apps/api/Dockerfile`, `apps/web/Dockerfile` and `apps/web/nginx.conf` were written
> in Phase 4.8 on a machine without Docker. They have **not been built or run yet**. The web build step they use
> (`npm run build --workspace=apps/web`) was run successfully; the images themselves were not. Do the smoke test in
> step 5 before relying on them.

## 1. What runs

| Service | Image | Port | Notes |
|---|---|---|---|
| `postgres` | postgres:16-alpine | 127.0.0.1:5432 | All business data, the event outbox and pg-boss jobs. |
| `redis` | redis:7-alpine | 127.0.0.1:6379 | Only the staff Telegram / e-mail copy queue (BullMQ). Everything else works without it. |
| `api` | `apps/api/Dockerfile` | 3000 | Runs `prisma migrate deploy`, then the API. Health check: `GET /api/v1/health`. |
| `web` | `apps/web/Dockerfile` | 5173→80 | nginx: static app + proxies `/api/` to `api:3000` (same origin, needed for the refresh cookie). |

## 2. Configuration (environment only, never in files in git)

Required in production (the API refuses to start and names what is missing):

| Variable | How to create it |
|---|---|
| `POSTGRES_PASSWORD` | long random string |
| `JWT_SECRET` | `openssl rand -hex 32` |
| `PASSPORT_ENCRYPTION_KEY`, `PASSPORT_INDEX_KEY` | `openssl rand -base64 32` each. **Back them up separately from the database** (see 6). Losing them makes passport numbers unreadable. |
| `FRONTEND_URL` | the public `https://` address of the web app |
| `TRUST_PROXY` | the number of proxies in front of the API: `2` with a TLS reverse proxy in front of the `web` (nginx) container. Without it every client has nginx's IP and the login rate limit is shared by everyone. |

**Two network rules that go with `TRUST_PROXY` (the compose file does not enforce them yet):**

1. **TLS is required and is not in the stack.** Put a TLS-terminating reverse proxy (Caddy, Traefik, a cloud load
   balancer…) in front of the `web` container. `FRONTEND_URL` must be its `https://` address; cookies are Secure.
2. **Port 3000 must not be reachable from outside.** Compose publishes it on all interfaces (`3000:3000`). A client
   that reaches the API directly can send a forged `X-Forwarded-For` and bypass the per-IP login limit. Block it with
   a firewall, or change the mapping to `127.0.0.1:3000:3000`.

Integrations (all optional):

| Area | Variables | Notes |
|---|---|---|
| Telegram | `TELEGRAM_MODE` (`off`/`polling`/`webhook`), `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_WEBHOOK_URL` | Production: `webhook`. Only **one** process may use `polling` per bot token. |
| E-mail | `EMAIL_PROVIDER=smtp`, `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_SECURE`, `EMAIL_USERNAME`, `EMAIL_PASSWORD`, `EMAIL_FROM`, `EMAIL_FROM_NAME`, `EMAIL_DELIVERY_MODE` (`test`/`live`), `EMAIL_ALLOWED_RECIPIENTS` | `test` sends only to the allowlist. See `docs/email-production-migration.md` before switching to `live`. |
| Queue | `REDIS_URL` | compose sets `redis://redis:6379`. Unset = staff copies are delivered directly from the database. |

## 3. Redis for production

The compose file runs Redis with append-only persistence, bound to localhost and the compose network. Before go-live:

- Set `maxmemory-policy noeviction` (BullMQ requires that jobs are never evicted), e.g. `command: ['redis-server', '--appendonly', 'yes', '--maxmemory-policy', 'noeviction']`.
- If Redis is reachable from anything except the API container, add a password (`--requirepass`) and use `redis://:<password>@redis:6379` in `REDIS_URL`.
- Losing Redis loses no notification: the `user_notifications` rows are the source of truth (transactional outbox) and the relay re-submits due rows. **This recovery path was not tested live in Phase 4.8 (no Redis was available).**

## 4. First install

```bash
export POSTGRES_PASSWORD=... JWT_SECRET=... PASSPORT_ENCRYPTION_KEY=... PASSPORT_INDEX_KEY=... FRONTEND_URL=https://... TRUST_PROXY=2
docker compose up -d --build          # api applies migrations on start
docker compose exec -e SEED_ADMIN_PASSWORD='<choose one>' api npx prisma db seed   # ONCE: creates admin@travelagency.et
```

The seed line is **unverified**: the seed runs `prisma/seed.ts` with `ts-node`, and the runtime image does not copy
`apps/api/tsconfig.json`. If it fails, run the seed once from a development checkout with `DATABASE_URL` pointing at the
production database.

The seed never contains a password (SEC-07). It uses `SEED_ADMIN_PASSWORD` (min 8 characters, letters and numbers); if that is
empty it prints a random temporary password **once** in the seed output. Either way the account is created with
`mustChangePassword`, so the first login forces a new password (USR-02).

## 5. Smoke test after every deployment

```bash
curl -fsS http://localhost:3000/api/v1/health        # {"status":"ok","database":"up",...}
curl -fsS -o /dev/null -w '%{http_code}\n' http://localhost:5173/          # 200
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://localhost:5173/api/v1/integrations/telegram/webhook   # 403
```

Then log in as an administrator and open **Integrations**: `GET /api/v1/integrations/status` (providers, circuit
breakers) and `GET /api/v1/integrations/queues` (waiting / active / failed per job).

## 6. Monitoring

| Check | Where | Alert when |
|---|---|---|
| Liveness + DB | `GET /api/v1/health`; Docker health check | non-200 for 2 minutes |
| Queues | `GET /api/v1/integrations/queues` (ADMIN/MANAGER) | `failed` grows, or `waiting` stays > 0 for > 5 min |
| Failed deliveries | `GET /api/v1/integrations/deliveries/failed` | any new entry (customer message not delivered) |
| Logs | container stdout (structured, secrets redacted) | `ERROR` / `WARN` lines from the delivery and queue services |

## 7. Backup and recovery

**What must be backed up**

1. PostgreSQL (everything that matters is here).
2. The encryption keys `PASSPORT_ENCRYPTION_KEY` / `PASSPORT_INDEX_KEY` (and `PASSPORT_ENCRYPTION_OLD_KEYS` after a rotation). Store them in a password manager or secret store, **not** next to the database dump.
3. The `file_uploads` volume (`UPLOAD_DIR`): tickets, receipts and support files. A database without its files is incomplete.

The `backup` service of `docker-compose.yml` does 1 and 3 every night (`deploy/backup/backup.sh`, 30 days kept). Set
`BACKUP_REMOTE_CMD` so the copies leave the server. `deploy/backup/restore.sh` restores into a separate database.

`audit_logs` is append-only: the database refuses UPDATE and DELETE. Never set `app.allow_audit_maintenance` on a
production database; it exists for disposable test databases.

Redis does not need a backup (see 3).

**Daily database backup** by hand (the `backup` service already does this; keep 30 days, copy off the server):

```bash
docker compose exec -T postgres pg_dump -U postgres -Fc travel_agency_cms > backup-$(date +%F).dump
```

**Restore** (into an empty database; stop the API first so nothing writes during the restore):

```bash
docker compose stop api
docker compose exec -T postgres dropdb -U postgres --if-exists travel_agency_cms_restore
docker compose exec -T postgres createdb -U postgres travel_agency_cms_restore
docker compose exec -T postgres pg_restore -U postgres -d travel_agency_cms_restore < backup-YYYY-MM-DD.dump
# verify the restored copy, then switch DATABASE_URL to it (or rename the databases) and start the API
docker compose start api
```

Test a restore at least once a quarter. A backup that has never been restored is not a backup.

| Restore drill | Dump | Result |
|---|---|---|
| 2026-12-08, test machine (not production) | `db_2026-12-08_1753.dump`, 19 MB | 50,000 customers, 21,900 sales, 10,950 payments, 200,000 notifications restored; checksums of customers, sales and payments equal; migrations up to date; audit guard active |
| 2026-12-31, test machine (not production) | `db_2026-12-31_0956.dump`, 19 MB | 50,000 customers, 21,900 sales, 10,950 payments, 200,000 notifications restored; checksum of sales equal; attachment archive restored unchanged; a 32-day-old backup was removed and a 29-day-old one kept |

**After an outage:** start the stack normally. Committed business events that were not yet processed, and jobs a
crashed worker left half-done, are picked up automatically (measured in Phase 4.8: about 30 s after start-up).
