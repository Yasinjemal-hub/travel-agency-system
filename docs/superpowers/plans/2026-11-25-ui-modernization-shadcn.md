# Staff Web App Modernization (shadcn/ui) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild every screen of `apps/web` on shadcn/ui + Tailwind v4, page by page, with antd removed at the end and no feature lost.

**Architecture:** Tailwind v4 and shadcn/ui are added next to antd (Tailwind preflight off while antd exists). Shared building blocks in `src/components/app` sit on shadcn primitives in `src/components/ui`; each module is then migrated whole, verified by typecheck, unit tests, build and a Playwright walkthrough at three widths, before the next starts.

**Tech Stack:** React 18, Vite 5, TypeScript, react-router 6, TanStack Query 5 (kept); Tailwind CSS v4 (`@tailwindcss/vite`), shadcn/ui (Radix), `@tanstack/react-table`, react-hook-form + `@hookform/resolvers` + zod, react-day-picker, sonner, cmdk, lucide-react (kept), class-variance-authority, clsx, tailwind-merge.

**Spec:** `docs/superpowers/specs/2026-11-25-ui-modernization-shadcn-design.md`

## Global Constraints

- No backend changes. API error shape `{ error: { code, message, fields } }`.
- Keep `lib/api.ts`, `auth/AuthProvider.tsx`, `portal/PortalAuthProvider.tsx`, `lib/permissions.ts`, `lib/workflow.ts`, `lib/format.ts` and their tests; screens call them, never duplicate them.
- Tokens (exact): navy `#0B1F3A`, primary `#123B72`, accent `#F97316`, sky `#38BDF8`, background `#F6F8FB`, surface `#FFFFFF`, border `#E3E8EF`, text `#1B2B41`, muted `#64748B`, success `#16A34A`, warning `#D97706`, danger `#DC2626`. Font Inter. Type scale 12/13/14/16/20/24 px. Radius 10 px controls, 14 px cards. 4 px spacing grid.
- Icons: lucide-react only, 16 px in controls, 18 px in navigation. No emojis anywhere in `src/`.
- Dates shown DD/MM/YYYY, times 24 h, all in EAT (Africa/Addis_Ababa) regardless of the browser's time zone.
- Light theme only. Text contrast WCAG AA.
- Only these new dependencies: tailwindcss, @tailwindcss/vite, shadcn/ui (Radix packages it installs), @tanstack/react-table, react-hook-form, @hookform/resolvers, zod, react-day-picker, sonner, cmdk, class-variance-authority, clsx, tailwind-merge; dev: playwright-core.
- A page is migrated whole: no page mixes antd and shadcn components.
- Out of scope: dashboard charts, reports, settings, departments, hotels, documents, forgot password, activity tracking, message templates, dark mode.
- Do not commit unless the owner asks (owner's standing preference); "Commit" steps below are checkpoints to offer.
- One API process and one Vite process at a time (memory-constrained machine).

## Review Focus

1. **Browser not set to Addis Ababa time:** a time picked as 08:00 must be sent as 05:00Z and shown back as 08:00 → `eatLocalToIso` / `isoToEatParts` tests in Task 2.
2. **Phone width (375 px):** no page may scroll sideways; tables show cards → walkthrough check `scrollWidth <= innerWidth` at 375 px in Task 1, extended by every module task.
3. **Server validation errors:** a 400 with `fields.validationErrors` must appear under the right input, not only as a toast → `applyApiErrors` tests in Task 2.
4. **Double submit on slow networks:** submit buttons disabled while the request is pending → `SubmitButton` test in Task 2; walkthrough double-click check in Task 4.
5. **Coexistence styling bleed:** Tailwind utilities must not change unmigrated antd pages → Task 1 walkthrough screenshots of unmigrated pages compared before and after (pixel diff under 1 %).

---

### Task 1: Tooling, tokens, walkthrough harness

**Files:**
- Modify: `apps/web/package.json`, `apps/web/vite.config.ts`, `apps/web/tsconfig.json`, `apps/web/src/main.tsx`
- Create: `apps/web/components.json`, `apps/web/src/index.css`, `apps/web/src/lib/utils.ts`, `apps/web/src/lib/utils.test.ts`
- Create: `apps/web/e2e/walkthrough.mjs`, `apps/web/e2e/README.md`

**Interfaces:**
- Produces: `cn(...inputs: ClassValue[]): string` in `src/lib/utils.ts`; import alias `@/` → `src/`; CSS variables `--background --foreground --primary --primary-foreground --accent --accent-foreground --muted --muted-foreground --border --input --ring --destructive --success --warning --card --popover --sidebar --sidebar-foreground --radius` in `src/index.css`; `npm run e2e` (env `E2E_WEB`, `E2E_API`, `CHROME_PATH`).

- [ ] **Step 1: Test** `utils.test.ts`: `cn('px-2', 'px-4') === 'px-4'`; `cn('a', false && 'b', 'c') === 'a c'`.
- [ ] **Step 2:** Run `npx vitest run src/lib/utils.test.ts` → FAIL (module not found).
- [ ] **Step 3:** Install Tailwind v4 + `@tailwindcss/vite`; add the plugin and `resolve.alias['@'] = path.resolve(__dirname, 'src')` in `vite.config.ts`; `paths: { "@/*": ["./src/*"] }` in `tsconfig.json`. In `src/index.css` import `tailwindcss/theme.css` and `tailwindcss/utilities.css` only (**no** `preflight.css` while antd exists), define the tokens above as CSS variables plus `@theme inline` mappings. Import it in `main.tsx` before `styles.css`. Run `npx shadcn@latest init` (style new-york, base color slate, CSS variables yes) producing `components.json` and `src/lib/utils.ts`.
- [ ] **Step 4:** Run `npx vitest run` → all pass; `npx tsc --noEmit` → exit 0.
- [ ] **Step 5:** Create `e2e/walkthrough.mjs` from the session walkthrough (seeds four users and a customer through the API; drives Chrome via playwright-core; records console errors and API responses ≥ 400 except `/auth/refresh` 401). Refuse to run unless `E2E_API` is not port 3000 (never the dev database). Add `--width` option (1440 | 768 | 375) and the check `document.documentElement.scrollWidth <= window.innerWidth`. README: start API on :3100 with the bench DB and Vite on :5174 with `VITE_API_PROXY_TARGET`.
- [ ] **Step 6:** Take baseline screenshots of all current pages at 1440 px (`e2e/baseline/`), then re-run after Step 3 and compare. Expected: under 1 % pixel difference per page (Review Focus 5). Expected walkthrough result: 38/38, same as before.
- [ ] **Step 7: Commit checkpoint** "chore(web): add Tailwind v4, shadcn/ui and walkthrough harness".

### Task 2: Shared building blocks

**Files:**
- Create (via `npx shadcn@latest add`): `src/components/ui/{button,input,textarea,label,select,checkbox,badge,card,dialog,alert-dialog,dropdown-menu,popover,command,calendar,table,tabs,tooltip,sheet,separator,skeleton,avatar,form,sonner,scroll-area,pagination}.tsx`
- Create: `src/components/app/{PageHeader,FilterBar,DataTable,StatusBadge,StatCard,FormSection,SubmitButton,ConfirmDialog,AsyncCombobox,DatePicker,DateTimePicker,EmptyState,ErrorState}.tsx`
- Create: `src/lib/errors.ts`, `src/lib/errors.test.ts`, `src/lib/listQuery.ts`, `src/lib/listQuery.test.ts`
- Modify: `src/lib/format.ts`, `src/lib/format.test.ts`
- Create: `src/routes/dev/ComponentsPage.tsx` (dev-only route `/dev/components`, guarded by `import.meta.env.DEV`)

**Interfaces:**
- Produces:
  - `errorText(e: unknown, fallback?: string): string` (moved from `features/shared/common.tsx`, re-exported there until Task 11).
  - `applyApiErrors<T extends FieldValues>(form: UseFormReturn<T>, e: unknown): boolean` — maps each `fields.validationErrors` message to the field named by its first word when that field is registered; returns true if any was mapped.
  - `readListQuery<T>(sp: URLSearchParams, keys: readonly (keyof T)[], numeric?: readonly (keyof T)[]): T` and `writeListQuery(q: Record<string, unknown>): URLSearchParams` (drops `undefined`/`''`).
  - `toSortParam(s: SortingState): string | undefined`, `fromSortParam(sort?: string, fallback?: string): SortingState` in `listQuery.ts`.
  - `eatLocalToIso(date: string /*YYYY-MM-DD*/, time: string /*HH:mm*/): string` and `isoToEatParts(iso: string): { date: string; time: string }` in `format.ts`.
  - `<DataTable<T>>` props: `columns: ColumnDef<T>[]; data: T[] | undefined; total: number; page: number; pageSize: number; sorting: SortingState; onChange(q: { page?: number; pageSize?: number; sort?: string }): void; loading: boolean; error?: unknown; onRetry?: () => void; empty: ReactNode; mobileCard: (row: T) => ReactNode; getRowHref?: (row: T) => string`. Manual pagination/sorting; sizes 10/20/50/100; cards below 768 px; `overflow-x-auto` inside its card on wider screens.
  - `<FilterBar>` props: `search?: { value: string; onChange(v: string): void; placeholder: string }; children: ReactNode; onClear(): void; canClear: boolean` (search debounced 350 ms inside).
  - `<StatusBadge value table={StatusMeta table}>`; tone map from antd colour names (`blue geekblue gold cyan purple green default red orange magenta`) to Tailwind classes.
  - `useConfirm(): (o: { title: string; description?: ReactNode; confirmText: string; destructive?: boolean }) => Promise<boolean>` from `ConfirmDialog.tsx` (provider mounted in `main.tsx`).
  - `<AsyncCombobox value onChange options: {value: string; label: string}[] loading onSearch(term) placeholder emptyText>`.
  - `<DatePicker value?: string /*YYYY-MM-DD*/ onChange(v?: string) disabled?(d: Date): boolean>` and `<DateTimePicker value?: string /*ISO*/ onChange(v?: string)>` using the EAT helpers.
  - `<SubmitButton pending: boolean>` — disabled and showing a spinner while `pending`.
  - `toast` from `sonner` (Toaster mounted in `main.tsx`).

- [ ] **Step 1: Tests** — `errors.test.ts`: `applyApiErrors` with `new ApiError(400,'VALIDATION_ERROR','x',{validationErrors:['origin must be a 3-letter IATA code']})` sets the error on `origin` and returns true; with an unknown field returns false; with a non-ApiError returns false. `listQuery.test.ts`: `toSortParam([{id:'createdAt',desc:true}]) === 'createdAt:desc'`, `fromSortParam('travelDate:asc')` → `[{id:'travelDate',desc:false}]`, `writeListQuery({q:'',page:undefined,status:'NEW'}).toString() === 'status=NEW'`. `format.test.ts`: `eatLocalToIso('2026-12-24','08:00') === '2026-12-24T05:00:00.000Z'`; `isoToEatParts('2026-12-24T21:30:00.000Z')` → `{date:'2026-12-25', time:'00:30'}` (Review Focus 1). A `SubmitButton` render test is not possible in the node test environment; covered by Task 4's walkthrough double-click check.
- [ ] **Step 2:** `npx vitest run src/lib` → FAIL.
- [ ] **Step 3:** Implement the helpers and components above. `/dev/components` renders every block with sample props so it can be screenshotted.
- [ ] **Step 4:** `npx vitest run`, `npx tsc --noEmit`, `npm run build` → pass. Screenshot `/dev/components` at 1440 and 375 px and inspect.
- [ ] **Step 5: Commit checkpoint** "feat(web): shared shadcn building blocks".

### Task 3: App shell and notifications

**Files:**
- Create: `src/components/app/AppShell.tsx`, `src/components/app/NotificationsBell.tsx`, `src/components/app/nav.ts`, `src/components/app/nav.test.ts`
- Modify: `src/App.tsx` (staff routes use `AppShell` instead of `layout/AppLayout`)
- Delete (end of task): `src/layout/AppLayout.tsx`

**Interfaces:**
- Produces: `NAV_GROUPS: { label: 'Work' | 'People' | 'Admin'; items: { to: string; label: string; icon: LucideIcon; area: Area }[] }[]` and `visibleNav(role: Role | undefined): typeof NAV_GROUPS` (drops items the role cannot READ and groups left empty) in `nav.ts`. Work: Customers `/customers`, Inquiries `/inquiries`, Sales `/sales`, Support cases `/support`, Agent inbox `/inbox`. People and Admin stay empty until Task 10 adds Staff and Destinations, so the menu never links to a page that does not exist yet.
- Consumes: `GET /notifications?pageSize=8` → `{ data, total, unreadCount }`; `PATCH /notifications/:id/read`; `PATCH /notifications/read-all`.

- [ ] **Step 1: Test** `nav.test.ts`: every role sees the five Work items in that order; empty groups are not returned; `visibleNav(undefined)` returns `[]`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Build `AppShell`: sidebar (navy) collapsible to icons on desktop (state in `localStorage` key `sidebar-collapsed`), `Sheet` drawer below 1024 px, top bar with `NotificationsBell` (badge = `unreadCount`, list of 8, "Mark all read", click opens related record when `relatedType` is `inquiries|sales|support_cases|customers`) and profile menu (Profile `/profile`, Change password, Sign out). Breadcrumbs stay in `PageHeader`. Pages inside are still antd at this point (allowed: the shell is not a page).
- [ ] **Step 4:** Tests pass; walkthrough 38/38 at 1440 and 375 px; screenshot shell collapsed / expanded / mobile.
- [ ] **Step 5: Commit checkpoint** "feat(web): new app shell with notifications".

### Task 4: Authentication and profile

**Files:** Modify `src/auth/LoginPage.tsx`, `src/auth/ChangePasswordPage.tsx`; Create `src/auth/ProfilePage.tsx`; route `/profile` in `App.tsx`.

**Interfaces:** Consumes `useAuth()` (unchanged), `GET /auth/me`, `POST /auth/change-password`, `applyApiErrors`, `SubmitButton`.

- [ ] **Step 1:** Extend `e2e/walkthrough.mjs`: double-click "Sign in" sends exactly one `POST /auth/login` (Review Focus 4); wrong password shows the API message under the form; change-password rules (letters + numbers, ≥ 8, differs from current) show field errors; `/profile` shows name, email, role.
- [ ] **Step 2:** Run → new checks FAIL.
- [ ] **Step 3:** Rebuild the three pages with react-hook-form + zod (same rules as the API), keeping the "Forgot password?" explanation dialog and the "remember email" checkbox.
- [ ] **Step 4:** Walkthrough passes at 1440 / 768 / 375; unit tests, tsc, build pass.
- [ ] **Step 5: Commit checkpoint** "feat(web): auth pages on shadcn".

### Task 5: Customers

**Files:** Modify every file in `src/features/customers/` and `src/features/customers/profile/` that imports `antd`; keep `api.ts`, `types.ts`, `listParams.ts`, `customerForm.ts`, `timeline.ts`, `paymentSummary.ts` and their tests unchanged.

**Interfaces:** Consumes Task 2 blocks; `CustomerPicker` becomes `CustomerSelect` built on `AsyncCombobox` with the same `pickerParams` (its existing test keeps passing).

- [ ] **Step 1:** Extend the walkthrough: list search, each filter, sort, page size, empty state, row → detail; create customer (duplicate phone warning still shown); edit; detail tabs (overview, travel, records, Telegram, timeline); admin delete with confirmation; deactivate; 375 px shows cards and no sideways scroll.
- [ ] **Step 2:** Run → FAIL (selectors target new components).
- [ ] **Step 3:** Rebuild list, form (sections: Identity, Contact, Passport, Preferences; two columns ≥ 1024 px), detail, tabs and actions on the new blocks.
- [ ] **Step 4:** Walkthrough, unit tests, tsc, build pass; screenshots inspected at three widths.
- [ ] **Step 5: Commit checkpoint** "feat(web): customers on shadcn".

### Task 6: Inquiries

**Files:** Modify `src/features/inquiries/{InquiryListPage,InquiryFormPage,InquiryDetailPage}.tsx` (`api.ts` unchanged).

- [ ] **Step 1:** Keep the existing walkthrough inquiry checks (record, status, add option with total preview, send-options preview, mark sent, convert) and add: follow-up dialog set / clear; manager assign picker lists only sales agents and managers; sales agent sees the ownership notice on someone else's inquiry; 375 px cards.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Rebuild on the new blocks. Option departure/arrival use `DateTimePicker` (EAT). Inquiry rows have a numeric `children` field: give that column an explicit `id` and `accessorFn`, never `accessorKey: 'children'`, and do not use TanStack's `getSubRows`.
- [ ] **Step 4:** Passes as in Task 5.
- [ ] **Step 5: Commit checkpoint** "feat(web): inquiries on shadcn".

### Task 7: Sales

**Files:** Modify `src/features/sales/{SaleListPage,SaleFormPage,SaleDetailPage}.tsx` (`api.ts` unchanged).

- [ ] **Step 1:** Keep sale walkthrough checks (amount due, flights, add passenger incl. duplicate confirmation, record payment, finance confirm, outstanding, partially paid, refund visible, no status menu for finance) and add: reject payment (failed / cancelled with reason); edit sale with stale version message; new direct sale with two flight segments; 375 px.
- [ ] **Step 2–4:** as Task 5.
- [ ] **Step 5: Commit checkpoint** "feat(web): sales on shadcn".

### Task 8: Support cases

**Files:** Modify `src/features/support/{SupportListPage,SupportFormPage,SupportDetailPage}.tsx` (`api.ts` unchanged).

- [ ] **Step 1:** Keep support checks (open case, read-only for sales agent, take case, internal note, confirmed reply, resolution required, resolved) and add: status options needing an owner are disabled when unassigned; open / finished / all filter; 375 px.
- [ ] **Step 2–4:** as Task 5.
- [ ] **Step 5: Commit checkpoint** "feat(web): support cases on shadcn".

### Task 9: Agent inbox, customer portal, Telegram registration

**Files:** Modify `src/features/conversations/ConversationsInboxPage.tsx`, `src/portal/{PortalPages,PortalMessagesPage,RegisterTelegramPage}.tsx`.

- [ ] **Step 1:** Add walkthrough checks: staff inbox lists a conversation started by a portal customer and receives a new message live (server-sent events) without reload; portal login, profile, trips, messages; registration page renders for an invalid token with the API's message; `grep -rP "[\x{1F300}-\x{1FAFF}\x{2600}-\x{27BF}]" src` finds nothing.
- [ ] **Step 2–4:** as Task 5 (portal also at 375 px).
- [ ] **Step 5: Commit checkpoint** "feat(web): inbox and customer portal on shadcn".

### Task 10: New screens — staff and destinations

**Files:**
- Create: `src/features/staff/{api.ts,StaffListPage.tsx,StaffFormPage.tsx,StaffDetailPage.tsx,RolePermissions.tsx}`
- Create: `src/features/destinations/{api.ts,DestinationListPage.tsx,DestinationFormDialog.tsx}`
- Modify: `src/App.tsx` (routes `/staff`, `/staff/new`, `/staff/:id`, `/destinations`), `src/components/app/nav.ts` (People: Staff `/staff`, area `USERS_AUDIT`; Admin: Destinations `/destinations`, area `AIRPORTS`), `src/lib/permissions.ts` (add `AIRPORTS`)

**Interfaces:**
- Staff consumes `GET /users` (`{data,total,page,pageSize}`, no role / active filters: filter client-side over all pages), `POST /users {name,email,temporaryPassword,role}`, `GET /users/:id`, `PATCH /users/:id {name?,email?,role?,isActive?}`, `POST /users/:id/reset-password {temporaryPassword}`. Create / edit / reset / activate only when `can(role,'USERS_AUDIT','CREATE'|'UPDATE')`; MANAGER read-only. `RolePermissions` renders `PERMISSIONS` from `lib/permissions.ts` as a read-only matrix.
- Destinations consumes `GET /airports` (list), `GET /airports/search`, `POST /airports {name,iataCode,icaoCode?,city,country,countryCode?,timezone?,isActive?}`, `PATCH /airports/:id`, `PATCH /airports/:id/status`. Read the list and update DTO shapes from `apps/api/src/modules/airports/dto` before building; create / edit / status only when `can(role,'AIRPORTS','CREATE'|'UPDATE')` (ADMIN today; others read-only).

- [ ] **Step 1: Tests** — `permissions.test.ts` drift test covers `AIRPORTS`; `nav.test.ts`: `visibleNav('SALES_AGENT')` has no `/staff`, `visibleNav('MANAGER')` and `visibleNav('ADMIN')` include `/staff`, every role sees `/destinations`; walkthrough: admin creates a staff member (temporary password), the new user is forced to change it on first login, admin deactivates them and their login is refused, admin resets a password; manager sees staff read-only; sales agent has no Staff menu and `/staff` shows "not allowed"; admin adds a destination with a 3-letter IATA code (lower-case input normalised), duplicate code shows the API error under the field, deactivate / reactivate.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Build the screens on the shared blocks.
- [ ] **Step 4:** Passes as in Task 5.
- [ ] **Step 5: Commit checkpoint** "feat(web): staff and destinations screens".

### Task 11: Remove antd, final pass

**Files:** Modify `package.json` (remove `antd`, `@ant-design/icons`), `src/main.tsx` (remove `ConfigProvider`), `src/index.css` (add `tailwindcss/preflight.css`); delete `src/theme/tokens.ts`, `src/styles.css` (after moving any still-used rules into Tailwind), `src/layout/PageHeader.tsx`, `src/features/shared/common.tsx` (its exports now live in `components/app` and `lib/errors.ts`).

- [ ] **Step 1:** `grep -rn "from 'antd'" src` → no matches; `grep -rn "@ant-design" src` → no matches.
- [ ] **Step 2:** Turn preflight on; full walkthrough at 1440 / 768 / 375 for all roles; screenshots of every page inspected; keyboard-only pass (Tab order, focus ring visible, dialogs trap focus, Escape closes); contrast check of text tokens.
- [ ] **Step 3:** `npx vitest run`, `npx tsc --noEmit`, `npm run build` pass; bundle size reported (before: 1.41 MB JS).
- [ ] **Step 4: Commit checkpoint** "chore(web): remove antd".
