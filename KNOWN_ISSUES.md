# Known Issues — Travel Agency Management System

1. **Skipped E2E / Database Integration Suites in Default Unit Run**
   - **Scope**: `apps/api` (`npm test`)
   - **Details**: 19 test suites (824 tests) are skipped in the default Jest run when live E2E/DB environment flags are not enabled.
   - **Impact**: Unit and security-spec coverage (73 suites, 1,066 tests) passes; full E2E suite requires a live test database.

2. **ESLint Warnings in `apps/api`**
   - **Scope**: `apps/api` (`npm run lint`)
   - **Details**: 30 non-blocking warnings (unused imports/variables and `@typescript-eslint/ban-types`). 0 errors.
   - **Impact**: None on runtime or build.

3. **Frontend Production Bundle Size Warning**
   - **Scope**: `apps/web` (`npm run build:web`)
   - **Details**: Vite reports `index-*.js` exceeds 500 kB (`1,683.23 kB` / `430.89 kB` gzipped) without code-splitting.
   - **Impact**: Non-blocking; initial page load can be optimized later with dynamic `import()` / `manualChunks`.

4. **No `render.yaml` Blueprint in Repository**
   - **Scope**: Deployment configuration
   - **Details**: Render services must be configured via Render Dashboard using `apps/api/Dockerfile` and `apps/web/Dockerfile` with environment variables set manually.
