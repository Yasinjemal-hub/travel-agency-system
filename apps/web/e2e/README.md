# Staff app walkthrough

Drives the real staff app in Chrome as five roles (sales agent, finance, support, manager, admin) through the
whole business flow, and checks that no page scrolls sideways at the chosen width.

It writes data, so it runs **only against an isolated API on a disposable database**, never the development API on
port 3000 (the script refuses).

1. API on port 3100 with a disposable database (name containing "bench"), Telegram and e-mail off:
   `PORT=3100 DATABASE_URL=<bench db url> TELEGRAM_MODE=off EMAIL_PROVIDER=off REDIS_URL= node dist/src/main` (in `apps/api`)
2. Web dev server on port 5174 pointing at it: `VITE_API_PROXY_TARGET=http://localhost:3100 npx vite --port 5174` (in `apps/web`)
   On a freshly seeded database, run `node e2e/activate-admin.mjs` once (`SEED_ADMIN_PASSWORD` -> `E2E_ADMIN_PASSWORD`).
3. `npm run e2e -- --width 1440` (also 768 and 375). Screenshots go to `e2e/shots/<width>/`.

Environment: `E2E_WEB`, `E2E_API`, `CHROME_PATH`, `E2E_ADMIN_EMAIL`, `E2E_ADMIN_PASSWORD`, `E2E_DATABASE_URL` (defaults in the script).

Compare two screenshot sets: `node e2e/compare.mjs e2e/baseline e2e/shots/1440 --max 1`.

Note: each run signs in ~20 times; the API allows 30 logins per 5 minutes per address, so wait 5 minutes between runs or restart the test API.
