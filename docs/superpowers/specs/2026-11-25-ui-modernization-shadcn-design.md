# Staff web app modernization with shadcn/ui: design

Date: 2026-11-25. Status: **draft, awaiting approval**.

## 1. Intent

The owner wants the staff web app (and the customer portal it hosts) to look and behave like a professional,
consistent travel-agency CRM that staff use all day, on desktop, tablet and phone. Today every screen is built
with antd plus page-specific CSS; screens drifted apart (each list page hand-rolls its own filters and table), the
inbox still uses emojis, and tables are not designed for phones.

Success: every existing screen rebuilt on one design system, visibly consistent, usable at 375 px, 768 px and
1440 px, with no lost features, no fake data, no backend changes beyond what section 7 names.

## 2. Goals, non-goals, anti-goals

**Goals**
- One design system (tokens, typography, spacing, radius, shadows, icons) built on shadcn/ui + Tailwind CSS.
- Reusable building blocks used by every page (section 5), so pages cannot drift apart again.
- A new app shell: collapsible sidebar with grouped navigation, top bar with notifications and profile menu,
  breadcrumbs, mobile drawer.
- Every existing screen migrated (section 6), plus new screens for APIs that exist but have no UI:
  staff management (users) and airports / destinations.
- Responsive tables everywhere, with search, filters, sorting, pagination, status badges, and loading / empty /
  error states; on phones, rows become cards.
- Emojis replaced by lucide-react icons.

**Non-goals (the owner chose "redesign what exists, plus screens for existing APIs")**
- No dashboard with revenue / booking charts, no reports, no system settings, no departments, no hotel
  reservations, no customer document uploads, no forgot-password-by-email, no staff activity tracking. None of
  these has a backend; they stay out of the menu (no placeholder pages, no dummy data).
- Message templates: the Templates API exists but is not mounted, and customer messages are code-defined, so
  editing templates would change nothing. Left out (builder's call, recorded in section 10).
- Dark mode.

**Anti-goals (failure even if it "works")**
- A screen that loses an action, a permission check, a validation or a confirmation it has today.
- Static mock-ups or invented numbers.
- A long period where the app is broken: every step must leave a working app.
- Mixed half-migrated components inside one page (a page is migrated whole, or not at all).

## 3. Constraints

- Stack stays: React 18, Vite 5, TypeScript, react-router 6, TanStack Query 5, the existing `lib/api.ts`
  client, auth providers, and `lib/permissions.ts` / `lib/workflow.ts` (with their drift tests against the API).
- Backend and APIs unchanged. API error shape `{ error: { code, message, fields } }` is reused for form errors.
- Machine is memory-constrained (the dev API was killed for low memory): keep dev processes to one API and one
  Vite server.
- Coexistence: antd and Tailwind live side by side until the last page is migrated.

## 4. Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| Re-theme antd, add shared antd components | Least work and risk; owner wanted shadcn's look and ownership of components | Not chosen (owner chose shadcn/ui) |
| **shadcn/ui, migrated page by page** | antd and Tailwind coexist for a while; app works after every step; each module verified before the next | **Chosen** |
| shadcn/ui, all at once on a branch | No mixed period, but the app is unusable until everything is rewritten; hard to verify piecemeal | Rejected |

## 5. Design system

**Tokens** (carried over from `theme/tokens.ts`, expressed as shadcn CSS variables):

| Token | Value | Use |
|---|---|---|
| navy | #0B1F3A | sidebar background, headings |
| primary | #123B72 | primary buttons, links, focus ring |
| accent | #F97316 | the single call-to-action per page ("New inquiry", "Record payment") |
| sky | #38BDF8 | highlights on dark surfaces |
| background / surface / border | #F6F8FB / #FFFFFF / #E3E8EF | page, cards, dividers |
| text / muted | #1B2B41 / #64748B | body, secondary text |
| success / warning / danger | #16A34A / #D97706 / #DC2626 | badges, alerts, destructive actions |

- Font: Inter (as today). Scale: 12 / 13 / 14 (body) / 16 / 20 / 24 (page title). Tabular numbers for money.
- Radius 10 px (controls), 14 px (cards). Spacing on a 4 px grid. One shadow level for cards, one for popovers.
- Icons: lucide-react only, 16 px in controls, 18 px in navigation, stroke 2.
- Light theme only. All text meets WCAG AA contrast.

**Building blocks** (`src/components/ui` = shadcn primitives; `src/components/app` = ours):

| Component | Purpose |
|---|---|
| `AppShell` | sidebar (collapsible to icons, grouped: Work / People / Admin), top bar, breadcrumbs, mobile drawer |
| `PageHeader` | title, subtitle, breadcrumbs, action area |
| `DataTable` | TanStack Table; server-side pagination / sort / filters bound to the URL (as today); column visibility; skeleton loading, empty and error states; horizontal scroll inside its card; card layout below `md` |
| `FilterBar` | search (debounced) + select filters + date range + "Clear filters" |
| `StatusBadge` | driven by the existing tables in `lib/workflow.ts` |
| `StatCard` | figures that come from real endpoints only |
| `FormSection` + form fields | react-hook-form + zod; two columns on desktop, one on mobile; required marks; API `fields` errors mapped onto inputs |
| `DatePicker`, `DateTimePicker` | react-day-picker; DD/MM/YYYY, EAT, as `lib/format.ts` |
| `ConfirmDialog` | every destructive or customer-visible action (cancel, refund, reply to customer) |
| `EntitySelect` | searchable async select (customer picker, staff picker), built on Command |
| Toasts | sonner, replacing antd `message` |
| `NotificationsBell` | top bar: unread count and latest items from `GET /notifications`, mark read |

## 6. Screens and migration order

Each step ships working; the browser walkthrough (Playwright against an isolated API + disposable DB) is extended
and re-run after every step at 1440, 768 and 375 px.

| Step | Scope |
|---|---|
| 0 | Tailwind v4 + shadcn/ui installed next to antd (Tailwind preflight off while antd is present), tokens, `@/` alias, building blocks, Storybook-free component check page (dev only) |
| 1 | `AppShell` replaces `AppLayout` for all staff pages (pages inside still antd); notifications bell; profile menu |
| 2 | Login, change password, profile (read-only, from `/auth/me`) |
| 3 | Customers: list, detail with tabs, create / edit form |
| 4 | Inquiries: list, form, detail (options, notes, history, convert) |
| 5 | Sales: list, new sale, detail (payments, passengers, flights, history) |
| 6 | Support cases: list, form, detail (conversation) |
| 7 | Agent inbox (live conversations), emojis removed |
| 8 | Customer portal and Telegram registration page |
| 9 | New: staff management (list, create, edit, activate / deactivate, reset password, role permissions view from `lib/permissions.ts`), for ADMIN (and MANAGER read-only) |
| 10 | New: airports / destinations (list, search, create, edit, activate / deactivate) |
| 11 | Remove antd and its CSS, turn Tailwind preflight on, final full walkthrough and accessibility pass |

## 7. Backend changes

None. Staff and airports use their existing endpoints. If a step finds an API gap that blocks an existing feature,
it stops and asks.

## 8. Testing

- Existing unit tests (permissions, workflow, format, customers helpers) keep passing; new pure helpers get tests.
- Typecheck and production build after every step.
- Playwright walkthrough per module, all roles, three viewport widths; zero console errors and zero failed API
  calls (except the expected pre-login refresh 401).
- Visual check of screenshots for every migrated page.

## 9. Answers found in the project

- Profile page is read-only: there is no "edit my own profile" endpoint; password change already exists.
- Staff management: ADMIN creates / edits / deactivates users and resets passwords (`/users` endpoints);
  MANAGER may only read (`USERS_AUDIT: READ`); other roles do not see the menu item.
- Notifications bell uses the existing staff inbox API (`GET /notifications`, read / read-all), which already
  returns the unread count.
- The agent inbox keeps its live server-sent events stream; only its presentation changes.
- The customer portal uses the same design system and tokens as the staff app.

## 10. Calls made by the builder (owner may overrule)

- Brand colours and font are kept from today's tokens (navy, orange accent, Inter): they already suit a travel
  agency and staff know them.
- Commits are left to the owner (as so far); the builder does not commit unless asked.

- Templates screen left out (it would edit settings that have no effect).
- Customer portal migrated last among existing screens (step 8), because staff use the app daily.
- Sidebar groups: **Work** (Customers, Inquiries, Sales, Support cases, Agent inbox), **People** (Staff),
  **Admin** (Destinations).
- On phones, tables show as cards with the 3–4 most important fields and a menu for actions.
- No new dependencies beyond: tailwindcss, @tailwindcss/vite, shadcn/ui (Radix), @tanstack/react-table,
  react-hook-form, @hookform/resolvers, zod (already in the API), react-day-picker, sonner, cmdk,
  class-variance-authority, clsx, tailwind-merge.
