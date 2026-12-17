# Phase log

One entry per phase. Record only what was actually done and actually run.

---

## Phase 0 — Repository, environments and phase control

**Date:** 19 Oct 2026 · **Status:** Done

**Repository assessment**
- Git repository on `main`, remote `github.com/sakariye110/sogasho-outdoor-sales-audit` (private). Before Phase 0 it held only documents (BRD/SDD/Roadmap v1.4 and archives) and the brand kit — no application code.
- Tools: Git 2.55, Node.js 24.19, npm 11.17. Not installed: Docker, GitHub CLI, Supabase CLI (Supabase CLI runs via `npx` when needed).
- Environments: Supabase project "Outdoor" (staging / development, fake data only). Hosting deferred (T-02). Production database created at Phase 11.

**Done**
- Documents moved to `docs/` (SDD §5.3 layout); brand kit moved to `brand/` (T-09).
- Created `CLAUDE.md`, `README.md`, `.env.example` (names only), this log, `DECISIONS.md` (BRD decisions + T-01…T-09), `docs/04-quality/traceability-matrix.md`.
- Original requirements PDF not provided → `docs/00-source/` is empty. Not blocking.

---

## Phase 1 — Foundation, brand/design system, CI

**Date:** 19 Oct 2026 · **Status:** ✅ Accepted by the owner on 19 Oct 2026 (after sidebar review). Staging deploy item deferred (T-02).

**Scope delivered**
- Next.js 16.4.2 (App Router, Turbopack, Cache Components), React 19.3, TypeScript strict, Tailwind CSS 4, ESLint; npm scripts `dev`, `build`, `lint`, `typecheck`, `test`, `check`, `icons`.
- shadcn/ui (Radix, radix-nova) themed entirely with brand-kit colours (T-01, T-04); light theme only; Signika self-hosted via `next/font/local` (weights 300/400/600/700; `font-medium` replaced with `font-semibold` so only brand weights are used).
- Brand: `src/lib/brand.ts` (palette, theme tokens, status colours, contrast functions) mirrored in `src/app/globals.css`; lowercase semibold titles; `BrandLogo` component (white background, 1.5x clear space, 30 px minimum); decorative triangle-pattern strip in the header.
- App frame: collapsible sidebar (logo; one item per BRD module §6.2–6.16 and §9 — incl. Free-month compensation, Agent performance, Product switch, Refunds, Notifications, Products & prices — shown disabled with their phase number until built; user card placeholder), sticky header, mobile slide-out navigation. `tests/unit/navigation.test.ts` fails if a BRD module has no sidebar item.
- Pages: dashboard placeholder (`/`), brand check (`/design-system`), loading, error, not-found.
- Status badges for Pending / Approved / Rejected / Flagged / Refunded / Active / Expire / On hold.
- Helpers: EAT business month and date formatting (`src/lib/dates.ts`), USD formatting (`src/lib/money.ts`), typed translations over `messages/en.json` (`src/lib/i18n.ts`).
- PWA: `manifest.webmanifest` (192/512 + maskable icon), `favicon.ico` generated from brand icons, shell-only service worker in production (T-08).
- CI: `.github/workflows/ci.yml` — lint, type-check, unit tests, build, gitleaks secret scan on push to `main` and pull requests.

**Explicitly not in scope / not done:** authentication, database tables, business modules, Supabase connection, staging deployment.

**Commands run (19 Oct 2026, local, Windows, Node 24.19)**

| Command | Result |
|---|---|
| `npm run lint` | Pass (0 problems) |
| `npm run typecheck` | Pass |
| `npm run test` | Pass — 3 files, 50 tests (incl. BRD module coverage of the sidebar) |
| `npm run build` | Pass — routes `/`, `/design-system`, `/_not-found`, `/manifest.webmanifest` prerendered |
| `npm run dev` + browser check | Desktop and 375 px mobile: Signika loaded (400/600), titles lowercase, primary button `#047B95` with white text, active nav `#00557C` on `#E2E8ED`, no horizontal scroll on mobile, mobile menu opens with logo and all items, 404 page renders, manifest lists 3 icons, no console errors |

CI has not run yet — it runs on the first push of this commit.

**Acceptance gate**

| Criterion | Result |
|---|---|
| Installs and runs locally with documented commands | ✅ |
| Lint, type-check, tests, build pass | ✅ (locally) |
| CI green | ⏳ after push |
| Staging URL serves the shell | ⏸ Deferred (T-02) — required before Phase 11 |
| PWA installable | ✅ manifest + icons + service worker in place; Lighthouse check needs an HTTPS host (deferred with staging) |
| Brand: logo only on white/black; contrast checks pass | ✅ (`tests/unit/brand.test.ts`) |
| No secrets committed | ✅ `.env.example` has names only; local scan clean |
| No later phase started | ✅ |

**Manual steps for the owner**
1. Review the app: `npm install`, then `npm run dev`, open http://localhost:3000 and http://localhost:3000/design-system.
2. Before Phase 2: create `.env.local` from `.env.example` and fill in the Supabase URL and publishable key yourself.

**Risks / open items**
- Hosting not chosen (T-02): needed before the Hargeisa pilot (Phase 11).
- Open business inputs: D-27 (Phase 18), D-28 retention periods (Phase 20).
- Buttons are 32–36 px high (shadcn defaults); agent mobile screens in Phase 7 will use larger touch targets (≥ 44 px).

**Next prompt (not executed):**
> Proceed with Phase 2 only: database foundation. Follow BRD/SDD v1.4 and CLAUDE.md, inspect first, implement only Phase 2 (conventions, migration workflow with Supabase CLI against the "Outdoor" project, RLS helpers, `activity_log` and `audit_events` insert-only tables with tests), run `npm run check`, update the logs, report the gate and stop.

---

## Phase 2 — Database foundation, activity log and audit event log

**Date:** 19 Oct 2026 · **Status:** ✅ Accepted by the owner on 19 Oct 2026 — CI green (latest run, incl. real-Supabase pgTAP for change history); applied to "Outdoor" via SQL Editor.

**Scope delivered**
- Supabase CLI project (`supabase/config.toml`, project id `sogasho-outdoor`, Postgres 17), migration folder, labelled empty `seed.sql`.
- Migration `20261019120000_foundation.sql`:
  - private schema `app` (not exposed by the API); default EXECUTE removed from PUBLIC;
  - `app.business_month(ts)` (EAT, immutable — ready for generated sale-month columns, D-30);
  - RLS helpers `app.current_user_id()`, `app.is_active_user()`, `app.has_permission(key)`, `app.in_scope(owner, team, city)` — deny-by-default stubs until Phase 4 (T-12);
  - triggers `app.touch_updated()` and `app.prevent_change()`;
  - `app_settings` (read by signed-in users; no writes until Phase 5);
  - `activity_log` and `audit_events`: insert-only by grants **and** triggers (UPDATE/DELETE/TRUNCATE blocked for every role, including the owner); readable only with `audit.read`; written only through `app.log_activity()` / `app.record_audit_event()`, which take the actor from the session.
- Database tests: `tests/db` (PGlite + Supabase shim, T-10) and `supabase/tests/database/foundation.test.sql` (pgTAP on real Supabase in CI).
- CI: new jobs `supabase-db` (apply migrations to real Supabase Postgres + pgTAP) and `migrate-staging` (push to "Outdoor" after green `main`, only once secrets are set — T-11).
- Migration `20261019130000_change_log.sql` (owner request — "everything recorded in Supabase", T-13): `change_log` with automatic before/after history of every insert/update/delete on every business table (trigger `zz_change_log`, helper `app.enable_change_log()`, optional masked columns); append-only; readable only with `audit.read`. Attached to `app_settings`; a test fails if any future table lacks it.
- SQL Editor paste files (T-14): `npm run db:sql-editor` → `supabase/sql-editor/`; each runs all-or-nothing, refuses re-runs and out-of-order runs, and records itself as applied.
- Guide: `docs/06-operations/database.md` (SQL Editor steps first).

**Not in scope / not done:** user, customer, sales or stock tables; settings values (Phase 5); permission model (Phase 4).

**Commands run (19 Oct 2026, local)**

| Command | Result |
|---|---|
| `npm run lint` | Pass |
| `npm run typecheck` | Pass |
| `npm run test` | Pass — 6 files, 86 tests (36 database tests: foundation, change history, SQL Editor files) |
| `npm run build` | Pass |
| Sensitivity probe (temporary test, removed) | With the append-only trigger and grants removed, owner and signed-in updates succeed — confirms the real tests would catch a missing protection |

Not run locally: `supabase db start` / `supabase test db` (needs Docker) — they run in GitHub Actions on push. Migration not yet applied to "Outdoor".

**Acceptance gate**

| Criterion | Result |
|---|---|
| Migrations apply cleanly locally | ✅ PGlite (PostgreSQL 18) |
| Migrations apply cleanly on real Supabase | ✅ CI green for both migrations (owner confirmed) |
| Migrations apply on staging ("Outdoor") | ✅ owner applied both files in the SQL Editor on 19 Oct 2026 ("Run and enable RLS" on the bookkeeping-table prompt); Table Editor shows app_settings, activity_log, audit_events, change_log |
| Every table records before/after history | ✅ `tests/db/change-log.test.ts` coverage test |
| RLS enabled on every created table; denial tests pass | ✅ |
| Insert-only tables reject updates/deletes (all roles incl. owner) | ✅ |
| No service-role key reachable from the browser | ✅ no Supabase client code yet; `SUPABASE_SECRET_KEY` only in `.env.example` as a server-only name |
| Later business tables not built | ✅ |

**Manual steps for the owner** — Supabase "Outdoor" → SQL Editor: paste and run `supabase/sql-editor/20261019120000_foundation.sql`, then `supabase/sql-editor/20261019130000_change_log.sql`; confirm the four tables appear in Table Editor (see `docs/06-operations/database.md`).

**Risks / open items**
- PGlite runs PostgreSQL 18 while Supabase runs 17; the CI `supabase-db` job is the safeguard.
- Supabase Auth currently allows public sign-up by default (`config.toml`); Phase 3 disables it (accounts are created by Super Admin, FR-AUTH-04).

**Next prompt (not executed):**
> Proceed with Phase 3 only: authentication with Telesom OTP. Follow BRD/SDD v1.4 and CLAUDE.md, inspect first, implement only Phase 3, run `npm run check`, update the logs, report the gate and stop.

---

## Phase 3 — Authentication and OTP

**Date:** 20 Oct 2026 · **Status:** ✅ Accepted by the owner on 20 Oct 2026 — owner-tested on "Outdoor" with a real Telesom SMS; CI green (incl. real-Supabase pgTAP).

**Scope delivered (BRD §6.1, FR-AUTH-01…09, FR-NOT-02/04)**
- Migration `20261020090000_auth.sql`:
  - `user_profiles` (temporary/permanent, phone E.164 or email, active, must-change-password, start/end date), created automatically from each Supabase Auth user; read own row only; change history on.
  - Sign-in lockout `auth_lockouts` (identifier stored as SHA-256 only): 5 failures in 15 min → locked 15 min; cleared only by the user's own successful sign-in.
  - SMS OTP `otp_challenges` (hash only; 5 min; single use; 5 tries; 3 sends / 15 min) and `otp_verified_sessions` (bound to the JWT session).
  - `app.is_active_user()` now enforces: active profile, password changed, OTP for agents (T-18) — every RLS policy inherits it.
  - API functions: `auth_lockout_until`, `auth_record_failure`, `auth_record_success`, `my_session_status`, `mark_password_changed`, `verify_otp` (users) and `issue_otp_challenge`, `record_otp_delivery` (server only, T-17).
  - Security events in `activity_log`: `auth.sign_in`, `auth.sign_in_failed`, `auth.locked`, `auth.password_changed`, `auth.otp_issued/sent/send_failed/verified/failed/expired/rate_limited` — no passwords, codes or identifiers.
- App: Supabase server and admin clients; `src/proxy.ts` (session refresh, protected routes, step routing); server actions sign in / verify OTP / resend / change password / sign out; screens `/login`, `/verify`, `/change-password` (brand styled, 44 px touch targets); signed-in name and Sign out in the sidebar.
- Identity: email for staff; phone (any local format) for agents, mapped to an internal Supabase address (T-16). Password rules T-19.
- SMS adapter: `test` (development only — code printed in the `npm run dev` terminal, refused in production) and `telesom` (gateway format per T-20: POST form, MD5 key, EAT date, 10 s timeout, no retry; safe failure note in the server log).
- Script `npm run user:create` (bootstrap Super Admin / test accounts; temporary password printed only in the owner's terminal).
- Supabase local config: public sign-up off, minimum password 8, letters + digits. Guide: `docs/06-operations/auth.md`. Decisions T-15…T-19.

**Not in scope / not done:** roles and Super Admin permissions, deactivation screen and auth-user ban (Phase 4); real Telesom delivery (blocked).

**Commands run (20 Oct 2026, local)**

| Command | Result |
|---|---|
| `npm run lint` | Pass |
| `npm run typecheck` | Pass |
| `npm run test` | Pass — 146 tests (30 new database auth tests, 26 new unit tests) |
| `npm run build` | Pass — `/login`, `/verify`, `/change-password` added; proxy active |
| Browser (no Supabase settings) | Protected pages redirect to `/login`, which explains the missing settings |
| Browser (dummy Supabase settings) | Protected page → 307 to `/login`; login form renders; wrong credentials → generic "Phone/email or password is incorrect."; mobile 375 px: 44 px fields/button, no horizontal scroll; server log shows no password or phone |

**Acceptance gate (UAT-01, 02, 33)**

| Criterion | Result |
|---|---|
| Both sign-in flows work on staging | ✅ owner test on "Outdoor", 20 Oct 2026: staff email sign-in → forced password change → dashboard; agent phone sign-in → password change → SMS code → dashboard |
| OTP delivered by Telesom to a real phone | ✅ delivered to the owner's phone, 20 Oct 2026. First attempt returned "Wrong Hashkey"; message encoding corrected and confirmed live (T-20) |
| Wrong credentials fail generically; lockout and OTP limits enforced | ✅ database tests + browser check |
| Unauthenticated access to protected routes denied | ✅ proxy redirect + RLS gate |
| First-login change enforced | ✅ database tests (`change_password` status blocks RLS until changed) |
| No passwords, OTPs or tokens in logs | ✅ activity_log tests; server log checked; test SMS provider refused in production |

**Manual steps for the owner** — `docs/06-operations/auth.md`: (1) paste `supabase/sql-editor/20261020090000_auth.sql`; (2) Supabase Auth settings (sign-ups off, password 8 + letters/digits); (3) create `.env.local`; (4) `npm run user:create` for yourself and a test agent; (5) run the sign-in tests. For real SMS: add the Telesom values to `.env.local` (auth.md step 6) and sign in as a test agent with your own phone.

**Issues found during owner testing (fixed)**
- Telesom "Wrong Hashkey": the guide's %20 encoding was wrong for this gateway → plain-text message in the key (T-20).
- Next.js dev warning "unstable value Date.now()" in the sidebar user card → `connection()` before the Supabase client.
- After a failed SMS the user stayed on the password page → now continues to the code screen with the reason and "Send a new code".
- PowerShell blocks `npm` scripts on the owner's PC → use `npm.cmd` (documented in auth.md).

**Risks / open items**
- Anyone can trigger a 15-minute lockout of a known phone/email by typing wrong passwords (inherent to lockout; logged as `auth.locked`).
- Internal agent addresses use the domain `phone.outdoor.sogasho.com`; no email is ever sent to them (accounts are created confirmed; password reset by email is not offered).

**Next prompt (not executed):**
> Proceed with Phase 4 only: users, roles, permissions and teams. Follow BRD/SDD v1.4 and CLAUDE.md, inspect first, implement only Phase 4, run `npm run check`, update the logs, report the gate and stop.

---

## Phase 4 — Users, roles, permissions and teams

**Date:** 20–21 Oct 2026 · **Status:** ✅ Accepted by the owner on 21 Oct 2026 — owner-tested on "Outdoor" (users, teams and Team Leaders, deactivate/reactivate, D-31 no branch, D-32 SMS code for staff with a real Telesom SMS); CI green (incl. real-Supabase pgTAP).

**Scope delivered (BRD §4, §6.2 FR-USER-01…10, FR-AUTH-06; SDD §7; D-22, D-29)**
- Migration `20261020150000_access.sql`:
  - `roles` (7 roles of BRD §4), `permissions` (39 keys), `role_permissions` (matrix with scope own/team/city/all, seeded from SDD §7.2), `user_roles` (several roles per user), `teams`, `team_members` (one team per person).
  - `cities` (4) and `branches` (16, BRD §6.2.1) — read-only until Phase 5 (T-21); `user_profiles.city_id`, `branch_id`.
  - Real `app.has_permission`, `app.permission_scope`, `app.in_scope(permission, owner)` (replace the Phase 2 stubs); `user_profiles` readable by owner or within `users.read` scope.
  - Functions (each checks permission in the database): `my_access`, `has_permission`, `admin_update_user`, `admin_set_user_active`, `admin_require_password_change`, `admin_save_team`, `admin_set_role_permission`; one-time `app.bootstrap_super_admin` (SQL Editor only).
  - Safeguards: no self-deactivation, no removing your own Super Admin role, at least one active Super Admin, Super Admin matrix row locked, Team Leader of a team must hold the Team Leader role, branch must belong to the chosen city.
  - Change history on all new tables; admin actions logged in `activity_log` (`users.update`, `users.deactivate/reactivate`, `users.password_reset`, `teams.create/update`, `roles.permission_set`).
- Server actions `src/server/users/actions.ts`: create user (temporary password shown once), edit, deactivate/reactivate (database first, then Supabase Auth ban/unban), reset password, save team, set matrix cell (T-23).
- Screens: **Users** (search, status filter, add/edit dialog, actions menu), **Teams**, **Roles & permissions** (editable matrix); "no access" page for users without permission; brand check page restricted to `settings.manage`.
- Sidebar now permission-driven (`visibleNavigation`); every menu permission key is checked against the database seed by a test.

- **Owner decision D-32 (21 Oct 2026):** every user — agents and staff — gets the SMS code at sign-in. Migration `20261021090000_otp_for_everyone.sql`: OTP required for everyone in `app.is_active_user()` / `my_session_status()`; mobile number for every user (unique per employment type); `admin_set_user_phone` (Users screen, users.manage) and SQL-Editor-only `app.set_user_phone` for the first Super Admin. Users screen: Mobile number field on create and edit (a temporary agent's sign-in follows a changed number). Team dialog explains that only Team Leader-role users can lead a team.
- **Owner correction D-31 (20 Oct 2026):** agents have no home branch (Outdoor Department); branch = money hand-in point chosen per sale; stock flows Central → Team Leader → Agent. Migration `20261020190000_users_no_branch.sql` removes `user_profiles.branch_id` and requires a user's team to be in their city. BRD/SDD/Roadmap updated to v1.5.

**Not in scope:** branch/district maintenance screens and customer-type dropdowns (FR-USER-04, -09 maintenance, -10 → Phase 5).

**BRD check (FR-USER-01…10, FR-AUTH-06)**

| Requirement | Result |
|---|---|
| FR-USER-01 create and maintain accounts | ✅ Users screen (create, edit, reset password) |
| FR-USER-02 roles, permissions, module access | ✅ roles per user, editable matrix, permission-driven menu |
| FR-USER-03 activate / disable | ✅ deactivate / reactivate |
| FR-USER-04 customer types and dropdowns | ➡ Phase 5 (settings) |
| FR-USER-05 enforced on server and database | ✅ every action re-checked in the database; RLS on every table; direct writes denied (tests) |
| FR-USER-06 changes logged | ✅ activity_log + automatic change_log |
| FR-USER-07 teams; agent → city, Team Leader (no branch, D-31) | ✅ Teams screen; user city/team |
| FR-USER-08 employment type, start date, end date | ✅ end date set on deactivation, cleared on reactivation |
| FR-USER-09 16 branches seeded; maintain branches | ✅ seeded (T-21); maintenance ➡ Phase 5 |
| FR-USER-10 districts per city | ➡ Phase 5 |
| FR-AUTH-06 deactivated users blocked, sessions invalidated | ✅ RLS gate denies immediately; Supabase Auth ban blocks sign-in and refresh |

**Commands run (20 Oct 2026, local)**

| Command | Result |
|---|---|
| `npm run lint`, `npm run typecheck` | Pass |
| `npm run test` | Pass — 195 tests (36 new role-boundary database tests; menu-permission tests) |
| `npm run build` | Pass — `/users`, `/users/teams`, `/users/roles` added |

Not yet run: the owner's sign-in test of the new screens on "Outdoor"; CI on GitHub (after upload).

**Acceptance gate (UAT-14, UAT-16 for users)**

| Criterion | Result |
|---|---|
| Allowed/denied tests for every role on user/team actions, via UI and direct API | ✅ database tests for all 7 roles (direct calls); UI hides actions without permission; ⏳ owner UI test |
| Deactivated user loses access immediately | ✅ database test (RLS gate + session status); ⏳ owner test with the test agent |
| Permission matrix editable by Super Admin only | ✅ database tests (other roles refused even by direct call; Super Admin row locked) |

**Manual steps for the owner** — `docs/06-operations/users.md`: paste `supabase/sql-editor/20261020150000_access.sql` (done) and `20261020190000_users_no_branch.sql`; run `select app.bootstrap_super_admin('<your email>')`; run the tests in section 4.

**Risks / open items**
- An existing session of a deactivated user keeps its token until expiry (≤ 1 hour) but every query is denied immediately by RLS; sign-in and refresh are blocked by the Supabase ban.
- Default matrix gives Auditor/Management read access to all users and sales (D-22); review on the Roles screen.

**Next prompt (not executed):**
> Proceed with Phase 5 only: master data and settings. Follow BRD/SDD v1.4 and CLAUDE.md, inspect first, implement only Phase 5, run `npm run check`, update the logs, report the gate and stop.

---

## Phase 5 — Master data and settings

**Date:** 22 Oct 2026 · **Status:** ✅ Accepted by the owner on 22 Oct 2026 — owner-tested on "Outdoor" (both SQL files applied; settings, lists, products, 18 plans and prices; agent sees no Settings/Products); CI green (incl. real-Supabase pgTAP).

**Scope delivered (BRD §6.2 FR-USER-04, 09, 10; §6.3 FR-CONF-01, 03, 05, 07 settings; SDD §8.3, §9; D-04, D-08, D-10, D-18, D-29, D-33)**
- Migration `20261022090000_master_data.sql`:
  - New tables: `districts` (per city, unique name per city, no seed), `customer_types` (`new`, `retention`; fixed codes, editable names), `products` (FTTA, FTTH, FTTB, LTE seeded), `product_prices` (USD, optional city, effective from/to; overlap for the same product and city refused by a trigger), `stock_items` (WIFI_ROUTER, PDCOM, CALIX; serialized), `public_holidays`.
  - `app_settings` values seeded: cutoff day 3, incentive threshold 15, rate 5, temporary base salary 100, target 20, baseline 15, free-month 50, prefixes 063/065 and week start Saturday (D-33), weekend Friday (D-18), OTP on (D-32).
  - Writes only through functions that check `settings.manage` (lists, settings) or `prices.manage` (products, prices), validate and log: `admin_set_setting` (known keys only, per-key checks, baseline < target), `admin_save_branch`, `admin_save_district`, `admin_rename_customer_type`, `admin_save_product` (code fixed after creation), `admin_save_price`, `admin_save_stock_item`, `admin_save_holiday`, `admin_delete_holiday`.
  - `public.price_for(product, city, date)`: the city's own price, else the all-cities price, else none (used by sales in Phase 7 for the price snapshot, FR-CONF-03).
  - RLS: every active user reads the lists (forms need them); no direct insert/update/delete for any API role; change history on every new table.
- Screens: **Settings** (General, Branches, Districts, Lists, Public holidays) and **Products** (products + price list with Current / Upcoming / Ended, "No current price" warning). Shared tab bar `src/components/page-tabs.tsx` (Users tabs use it too). Menu items Settings and Products now active (`COMPLETED_PHASE = 5`).
- Owner input **D-33**: customer mobile prefixes 063 and 065; week starts Saturday.
- Owner input **D-34** (same day, after the first build): products have **plans**. Migration `20261022120000_plans.sql` replaces the product-level `product_prices` (never used) with `plans` (name, speeds, data) and `plan_prices` (recharge + installation fee, effective dates, same in all cities, no overlaps); loads the owner's 18 plans (BRD §6.3.1) effective 22 Oct 2026; functions `admin_save_plan`, `admin_save_plan_price`, `plan_price(plan, date)`. Products screen shows products, plans (current price, speeds, "No current price" warning) and price history.

**Not in scope:** applying the prefixes and the price snapshot to sales (Phase 7); targets per agent (Phase 14); other dropdown lists (refund reasons, stock return reasons, leave types) arrive with their modules.

**BRD check**

| Requirement | Result |
|---|---|
| FR-USER-04 customer types and dropdown options | ✅ customer types renamable (codes fixed); module dropdowns arrive with their phases |
| FR-USER-09 branches seeded; add/rename/deactivate | ✅ Settings → Branches |
| FR-USER-10 districts per city; Area not a list | ✅ Settings → Districts; no areas table |
| FR-CONF-01 products, plans and price list (FTTA, FTTH, FTTB, LTE) | ✅ Products screen; 18 plans loaded (D-34) |
| FR-CONF-03 price stored on each sale | ✅ `plan_price` ready; snapshot stored by sales ➡ Phase 7 |
| FR-CONF-05 plan prices with effective dates, same in all cities (D-34) | ✅ owner's prices loaded; edits by Super Admin; overlap refused |
| FR-CONF-07 target 20 / baseline 15 set by Super Admin | ✅ Settings → General (baseline must stay below target); bands shown ➡ Phases 10/14 |
| FR-LEAVE-07 weekend days and holidays configurable | ✅ settings + Public holidays (used in Phase 17) |
| FR-SALE-04 allowed prefixes configurable | ✅ setting (063, 065); enforced on sales ➡ Phase 7 |
| SDD §9 deactivated values readable on history, rejected for new records | ✅ active flags; new prices refused for inactive products; sales/stock refuse inactive values ➡ Phases 6–7 |

**Commands run (22 Oct 2026, local)**

| Command | Result |
|---|---|
| `npm run check` (lint, typecheck, tests, build) | Pass — 262 tests (new: 55 master-data database tests incl. plans, 4 settings-form and date tests); build adds `/settings`, `/settings/branches`, `/settings/districts`, `/settings/lists`, `/settings/holidays`, `/products` |
| `npm run db:sql-editor` | Generated `supabase/sql-editor/20261022090000_master_data.sql` |

Not yet run: the owner's test of the new screens on "Outdoor" (the browser pane cannot sign in — the SMS code goes to the owner's phone); CI on GitHub (after upload).

**Acceptance gate**

| Criterion | Result |
|---|---|
| Admin can maintain all lists; others denied | ✅ database tests: Super Admin allowed; agent, Finance, deactivated Super Admin and anonymous refused for every function; direct table writes refused even for Super Admin; ⏳ owner UI test |
| Price lookup returns the correct effective price for a date | ✅ database tests for plan prices (boundaries, open-ended, price change, overlaps); seed compared with the owner's sheets |
| Branch seed matches BRD §6.2.1; districts and prices enterable on staging | ✅ test compares the seed with the BRD table; ⏳ owner enters districts and prices on "Outdoor" |

**Manual steps for the owner** — `docs/06-operations/settings.md`: paste `supabase/sql-editor/20261022090000_master_data.sql`, then `20261022120000_plans.sql`; run the tests in section 3.

**Risks / open items**
- Districts must be entered by the business before go-live (D-29); plan prices are loaded (D-34) and must be kept current; Phase 11 readiness checks both.
- Turning **SMS code at sign-in** off disables the code for everyone; it is for emergencies only (e.g. SMS outage).

**Next prompt (not executed):**
> Proceed with Phase 6 only: stock ledger, custody and serials. Follow BRD/SDD v1.5 and CLAUDE.md, inspect first, implement only Phase 6, run `npm run check`, update the logs, report the gate and stop.

---

## Phase 6 — Stock ledger and team custody

**Date:** 22 Oct 2026 · **Status:** ✅ Accepted by the owner on 22 Oct 2026 — owner-tested on "Outdoor" (receive, issue to an Outdoor Supervisor, accept, report); test stock cleared with `supabase/maintenance/reset_stock_test_data.sql`; CI green (incl. real-Supabase pgTAP).

**Owner decisions before building (D-35, 22 Oct 2026):** no serial numbers anywhere — stock is counted by quantity; the Stock Officer sends quantities to each team; the team's Team Leader / Supervisor accepts (Super Admin may accept for them); each sale by the team deducts the items the agent picks from the team's accepted stock; returns are recorded by the Stock Officer only. This replaces D-12 (serial tracking) and the agent-custody level of D-31. BRD/SDD/Roadmap/CLAUDE.md updated (FR-SALE-08, FR-STK-03, 06, 08, 09, 10, FR-REF-08, FR-SW-02, UAT-08, 22, 35; SDD §12 rewritten).

**Scope delivered (BRD §6.12; SDD §12)**
- Migration `20261022150000_stock.sql`:
  - `stock_locations` (Central Store, Central Store — faulty, one per team; created automatically with each team), `stock_movements` (append-only ledger: receipt, transfer_out, transfer_in, issue, return, adjustment), `stock_transfers` + `stock_transfer_lines`, `stock_adjustments`. Stock items set to not serialized.
  - Functions: `stock_receive`, `stock_send`, `stock_accept` (receiving Team Leader or Super Admin), `stock_cancel` (before acceptance, reason), `stock_return` (Stock Officer; to Central or the faulty store; reason codes), `stock_request_adjustment` / `stock_decide_adjustment` (no self-approval), `stock_report(from, to)`; internal `app.issue_stock(seller, lines, ref)` for sales in Phase 7 (not callable through the API).
  - Balances computed from the ledger only; every decrease locks (location, item) and refuses to go below zero; multi-item operations are all-or-nothing.
  - RLS: Stock Officer, Finance, Auditor, Super Admin see all locations; Team Leaders and agents see only their team (`app.can_read_location`); no direct writes for any API role; change history on every new table.
- Screens (**Stock**): Overview (balances, in transit, stock to accept), Issue & receive (receive, issue stock to an Outdoor Supervisor, accept, cancel), Returns & adjustments, Report & history. Menu item enabled (`COMPLETED_PHASE = 6`).
- Owner feedback (22 Oct 2026): stock is issued to the **Outdoor Supervisor** by name ("Issue stock", not "Send to team"); the Supervisor or Super Admin accepts. Migration `20261022170000_stock_supervisors.sql` adds `stock_supervisors()` so the Stock Officer sees Supervisor names without reading the user list (agents see only their own team's Supervisor).

**BRD check (FR-STK-01…10)**

| Requirement | Result |
|---|---|
| FR-STK-01 receipts into Central | ✅ Receive stock |
| FR-STK-02 items WiFi Router, PDCOM, CALIX; names editable | ✅ (names in Settings → Lists, Phase 5) |
| FR-STK-03 sale deducts in the same transaction | ✅ `app.issue_stock` ready and tested; called by sales ➡ Phase 7 |
| FR-STK-04 report: received, transferred, issued, returned, adjusted, balance per item and location | ✅ Report & history |
| FR-STK-05 no negative balance | ✅ enforced in the database with a lock per location and item |
| FR-STK-06 movement records item, quantity, from/to, link, user, time, type | ✅ append-only ledger |
| FR-STK-07 adjustments need reason and Super Admin approval | ✅ no self-approval |
| FR-STK-08 Central → team stock; counts after acceptance | ✅ (D-35) |
| FR-STK-09 counted by quantity, no serials | ✅ (D-35) |
| FR-STK-10 returns by the Stock Officer with a reason | ✅ to Central or the faulty store |

**Commands run (22 Oct 2026, local)**

| Command | Result |
|---|---|
| `npm run check` (lint, typecheck, tests, build) | Pass — 286 tests (24 new stock database tests); build adds `/stock`, `/stock/deliveries`, `/stock/returns`, `/stock/history` |
| `npm run db:sql-editor` | Generated `supabase/sql-editor/20261022150000_stock.sql` |

Not yet run: the owner's test on "Outdoor" (the browser pane cannot sign in — the SMS code goes to the owner's phone); CI on GitHub (after upload).

**Acceptance gate**

| Criterion | Result |
|---|---|
| Movements reconcile to balances | ✅ database test: every report row satisfies closing = opening + in − out and equals the ledger balance |
| Concurrent deductions cannot overdraw | ⚠️ enforced by a transaction lock on (location, item) plus a balance re-check; the PGlite test database has a single connection, so a true two-session race was **not** run — tested as sequential overdraw refusal and all-or-nothing behaviour |
| No negative balances; invalid or unauthorized actions rejected | ✅ database tests for every function and role (Stock Officer, Team Leader of the right/wrong team, agent, Finance, Super Admin, anonymous) |
| Movement history immutable and inspectable | ✅ updates/deletes refused for everyone; History tab |

**Manual steps for the owner** — `docs/06-operations/stock.md`: paste `supabase/sql-editor/20261022150000_stock.sql`, then `20261022170000_stock_supervisors.sql`; give a user the Stock Officer role; run the tests in section 3.

**Risks / open items**
- Without serials, a specific unit cannot be traced to a customer; accountability is per team and item (owner decision D-35).
- A sale by someone who belongs to no team (and leads none) cannot take equipment — every seller must be in a team.

**Next prompt (not executed):**
> Proceed with Phase 7 only: sales registration. Follow BRD/SDD v1.5 and CLAUDE.md, inspect first, implement only Phase 7, run `npm run check`, update the logs, report the gate and stop.

---

## Phase 7 — Sales registration

**Date:** 24–25 Oct 2026 · **Status:** ✅ Accepted by the owner on 25 Oct 2026 — owner-tested on both sites (sales saved as "Waiting for approval", duplicate blocking, own city and districts); both SQL files applied to "Outdoor" and "Outdoor Training"; CI green (incl. real-Supabase pgTAP). Fixes during testing: drafts kept per user and the seller's own city always used (8d86484); seller name shown for any role (4e0a2c4).

**Open for Phase 8:** a Super Admin's own sale needs another Super Admin to approve it (no self-approval) — decide whether Super Admins sell, or a second Super Admin exists.

**Owner decision during testing (D-37, 24 Oct 2026):** every sale — New and Retention — waits for the agent's Team Leader / Outdoor Supervisor (Super Admin fallback, no self-approval); the Supervisor records the equipment at approval (Phase 8), so the agent no longer enters equipment; a rejected New sale releases the customer's numbers; approve or reject only. Migration `20261024120000_sales_all_need_approval.sql` replaces `create_sale` (all sales pending; equipment in the request ignored; no stock moves at registration); the equipment card is removed from the form. BRD FR-SALE-07, 08, FR-STK-03, BR-02, §5, §8.2, UAT-05/06/08/22/36, SDD §10.2–10.3, Roadmap Phase 8 and CLAUDE.md updated.

**Owner decisions before building (D-36, 24 Oct 2026):** Retention name check = close match (rule in DECISIONS, `app.names_match`); months paid 1–12 with amount = recharge × months + installation fee; free month on any plan (2 months, allowed when 2 × recharge ≥ the $50 setting). BRD FR-SALE-01, 12, FR-FREE-02, 04, BR-17 and SDD §10.1–10.2 updated.

**Scope delivered (BRD §6.4 FR-SALE-01…06, 08…20, 22; §6.11 FR-FREE-01…04; §7 duplicate controls; SDD §10.1, 10.2, 10.6, 11.1)**
- Migration `20261024090000_sales.sql`:
  - `customers`, `customer_identifiers` (phone E.164 and 8-digit Index; each value unique for ever — current and former; one current value per kind), `sales` (1 row = 1 unit; agent from the session; `submitted_at` from the database clock; `sale_month` generated from it in EAT; price snapshot from the plan; months paid; free month; amount check constraint; one approved/pending sale per customer per month by partial unique index; unique `client_request_id`), `sale_items` (append-only).
  - `public.create_sale(p)`: permission, idempotency, validation (name, phone + allowed prefixes, 8-digit Index, city default + override only with `sales.override_city`, district of the city, area, branch, plan with a price today, months, free month), identity resolution (New / Retention, close-match names, former numbers), same-month rule, writes in a sub-transaction so a race on a unique index becomes a duplicate result. (As first built, the sale also took equipment from the team stock and New sales were approved at once — changed by D-37: every sale is pending; equipment at approval.) Duplicates write a durable `audit_events` row (DUP_PHONE, DUP_INDEX, IDENTITY_CONFLICT, SAME_MONTH) and return a result instead of raising, so the event survives. Every sale → pending_approval (D-37).
  - `public.change_customer_identifier` (Super Admin, reason, old value kept and reserved).
  - RLS: sales by `sales.read` scope; customers and identifiers by `customers.read` scope (`app.can_read_customer`); no direct writes for any API role; change history on every new table.
- Screens: **Sales** (My Sales with month selector, read-only past months, agent selector for Team Leaders / Super Admin, totals), **New sale** (mobile-first form, no date field, draft autosaved on the device with its request id, month warning for an old draft, price/amount preview; no equipment — D-37), **sale detail**, **Free-month compensation** list, **Customers** (search; Super Admin changes phone / Index). Menu items enabled (`COMPLETED_PHASE = 7`).

**Not in scope:** the approval screen with equipment and the release of rejected numbers (Phase 8, D-37), product switch (Phase 8); Super Admin notifications of duplicates (Phase 9 — the audit events are already durable); payroll-month locking (Phase 16, FR-SALE-21).

**BRD check**

| Requirement | Result |
|---|---|
| FR-SALE-01 form fields | ✅ incl. plan and months paid (D-36) |
| FR-SALE-02 district by city; area free text | ✅ |
| FR-SALE-03 city default, override only Team Leader / Super Admin | ✅ `sales.override_city` |
| FR-SALE-04 phone E.164, prefixes 063/065, unique | ✅ |
| FR-SALE-05 Index exactly 8 digits, unique | ✅ |
| FR-SALE-06 New / Retention | ✅ |
| FR-SALE-07 every sale needs approval (D-37) | ✅ every sale stored as pending; approval screen ➡ Phase 8 |
| FR-SALE-08 equipment recorded by the Supervisor at approval (D-37) | ➡ Phase 8 (stock function `app.issue_stock` ready since Phase 6) |
| FR-SALE-09 agent from session, time, status, history | ✅ approval history ➡ Phase 8 |
| FR-SALE-10 clear messages | ✅ every error and duplicate rule has a message (unit test) |
| FR-SALE-11 New duplicate blocked + durable event | ✅ notification ➡ Phase 9 |
| FR-SALE-12 Retention link / create / conflict | ✅ close-match names (D-36) |
| FR-SALE-13 one non-reversed sale per month | ✅ |
| FR-SALE-14 product + plan, price from catalog | ✅ |
| FR-SALE-15 draft autosave, idempotent | ✅ |
| FR-SALE-16 identity change by Super Admin with reason | ✅ old value reserved |
| FR-SALE-17…19 no date field; server time; after-midnight rule; old-draft warning | ✅ |
| FR-SALE-20 My Sales month selector, past months read-only | ✅ |
| FR-SALE-21 finalized months locked | ➡ Phase 16 |
| FR-SALE-22 branch per sale | ✅ |
| FR-FREE-01…04 | ✅ (D-36) |

**Commands run (24 Oct 2026, local)**

| Command | Result |
|---|---|
| `npm run check` (lint, typecheck, tests, build) | Pass — 331 tests (37 new: sales database tests for every Phase 7 UAT case, name-matching cases, sales messages); build adds `/sales`, `/sales/new`, `/sales/[id]`, `/free-month`, `/customers` |
| `npm run db:sql-editor` | Generated `supabase/sql-editor/20261024090000_sales.sql` and refreshed `supabase/fresh-project/all_changes_in_order.sql` |

Not yet run: the owner's test on "Outdoor" (the browser pane cannot sign in — the SMS code goes to the owner's phone); CI on GitHub (after upload).

**Acceptance gate (UAT-03, 04, 05, 09, 19, 20, 21, 30, 32, 37, 42, 43, 44, 45; UAT-08 and 22 moved to Phase 8 by D-37)**

| Criterion | Result |
|---|---|
| All listed UAT cases pass in automated tests | ✅ each has a database test (UAT-42/43: dates and agent in the request ignored; UAT-44: 31 Oct 23:59 EAT → October, 1 Nov 00:10 → November; UAT-45: no update/delete/insert on sales for any role) |
| Two simultaneous New sales with the same phone → one succeeds, one audit event | ⚠️ enforced by the unique index and the sub-transaction handler that turns the race into a DUP result; a true two-session race was **not** run (the PGlite test database has one connection) |
| Agent ID from the session only | ✅ test sends another agent's id — ignored |
| Free-month sale: flag, revenue, 1 unit | ✅ |
| Past or future date in the request → server time | ✅ |

**Manual steps for the owner** — `docs/06-operations/sales.md`: paste `supabase/sql-editor/20261024090000_sales.sql` (done on both sites) and then `20261024120000_sales_all_need_approval.sql` into **Outdoor** and **Outdoor Training**; rebuild and restart the training site; add districts; run the tests in section 4.

**Risks / open items**
- Super Admin is not yet *notified* of duplicate attempts (Phase 9); the events are recorded and visible in `audit_events`.
- Until Phase 8 is built, sales stay "Waiting for approval" (no approval screen yet) and no equipment is recorded.
- Supervisors will approve roughly 700–900 sales a month; approvals after the payroll cutoff move units to the approval month (D-37).
- The close-match rule may accept two genuinely different people with very similar names on the same phone and Index; phone and Index must still both match.

**Next prompt (not executed):**
> Proceed with Phase 8 only: Retention approval and product switch. Follow BRD/SDD v1.5 and CLAUDE.md, inspect first, implement only Phase 8, run `npm run check`, update the logs, report the gate and stop.

---

## Phase 8 — Sale approval with equipment, product switch, notifications

**Date:** 25 Oct 2026 · **Status:** ✅ Accepted by the owner on 25 Oct 2026 — owner-tested on both sites (approvals with one device by product, Team Leader self-approval of own sales, rejection, switches, notifications); all Phase 8 SQL files applied to "Outdoor" and "Outdoor Training"; CI green (incl. real-Supabase pgTAP).

**Owner decision during testing (D-40, 25 Oct 2026):** Team Leaders approve their own sales with a device from their own team; their own switches (and, Phase 12, refunds) still go to Super Admin. Migration `20261025150000_team_leader_self_approval.sql` (`app.check_decider` allows the leader's own sale; new `app.check_switch_decider` / `app.switch_approvers_for` keep switches strict; approve_switch / reject_switch replaced, D-39 check kept). Accepted risk recorded; a self-approval review is planned for Phase 9.

**Owner decision during testing (D-39, 25 Oct 2026):** exactly one device per approval, by product — FTTA: WiFi Router; FTTH / FTTB: PDCOM or CALIX; LTE: none; switches by the new product. Migration `20261025120000_product_equipment.sql` (`product_equipment`, `app.check_equipment`, approve_sale / approve_switch replaced); the Approvals screen shows only the allowed devices as a single choice. Also during testing: Index and Branch columns and even column spacing on the sales list; Super Admin can reject (cancel) their own sale from Approvals.

**Owner decisions before building (D-38, 25 Oct 2026):** Super Admins do not register sales or switches; product switch goes to the Supervisor like a sale (new equipment recorded at approval); the agent picks the new plan, no payment; From Product must be the customer's current product. Applied with D-37 (every sale waits; equipment at approval; rejected New sale releases numbers; approve or reject only).

**Scope delivered (BRD §6.4 FR-SALE-07/08, §6.10 FR-SW-01…06, §6.16 FR-NOT-03; SDD §10.3, §10.4, §18)**
- Migration `20261025090000_approvals_switches.sql`:
  - `customer_identifiers`: `released_at` / `released_by`; uniqueness now over live (not released) values; `create_sale` (replaced) ignores released numbers and refuses Super Admins; `change_customer_identifier` (replaced) likewise.
  - `approve_sale(id, items)` — Team Leader of the sale's team or Super Admin (`app.check_decider`), never one's own; equipment deducted from the sale's team stock in the same transaction (`app.issue_from_team`), refused if short; `reject_sale(id, reason)` — releases a New customer's identifiers when the customer has no other sale or switch; a Super Admin may cancel their own sale. History in `approvals` (append-only).
  - `product_switches` + `switch_items`; `create_switch` (identity match incl. close-match name, From Product = `app.current_product`, FTTA ↔ FTTH only, new plan, one pending per customer, idempotent; mismatches write a durable `SWITCH_MISMATCH` event), `approve_switch` / `reject_switch` (same approver rules; equipment at approval; stale check).
  - `notifications` (in-app): sale/switch awaiting decision → the team's leader (Super Admin when none or when the seller is the leader); approved/rejected → the agent; stock issued → the receiving Supervisor. `mark_notifications_read`.
  - RLS: switches by `sales.read` scope; approvals follow the sale/switch; notifications only the owner's; no direct writes; change history on every new table.
- Screens: **Approvals** (cards with equipment boxes and team stock available, Approve / Reject with reason), **Product switch** (form + my switches), **Notifications** page and a **bell** with the unread count in the top bar; sale detail shows the decision history; "New sale" hidden for Super Admins. Menu items enabled (`COMPLETED_PHASE = 8`).

**BRD check**

| Requirement | Result |
|---|---|
| FR-SALE-07 every sale approved by the Team Leader / Supervisor; Super Admin fallback; no self-approval | ✅ |
| FR-SALE-08 equipment recorded at approval, deducted from the team stock | ✅ |
| FR-SALE-09 approval history | ✅ `approvals`, shown on the sale |
| FR-STK-03 deduction in the same transaction as the approval | ✅ |
| FR-SW-01…03 switch form, identity match | ✅ (D-38: current product, new plan) |
| FR-SW-04 one linked record; new equipment at approval; old via Stock Officer | ✅ |
| FR-SW-05 FTTA ↔ FTTH only | ✅ |
| FR-SW-06 never a sale | ✅ test: sales count unchanged |
| FR-NOT-03 approvers notified in-app | ✅ (refund approvals arrive with Phase 12; email/duplicate alerts with Phase 9) |

**Commands run (25 Oct 2026, local)**

| Command | Result |
|---|---|
| `npm run check` (lint, typecheck, tests, build) | Pass — 350 tests (20 new: approval, rejection and release, switch, notification database tests; notification texts); build adds `/approvals`, `/switches`, `/notifications` |
| `npm run db:sql-editor` | Generated `supabase/sql-editor/20261025090000_approvals_switches.sql` and refreshed the new-project file |

Not yet run: the owner's test on "Outdoor" (the browser pane cannot sign in); CI on GitHub (after upload).

**Acceptance gate (UAT-06, 08, 12, 22, 34, 35, 36)**

| Criterion | Result |
|---|---|
| Self-approval and cross-team approval denied (UI and API) | ✅ database tests (agent, other team's leader, Team Leader's own sale, anonymous); the Approvals list shows only decidable items |
| Equipment at approval; refused when the team is short (UAT-08, 22) | ✅ |
| Switch identity mismatch rejected; same-product switch blocked (UAT-12) | ✅ incl. durable SWITCH_MISMATCH events |
| Switches excluded from sale counts (UAT-34) | ✅ |
| Rejected New sale: no stock moved; numbers released (UAT-35 as reworded by D-37) | ✅ |

**Manual steps for the owner** — `docs/06-operations/approvals.md`: paste `supabase/sql-editor/20261025090000_approvals_switches.sql` (done on both sites) and then `20261025120000_product_equipment.sql`, then `20261025150000_team_leader_self_approval.sql` into **Outdoor** and **Outdoor Training**; rebuild and restart the training site; run the tests in section 3.

**Risks / open items**
- Sales and switches by sellers without a team can only be decided by Super Admin, and no equipment can be given on them.
- Email copies of notifications, duplicate-attempt alerts and audit cases arrive in Phase 9.
- Team Leaders' own sales are approved without a second person (D-40); add the "self-approved" audit rule in Phase 9.

**Next prompt (not executed):**
> Proceed with Phase 9 only: duplicate detection, audit cases and alerts. Follow BRD/SDD v1.5 and CLAUDE.md, inspect first, implement only Phase 9, run `npm run check`, update the logs, report the gate and stop.

---

## Phase 9 — Duplicate detection, audit cases and alerts

**Date:** 26 Oct 2026 · **Status:** ✅ Accepted by the owner on 28 Oct 2026 — owner-tested on both sites; Phase 9 SQL file applied to "Outdoor" and "Outdoor Training"; CI green (incl. real-Supabase pgTAP) on commit 7e6f4f3. The "email received on staging" item stays open until the email account is set up (R-5); in-app alerts are the main channel (D-41).

**Owner refinements after reviewing the risks (D-41, 26 Oct 2026, before testing):** MULTI_AGENT_ATTEMPT counts New sales and blocked attempts only and holds only the attempting agent; Super Admin identity corrections are IDENTITY_CORRECTED events (no case, no hold); POST_APPROVAL_EDIT only for a change to an approved sale itself; queued emails also sent on any page view (scheduled sender in Phase 11); advisory lock per customer/agent when grouping events. Applied in the same (not yet pasted) migration.

**Owner decisions before building (D-41, 26 Oct 2026):** MULTI_AGENT_ATTEMPT and POST_APPROVAL_EDIT on, BURST off; Team Leaders' self-approved sales (D-40) recorded as SELF_APPROVED events only (no case, no hold); cases changed by Super Admin and the assigned Auditor. Email: the owner has a work address but no control of sogasho.com DNS → provider adapter with Brevo (verified single sender) recommended (T-25).

**Scope delivered (BRD §6.6 / §7 FR-AUD-01…08, FR-NOT-01/05; SDD §11, §17.3, §18)**
- Migration `20261026090000_audit_cases.sql`:
  - `audit_rules` (enable flag, can_disable, opens_case, thresholds; 9 rules seeded); `public.audit_rule_update` (settings.manage, core rules stay on, thresholds checked, logged).
  - `audit_cases` (case number, state, outcome, assignee; identity columns immutable, no delete), `audit_case_links` and `audit_case_history` (append-only); change history on every new table.
  - Automatic grouping (trigger on `audit_events`): same customer — or, without one, same agent — within 30 days joins the open/under-review case, else a new case; links the event, customer, agent and sale. Every active Super Admin (and the assignee) gets an `audit_alert` notification.
  - Rules: MULTI_AGENT_ATTEMPT (New sales + blocked attempts by ≥ N agents in D days, once per window; only the attempting agent linked), BURST (≥ N sales in M minutes, once per window), POST_APPROVAL_EDIT (approved sale itself changed → case), IDENTITY_CORRECTED (identifier replaced or customer renamed after approval → event only), SELF_APPROVED (approval by the seller → event only).
  - Case functions: `audit_case_set_status` (Open → Under Review → Confirmed Issue / False Positive → Resolved; note required; Super Admin or assigned Auditor only), `audit_case_add_note`, `audit_case_assign` (Super Admin; active Auditor / Super Admin; notifies + emails the assignee), `audit_case_create` (Super Admin, optionally about a sale).
  - Effects for Phase 10/16: `app.agent_audit_hold(agent)`, `app.sale_audit_state(sale)` → confirmed_issue / on_hold / null.
  - `email_outbox` (no API access except the server); queued by a trigger from audit notifications, no phone/Index; agents' internal addresses skipped. `email_outbox_summary()` for Super Admin.
  - Notification kinds `audit_alert`, `audit_case_assigned`.
- App: email adapter `src/server/email/provider.ts` (brevo / resend / log) and sender `deliver.ts` (secret key, T-25; run after sales, switches, identifier changes and case actions, and by "Send emails now"). Screens **Audit → Cases / Events / Rules**, case page (rule explanation, attempted values, matching customer, agents with hold flag, linked sales with ineligible/on-hold flag, history, actions), **Open audit case** and audit flag on the sale page, notification texts and links. Menu: `COMPLETED_PHASE = 9`. Training site now passes `PORT=3001` so email links point at it.

**BRD check**

| Requirement | Result |
|---|---|
| FR-AUD-01 duplicate phone / Index never a separate customer | ✅ (Phase 7, unchanged) |
| FR-AUD-02 durable event + Super Admin notified | ✅ in-app; email queued — sends once the email account is set up |
| FR-AUD-03 rule, attempted values, matching record, agent, date/time, case status | ✅ Events tab and case page |
| FR-AUD-04 states Open → Under Review → Confirmed Issue / False Positive → Resolved | ✅ enforced in the database |
| FR-AUD-05 no edit/delete; only state, assignment, notes, with history | ✅ tests incl. the database owner |
| FR-AUD-06 risk indicator; only a reviewer sets Confirmed Issue | ✅ |
| FR-AUD-07 only Super Admin and the assigned Auditor change state | ✅ (unassigned Auditor, agent, Team Leader, anonymous denied) |
| FR-AUD-08 Open / Under Review → hold; Confirmed Issue → ineligible | ✅ flags exposed; applied by eligibility (Phase 10) and payroll (Phase 16) |
| FR-NOT-01/05 Super Admin alerted in-app + email, Auditor on assignment | ✅ in-app; email pending setup |

**Commands run (26 Oct 2026, local)**

| Command | Result |
|---|---|
| `npm run check` (lint, typecheck, tests, build) | Pass — 386 tests (27 new audit database tests; 6 email adapter unit tests); build adds `/audit`, `/audit/events`, `/audit/rules`, `/audit/cases/[id]` |
| `npm run db:sql-editor` | Generated `supabase/sql-editor/20261026090000_audit_cases.sql` and refreshed the new-project file |

Not yet run: the owner's test on "Outdoor" (the browser pane cannot sign in); a real email send (needs the owner's email account); CI on GitHub (after upload).

**Acceptance gate (UAT-03 alert part)**

| Criterion | Result |
|---|---|
| Events link to source records and explain the rule | ✅ database tests (links to event, customer, agent, sale) + rule explanation on screen — owner test pending |
| Cases and history cannot be edited or deleted | ✅ API and database-owner attempts refused (tests) |
| False Positive leaves sales unaffected; Confirmed Issue marks them ineligible | ✅ tests (`app.sale_audit_state`) |
| Email alert received on staging | ⛔ **BLOCKED — awaiting the email account (R-5)**: queue, adapter and sender built and unit-tested |

**Manual steps for the owner** — `docs/06-operations/audit.md`: paste `supabase/sql-editor/20261026090000_audit_cases.sql` into **Outdoor** and **Outdoor Training**; rebuild and restart the training site; set up Brevo (section 2) and put the three EMAIL lines in `.env.local`; run the tests in section 4.

**Risks / open items**
- Without DNS records for sogasho.com, alert emails may land in Spam until IT adds Brevo's records.
- MULTI_AGENT_ATTEMPT is on from the start (D-41); Retention sales are not counted and only the attempting agent is held — a genuine mistaken attempt still holds that agent until the case is reviewed.
- Simultaneous events for one customer are serialised by an advisory lock (worst case before: two cases instead of one); not proven under real parallel sessions, as PGlite has a single connection.
- Emails go out only while the app is running (after actions and page views, or "Send emails now"); the in-app bell is the main alert; a scheduled sender is planned with hosting (Phase 11).

**Next prompt (not executed):**
> Proceed with Phase 10 only: eligibility service and operational dashboard. Follow BRD/SDD v1.5 and CLAUDE.md, inspect first, implement only Phase 10, run `npm run check`, update the logs, report the gate and stop.

---

## Phase 10 — Eligibility service and operational dashboard

**Date:** 3 Nov 2026 · **Status:** ✅ Accepted by the owner on 4 Nov 2026 — owner-tested on both sites; Phase 10 SQL file applied to "Outdoor" and "Outdoor Training"; CI green (incl. real-Supabase pgTAP) on commit a03698c.

**Owner decisions before building (D-42, 30 Oct – 3 Nov 2026):** the owner's dashboard prompt, cards PDF and mock-up were reviewed line by line first. Products FTTA, FTTH, FTTB (the owner's "FTTP") and LTE each separately; no city or branch targets — a city's target is (active Sales Agents + all active Team Leaders) × the target units in Settings until Phase 14; nobody sells outside their own city; Sales Manager = Super Admin; Stock Officer sees the stock part only; main cards Eligible, waiting-for-approval as Submitted; revenue = amount collected; month views use the eligible rule, today / week (from Saturday) / custom range count approved sales by submission date; views under Dashboard in the existing sidebar; agent bands shown now; on-screen reports only; owner's stock cards (received / issued to customers per device). The mock-up guided layout only (brand kit colours and Signika kept; "Think · Do · Share", "illustrative" labels and % change on all-time figures left out).

**Scope delivered (BRD §8.2, §9.1, §9.3; SDD §14.1–14.2; FR-REP-01, 03, 05; FR-CONF-07 display)**
- Migration `20261103090000_dashboard.sql`:
  - `app.eligible_sale_facts()` / `app.eligible_sales(month)` — the one eligible-sale definition (approved, not reversed, not Confirmed issue, a sale; counting month with the payroll cutoff from Settings; `on_hold` from open cases on the sale or its agent). Not callable through the API.
  - `app.dashboard_period` (today, week, month, previous month, year to date, custom ≤ 366 days, EAT), `app.scope_users` (scope from `dashboard.read`, worked out once), filters checked (`FILTER_INVALID`, `PERIOD_INVALID`).
  - Read functions: `dashboard_context`, `dashboard_figures` (buckets overall / month / last_month / period / submitted_month / submitted_period / pending; by city, branch, product, agent), `dashboard_trend`, `dashboard_people`, `dashboard_agents`, `dashboard_sales_list` (drill-down), `dashboard_stock` (received company-wide for stock.read all; issued to customers by location scope and filters), `dashboard_audit` (audit.read).
  - `sales.override_city` removed from Team Leaders; `dashboard.read` removed from Stock Officers; index `sales_status_month_idx`.
- App: views **Sales Overview** (`/`), **Branch Performance**, **Technology Sales**, **Sales Trends**, **Performance Reports**, **Operations** and the drill-down list `/dashboard/sales`; shared filter bar (GET form, shareable links), tabs, "How these figures are counted", freshness time, loading / empty / error states; charts on Recharts 3.10.1 in brand-kit colours (`productColors`, `segmentColors`, `bandColors` in `src/lib/brand.ts`); sidebar group **Dashboard**; `COMPLETED_PHASE = 10`; Stock Officers land on Operations.

**BRD check (§9.1, §9.3)**

| Requirement | Result |
|---|---|
| Daily, month-to-date and overall views | ✅ Today, This week, This month, Previous month, Year to date, Custom range; overall cards |
| Units, units per product, revenue | ✅ Overview + Technology Sales (FTTA, FTTH, FTTB, LTE) |
| Performance by city and branch | ✅ Branch Performance (4 cities × 8 indicators, 16 branches) |
| New and Retention, overall and this month | ✅ |
| Monthly sales and revenue trend | ✅ Sales Trends (12 months) |
| Agent target progress and bands (count and list) | ✅ shown from eligible sales with the Settings target (individual targets: Phase 14) |
| Top product and branch | ✅ quick insights; Best Agent / Hall of Fame / Champion — Phase 19 |
| Audit: duplicate attempts, open cases, cases older than 7 days | ✅ Operations |
| Stock: received, issued, balance and variance by location | ◐ received and issued per device on Operations (owner's cards); balance and variance by location stay on the Stock page (Phase 6 report), linked from Operations |
| Follow-up completion | ⏳ Phase 13 |
| Every figure Submitted or Eligible | ✅ labels + definitions on every view |
| §9.3 filters show period and scope; drill-down; definitions; empty/loading/error; freshness; phone | ✅ (phone layout checked in code — owner test pending) |

**Commands run (3 Nov 2026, local)**

| Command | Result |
|---|---|
| `npm run check` (lint, typecheck, tests, build) | Pass — 427 tests (30 new dashboard database tests, 11 dashboard unit tests); build adds `/dashboard/branches`, `/technology`, `/trends`, `/reports`, `/operations`, `/sales` |
| `npm run db:sql-editor` | Generated `supabase/sql-editor/20261103090000_dashboard.sql` and refreshed the new-project file |
| `npm install --save-exact recharts@3.10.1 react-is@19.3.0` | Added; `npm audit` findings are all in the existing `shadcn` CLI dependencies, none from Recharts |

Not yet run: the owner's test on "Outdoor" (the browser pane needs the owner to sign in, and staging needs the SQL first); CI on GitHub (after upload).

**Acceptance gate**

| Criterion | Result |
|---|---|
| Dashboard totals reconcile with hand-checked fixture data | ✅ database tests: this month / last month / overall, revenue, New + Retention, products and cities add up, branches, agents, filters, periods |
| Each eligibility condition proven by a test | ✅ pending / rejected / reversed out; Confirmed issue out; on hold flagged and counted; cutoff 3rd 23:59:59 vs 4th 00:00 EAT; cutoff day from Settings; switches never in sales |
| Scope: no user sees data outside permission | ✅ database tests: agent own, Team Leader team, Finance / Auditor / Super Admin all, Stock Officer refused, inactive and anonymous refused, internal functions not callable, stock and audit figures by permission — owner UI test pending |

**Manual steps for the owner** — `docs/06-operations/dashboard.md`: paste `supabase/sql-editor/20261103090000_dashboard.sql` into **Outdoor** and **Outdoor Training**; rebuild and restart the training site; restart `npm.cmd run dev`; run the tests in section 4.

**Risks / open items**
- City target uses today's people for the current month; a person who joins or leaves mid-month changes the target at once (individual, dated targets come in Phase 14).
- Branch figures under a city may not add up to the city total (a branch is where money is handed in).
- A month total and a date range over the same days can differ slightly (approvals after month end count by the cutoff rule).
- Trends and rankings look thin until sales build up (no old data, D-21).
- Figures are worked out on every page view (no caching); fine at the expected volume (~150 sales/day), to be checked in the Phase 20 load test.

**Next prompt (not executed):**
> Proceed with Phase 11 only: pilot readiness. Follow BRD/SDD v1.5 and CLAUDE.md, inspect first, implement only Phase 11, run `npm run check`, update the logs, report the gate and stop.

---

## Phase 11 — Pilot readiness

**Date:** 4 Nov 2026 · **Status:** ⛔ **BLOCKED — awaiting D-43** (hosting and the production database). Everything that does not need them is built and tested.

**Owner answers before building (D-43, 4 Nov 2026):** hosting — not decided yet; production database — not decided yet; web address — outdoor.sogasho.com later; support owner — the business owner.

**Scope delivered (Roadmap Phase 11; SDD §19, §26.3; R-10, R-11)**
- Migration `20261104090000_readiness.sql`: `app.readiness_report(city)` — 14 checks (required: products priced, districts, teams, teams with active leader and stock, agents, agents with city and team, Settings values incl. baseline < target, SMS code on, Stock Officer, opening stock received, deliveries accepted, no test data; advice: two Super Admins, every team holds stock); `app.opening_stock_summary()` — per device received, adjustments, Central / teams / faulty, in transit, issued, removed, **difference (must be 0)**; public wrappers (readiness: settings.manage; opening stock: settings.manage or stock.read all).
- App: **Settings → Pilot readiness** (city selector, pass / fail / advice with names of what is missing, opening stock table, server-setting checks that never show values); `GET /api/cron/send-emails` (Bearer `CRON_SECRET`, ≥ 32 characters, constant-time compare) for the 5-minute email sender; `GET /api/health` for uptime monitoring; both excluded from the sign-in proxy. `CRON_SECRET` added to `.env.example`.
- SQL Editor check file `supabase/checks/readiness.sql`.
- Documents: `docs/06-operations/pilot-readiness.md` (checks, opening stock procedure, production database and hosting steps, backups and restore drill, monitoring, go-live sign-off), `docs/06-operations/incident-runbook.md`, `docs/07-training/agent-quick-guide.md`, `docs/07-training/team-leader-guide.md`, `docs/04-quality/pilot-uat.md` (26 scenarios across Phases 3–10).

**Roadmap scope check**

| Item | Result |
|---|---|
| Automated readiness checks (admin page + script) | ✅ page + SQL Editor file (no secret-key script: the SQL Editor runs it with the owner's own access) |
| Production setup by Super Admin (prices, districts, teams, users — R-10) | ✅ checked by the page; ⛔ entry on production waits for the production project |
| Opening stock entered, sent, accepted; reconciliation agrees with the count (R-11) | ✅ reconciliation built and tested; ⛔ on production waits for the project |
| Production environment, secrets, backups + restore drill, monitoring, runbook, support owner | ◐ steps, runbook, health check and support owner done; ⛔ environment, secrets, backups and drill wait for D-43 |
| Scheduled email sender every 5 minutes | ◐ endpoint built and tested; the host's schedule is added with hosting |
| Agent and Team Leader guides | ✅ |
| Pilot UAT across Phases 3–10 | ✅ list ready; ⛔ run on production |

**Commands run (4 Nov 2026, local)**

| Command | Result |
|---|---|
| `npm run check` (lint, typecheck, tests, build) | Pass — 440 tests (8 new readiness database tests, 5 new unit tests for the email sender and server-setting checks); build adds `/settings/readiness`, `/api/cron/send-emails`, `/api/health` |
| `npm run db:sql-editor` | Generated `supabase/sql-editor/20261104090000_readiness.sql` and refreshed the new-project file |
| Browser (dev server, signed out) | `/api/health` → 200 `{"status":"ok"}`; `/api/cron/send-emails` with a wrong secret → 401; `/settings/readiness` → redirect to sign-in |

Not yet run: the readiness page on staging (needs the SQL paste and the owner's sign-in); anything on production.

**Acceptance gate (pilot UAT)**

| Criterion | Result |
|---|---|
| All readiness checks pass in production | ⛔ BLOCKED — no production project yet (D-43); checks proven on test data (fail when unprepared, pass when set up) |
| Opening stock reconciles with the Stock Officer's count | ⛔ BLOCKED — reconciliation proven by tests (receive → send → accept → issue keeps difference 0) |
| Restore drill succeeded | ⛔ BLOCKED — needs a paid production project with backups |
| Business owner signs pilot go-live | ⛔ after the above |
| Owner test on the training site (4 Nov 2026) | ✅ SQL pasted on Outdoor and Outdoor Training; Settings → Pilot readiness: all setup checks pass after one agent was added to a team; opening stock reconciles (difference 0 for WiFi Router, PDCOM, CALIX); server settings fail only where expected for a non-production site |

**Owner accepted Phase 11 as built on 4 Nov 2026 (commit 55e3c73, CI green)**; the production items above stay blocked until D-43 is decided.

**Manual steps for the owner now:** paste `supabase/sql-editor/20261104090000_readiness.sql` into **Outdoor** and **Outdoor Training**; rebuild and restart the training site; open **Settings → Pilot readiness** on staging (most checks will fail there — staging holds test data and no Telesom/https settings; that is expected). **When ready:** choose hosting and the production database, then follow `docs/06-operations/pilot-readiness.md` §4–8.

**Risks / open items**
- The pilot cannot start until hosting and a production database exist (D-43).
- Until the host's schedule exists, emails still go out only while someone uses the app.
- Supabase Free (if chosen) has no automatic backups and pauses idle projects — not suitable for real data.
- Creating the first production account means pointing `.env.local` at production briefly; switch it back to staging straight after.

**Next prompt (not executed):** once the gate is passed and the pilot has started —
> Proceed with Phase 12 only: refunds. Follow BRD/SDD v1.5 and CLAUDE.md, inspect first, implement only Phase 12, run `npm run check`, update the logs, report the gate and stop.

---

## Phase 12 — Refunds

**Date:** 7 Nov 2026 · **Status:** ✅ **PASSED — accepted by the owner on 14 Nov 2026 (commit 7ee82b0, CI green)** (no open business decision). The repository moved to github.com/sakariyeqaalib001-alt/Outdoor- on 14 Nov 2026 after the owner lost access to the previous GitHub account. Started at the owner's request ("START PHASE 12") before the Hargeisa pilot began — hosting and the production database (D-43) are still open.

**Scope delivered (Roadmap Phase 12; BRD §6.5, BR-03; SDD §10.5; T-28)**
- Migration `20261107090000_refunds.sql`: `refunds` (one pending or approved per sale; snapshot of customer name, product, branch, amount collected — no phone or Index; decided rows cannot change; RLS: requester, sale agent in scope, Team Leader of the team, `sales.read` holders, Super Admin); `payroll_pending_adjustments` (append-only, Finance / Super Admin read); `public.create_refund` (refunds.submit in scope, approved sales only, amount > 0 and ≤ collected, five reasons with Other note, idempotent); `public.decide_refund` (Super Admin only, never their own request or sale; reject needs a reason and changes nothing; approve sets the sale to `reversed`, records the counting month and payroll effect, writes a pending adjustment when the month is finalized via `app.month_finalized`, false until Phase 16); `public.refund_record_return`, `public.refunds_to_collect`, `public.refund_equipment` (devices back to Central / faulty store, linked to the refund); notifications refund_pending / approved / rejected / return; audit rule **HIGH_REFUND_RATE** (off; thresholds percent / refunds / days, editable in Audit → Rules).
- Phase 11 fix: opening-stock reconciliation nets devices returned by customers from "issued" (the Difference stayed 0 only without customer returns).
- App: **Refunds** page (waiting list with Approve / Reject for Super Admin; decided list with decision, payroll effect and devices returned); **Request refund** on the sale page with the refund history; **refunds: devices to collect** on Stock → Returns (Stock Officer); waiting-refunds link on Approvals; menu item enabled (`COMPLETED_PHASE = 12`).
- Documents: `docs/06-operations/refunds.md`; refund sections in the agent and Team Leader guides; T-28; BRD / SDD change history, SDD §8.3 and §10.5; roadmap status; traceability.

**Commands run**
| Command | Result |
|---|---|
| `npx vitest run tests/db/refunds.test.ts` | 17 passed |
| `npm run db:sql-editor` | `supabase/sql-editor/20261107090000_refunds.sql` and the fresh-project file written |
| `npm run check` | lint clean, typecheck clean, **26 files / 463 tests passed**, build OK (`/refunds` added) |
| Browser (signed out) | `/refunds` redirects to sign-in; no server errors |

**Acceptance gate (UAT-07, 17)**
| Criterion | Result |
|---|---|
| Only Super Admin approves; rejected refunds change nothing | ✅ tests: agent, Team Leader, Stock Officer, Finance refused; requester Super Admin refused (SELF_APPROVAL); rejection leaves the sale approved, eligible and stock untouched |
| Approved refunds remove the sale from eligible sales for unfinalized months | ✅ tests: sale `reversed`, gone from `app.eligible_sales`, payroll effect "excluded"; finalized month → pending adjustment (−1 unit, −amount) |
| Original sale and stock history preserved | ✅ tests: sale row, its approval and its stock issue remain; refund rows cannot be edited or deleted |
| Owner test on staging and training | ✅ owner confirmed, 14 Nov 2026 |

**Changes during owner testing (10 Nov 2026, no database change)**
- Refunds page: a how-to line with a link to Sales for people who can request refunds.
- Stock → Report & history redesigned at the owner's request (FR-STK-04 unchanged in content): summary by item (start, received from supplier, returned by customers, given to customers, adjustments, end, issued to Supervisors), separate **received** and **issued** lists, stock by location, and the movement history folded underneath. `npm run check` re-run 14 Nov: 26 files / 463 tests passed, build OK; checked in the browser as Super Admin on both sites.

**Manual steps for the owner:** paste `supabase/sql-editor/20261107090000_refunds.sql` into **Outdoor** and **Outdoor Training**; rebuild and restart the training site; test as in the gate report.

**Risks / open items**
- With only one Super Admin, a refund that Super Admin requests cannot be decided — let the agent or Team Leader request it, or add a second Super Admin (readiness advice).
- An approved refund reverses the whole sale even for a partial amount (SDD §10.5); partial-amount accounting would need a business decision.
- Pay corrections for finalized months are recorded now but only applied when payroll exists (Phase 16).
- HIGH_REFUND_RATE looks at agents only; refund rate by product, branch or reason (BRD §7) is reporting work (Phase 15).

**Next prompt (not executed):**
> Proceed with Phase 13 only: customer follow-up. Follow BRD/SDD v1.5 and CLAUDE.md, inspect first, implement only Phase 13, run `npm run check`, update the logs, report the gate and stop.

---

## Visual redesign (between Phase 12 and Phase 13) — 14 Nov 2026

Not a roadmap phase. Owner request: make the layout look professional; functionality (front and back) and the brand guide are locked. See T-29.

- **Changed:** `src/app/globals.css`, `src/lib/brand.ts` (`--background` white, radius 6 px), shared components in `src/components/ui` (button, input, label, native-select, badge, card, table, dialog), `src/components/layout` (header, sidebar menu), `src/components/dashboard` (frame, parts, charts), `src/components/status-badge.tsx`, `access-denied.tsx`, and class names only on the pages under `src/app`.
- **Not changed:** `src/server`, `supabase`, `tests`, `messages` — no behaviour, text, permission or database change. No SQL to paste.
- **Check:** `npm run check` passed (lint, typecheck, 463 tests, build). Training site rebuilt. Reviewed by the owner on both sites.
- **Skipped (would need more than styling):** table headers that stay in view while scrolling; breadcrumbs in the top bar.
- **Side menu colour (owner, 14 Nov 2026):** the menu is brand green 900 `#00557C` with white text; hover and the open page use green 700 `#047B95` with a green 300 marker; the logo keeps its white block (logo rule). Colour tokens only (`globals.css`, `brand.ts`, menu components); `npm run check` passed (464 tests).

---

## Phase 13 — Customer follow-up

**Date:** 3 Dec 2026 · **Status:** ✅ **PASSED — accepted by the owner on 4 Dec 2026 (commit 936ffc9, CI green).** No business decision blocks the phase; points to confirm are listed under Risks.

**Scope delivered (Roadmap Phase 13; BRD §6.7 FR-FUP-01…07, FR-REP-02, D-17; SDD §13, §11.2; T-30)**
- Migration `20261203090000_follow_up.sql`: `follow_ups` (one per customer per due month, `unique(customer_id, due_month)`; outcome active / expire / not_reached with completed_by / completed_at and a note; the item itself can never be edited, deleted or have its outcome cleared; RLS: direct reads only within `sales.read` scope; change history on); `app.generate_follow_ups(month)` / `app.generate_due_follow_ups()` (approved sales of month M → due M+1, ON CONFLICT DO NOTHING); `public.follow_ups_refresh()` (any active user; logged when it creates items); `public.follow_up_list(month)` and `public.follow_up_overdue()` (followup.read; only name, Index, phone, branch, city, type and the outcome fields; Not Reviewed derived); `public.record_follow_up` (followup.update; changes logged as `followup.change`, late ones flagged); `public.dashboard_follow_up` (dashboard.read scope and filters); audit rule **FOLLOWUP_SKEW** (off; percent 80, completed 10; editable in Audit → Rules).
- App: **Follow-up** menu item enabled (`COMPLETED_PHASE = 13`) with **Due list** (month and Still to do / Done / All, totals with completion rate, Record / Change dialog) and **Overdue (Not Reviewed)**; **customer follow-up** section on Dashboard → Operations (due, Active, Expire, Not Reached, no outcome yet, completion rate).
- Documents: `docs/06-operations/follow-up.md`, `docs/07-training/follow-up-guide.md`, T-30, roadmap status, traceability, README.

**Commands run (3 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run tests/db/follow-up.test.ts` | 23 passed |
| `npm run db:sql-editor` | `supabase/sql-editor/20261203090000_follow_up.sql` and the fresh-project file written |
| `npm run check` | lint clean, typecheck clean, **28 files / 491 tests passed** (23 database + 5 unit tests new), build OK (`/follow-up`, `/follow-up/overdue` added) |
| Browser | Not checked: the new SQL must be pasted into Supabase first |

**Acceptance gate (UAT-13, 24)**
| Criterion | Result |
|---|---|
| Job idempotent | ✅ tests: repeated refresh and repeated monthly generation create nothing new; the database refuses a second item for the same customer and month; a late-approved sale joins on the next run |
| Outcomes attributable | ✅ tests: outcome, user and time stored; a change keeps the previous outcome in the activity log and the before/after history; agents, Team Leaders, Stock Officer and Finance cannot record; nobody writes the table directly |
| Follow-up users cannot see other fields | ✅ tests: the list returns exactly name, Index, phone, branch, city, type and the outcome fields; the Follow-up Team reads 0 rows from `follow_ups`, `sales`, `customers`, `customer_identifiers`, `sale_items` |
| Not Reviewed on the overdue list after the month (UAT-24) | ✅ tests: no outcome after the due month → state Not Reviewed, on the overdue list; recorded late → leaves the list, logged as late |
| Reports/dashboard update (UAT-13) | ✅ tests: dashboard counts match the items; follow the caller's scope and filters; last month's open items count as Not Reviewed |
| Owner test on staging and training | ✅ owner tested 3–4 Dec 2026 (recorded, changed, overdue list; changes D-44) |

**Changes during owner testing (3 Dec 2026, D-44)**
- Due list: **All months** choice (with a Follow-up month column); month and Show apply as soon as they change; a **Sold in** column on both lists. Migration `20261203120000_follow_up_all_months.sql` (the list functions return `sale_month`; `follow_up_list(null)` = all months).
- Overdue tab: "1 customer" wording; a line saying recorded customers move to the Due list for their month.

**Manual steps for the owner:** paste `supabase/sql-editor/20261203090000_follow_up.sql` (done 3 Dec) and `supabase/sql-editor/20261203120000_follow_up_all_months.sql` into **Outdoor** and **Outdoor Training**; rebuild and restart the training site; give a test user the **Follow-up Team** role and try the Due list and Record; open Dashboard → Operations as Super Admin.

**Risks / points to confirm**
- Late recording: an item still empty after its month stays on the overdue list, but the Follow-up Team may still record it (marked late). If late outcomes should be refused, that is a business decision.
- Only sales still *approved* when the list is made create an item; a sale refunded before then gets no follow-up.
- The Follow-up Team sees every city's due list (matrix default `followup.read: all`). Super Admin can narrow it in Users → Roles if each city has its own team.
- The list is made when the screens open, not by a scheduler (D-43). The optional pg_cron line in `follow-up.md` adds a nightly run.

**Next prompt (not executed):**
> Proceed with Phase 14 only: targets and KPIs. Follow BRD/SDD v1.5 and CLAUDE.md, inspect first, implement only Phase 14, run `npm run check`, update the logs, report the gate and stop.

---

## Security upgrade (between Phase 13 and Phase 14) — 4 Dec 2026

Not a roadmap phase. The build warned that Next.js 16.4.2 had known security advisories (moderate; fixed in 16.5.0). The owner approved the upgrade.

- `next` and `eslint-config-next` 16.4.2 → **16.5.0** (exact versions).
- `npm audit fix` (no forced or major upgrades) cleared the other findings, all in development tools pulled in by the `shadcn` CLI and ESLint (cross-spawn, systeminformation, body-parser, hono, minimatch). `npm audit`: **0 vulnerabilities**.
- No code, database or text change. No SQL to paste.
- **Check:** `npm run check` passed (lint, typecheck, 28 files / 492 tests, build — no security warning). Training site rebuilt; both sites answer `/api/health` and `/login`.

---

## Phase 14 — Targets, KPIs and performance bands

**Date:** 5 Dec 2026 · **Status:** ✅ **PASSED — accepted by the owner on 5 Dec 2026 (commit fbc4c01, CI green).** No business decision blocks the phase; points to confirm are listed under Risks.

**Scope delivered (Roadmap Phase 14; BRD FR-CONF-02, 04, 06, 07, BR-14, BR-19; SDD §14.5; D-42; T-31)**
- Migration `20261205090000_targets.sql`: `targets` (person or team; KPI eligible units / eligible revenue / Retention units; whole months, at most 12; value ≥ 0, 0 = no target set; RLS by `targets.read` own / team / all; change history on); `public.save_target` / `public.delete_target` (Super Admin only; owner must be an active Sales Agent / Team Leader or an active team; no overlapping periods; logged with the earlier value); `app.target_achieved` (eligible sales only, by counting month); `app.performance_band` (Settings target / baseline); `public.target_progress(month)`, `public.agent_month_bands(month)`, `public.dashboard_unit_targets(month)`, `public.performance_settings()`.
- App: **Targets & KPIs** menu item enabled (`COMPLETED_PHASE = 14`): month selector (applies on change; 3 months ahead for planning); **my performance** card (eligible units, band, target, remaining); **performance bands** for Team Leaders / Auditor / Super Admin (count per band, Underperforming list, table with units, New / Retention, target, progress, band); **targets** table with target, achieved, remaining and % (Super Admin: add, edit, delete). Dashboard: a person's own one-month units target replaces the Settings target in agent and city targets where set (D-42).
- Documents: `docs/06-operations/targets.md`, agent and Team Leader guide sections, T-31, roadmap status, traceability, README.

**Commands run (5 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run tests/db/targets.test.ts` | 15 passed |
| `npx vitest run tests/unit` | 15 files / 150 passed (9 new target tests) |
| `npm run db:sql-editor` | `supabase/sql-editor/20261205090000_targets.sql` and the fresh-project file written |
| `npm run check` | lint clean, typecheck clean, **30 files / 516 tests passed**, build OK (`/targets` added) |
| Browser | Not checked: the new SQL must be pasted into Supabase first |

**Acceptance gate (UAT-26, 38)**
| Criterion | Result |
|---|---|
| Pending, rejected, refunded and Confirmed Issue sales excluded | ✅ tests: an agent with 20 eligible sales plus one of each stays at 20 in bands, units, revenue, Retention and team targets |
| Band boundaries 14 / 15 / 19 / 20 | ✅ database and unit tests: Underperforming, Baseline, Baseline, Target met |
| Changing the settings changes bands for unfrozen months only | ✅ tests: changing target / baseline in Settings changes the bands; no month is frozen until payroll (Phase 16 freezes bands at finalization) |
| Period boundaries and zero targets | ✅ tests: a next-month target is not in this month; a 3-month target shows in each month with the whole period's achievement; 0 = no target set; overlaps, reversed and >12-month periods, bad values and owners refused |
| Only Super Admin edits targets and band settings | ✅ tests: Team Leader, agent, Auditor, Finance, Stock Officer, Follow-up refused by function and by direct table write; band settings refused for non–Super Admins |
| Scope | ✅ tests: agent own, Team Leader own team (members and team targets), Auditor everyone; Finance, Stock Officer, Follow-up see nothing |
| Owner test on staging and training | ✅ owner tested 5 Dec 2026 |

**Manual steps for the owner:** paste `supabase/sql-editor/20261205090000_targets.sql` into **Outdoor** and **Outdoor Training**; then I rebuild the training site. Test: as Super Admin add a units target for an agent for this month; open Targets & KPIs as that agent and as their Team Leader; check Dashboard → Branch Performance.

**Risks / points to confirm**
- **No city targets.** The BRD lists "agent (or team/city)"; D-42 decided a city's target is its people's targets added up, so only person and team targets are built. Say if you want separate city targets.
- The dashboard uses a person's **one-month** units target; a target over several months shows only on Targets & KPIs.
- A team target counts sales by the team recorded on each sale; moving an agent to another team does not move their earlier sales.
- Bands follow the current Settings for every month until Phase 16 freezes finalized months.

**Next prompt (not executed):**
> Proceed with Phase 15 only: reports and exports. Follow BRD/SDD v1.5 and CLAUDE.md, inspect first, implement only Phase 15, run `npm run check`, update the logs, report the gate and stop.

---

## Phase 15 — Reports and exports

**Date:** 6 Dec 2026 · **Status:** ✅ **PASSED — accepted by the owner on 7 Dec 2026 (commit 7e1718f, CI green).** No business decision blocks the phase; points to confirm are listed under Risks.

**Scope delivered (Roadmap Phase 15; BRD §6.14 FR-REP-01…05, §9.2; D-24, D-26; SDD §14.3; T-32)**
- Migration `20261206090000_reports.sql`: `export_log` (append-only; RLS: Auditor / Super Admin all, others their own rows); `app.report_period` (week, month, quarter, six months, year, custom); `app.report_allowed` / `public.report_catalogue` (which reports each role may open and export); `app.report_sales_facts` (the dashboard's eligible-sale facts with report scope and filters, plan = price); report functions `report_sales_summary`, `report_sales_rows` (drill-down), `report_classification`, `report_follow_up`, `report_agents`, `report_audit`, `report_refunds`, `report_stock`, `report_export_log`, `report_people`; `public.log_export`. Phone / Index masked unless the caller may read the customer.
- App: **Reports** menu item enabled (`COMPLETED_PHASE = 15`): catalogue of the reports the user may open; each report with filters that apply on change, totals (sales, free-month, refunds by status), the rows behind them (first 200 on screen) and **CSV / Excel** downloads; `GET /api/reports/<report>` builds the file on the server with report name, generated-at time (EAT) and filters, logs it first, then streams it.
- Library: `write-excel-file` 4.1.1 (exact; its only dependency is `fflate`). `npm audit`: 0 vulnerabilities.
- Documents: `docs/06-operations/reports.md`, T-32, roadmap status, traceability, README.

**Commands run (6 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run tests/db/reports.test.ts` | 17 passed |
| `npx vitest run tests/unit/reports.test.ts` | 9 passed (33,120-row CSV + Excel in ~14 s on this PC) |
| `npm run db:sql-editor` | `supabase/sql-editor/20261206090000_reports.sql` and the fresh-project file written |
| `npm run check` | lint clean, typecheck clean, **32 files / 542 tests passed**, build OK (`/reports`, `/reports/[report]`, `/api/reports/[report]` added) |
| Browser | Not checked: the new SQL must be pasted into Supabase first |

**Acceptance gate (UAT-18, 28)**
| Criterion | Result |
|---|---|
| Report totals equal dashboard totals for the same filters | ✅ tests: this month nationwide, by city and by product; this week; a Team Leader's team — report units and revenue equal `dashboard_figures`; every grouping adds up to the total |
| Exports respect permissions and are logged | ✅ tests: catalogue per role (Stock Officer: stock only; Finance: no audit / export log; agents and Follow-up: none); refused calls by role and anon; `log_export` refuses roles without export or without the report; log rows record user, report, format, filters, rows and cannot be changed; Finance sees masked phone / Index |
| Large exports at 3× expected volume | ✅ tests: 2,760 sales (3× a month) listed in 1,000-row pages; 33,120 rows (3× a year) written as CSV and Excel within the limit |
| Owner test on staging and training | ✅ owner tested 6–7 Dec 2026 (with PDF, D-45) |

**Changes during owner testing (6 Dec 2026, D-45)**
- **PDF** download for every report (owner): landscape A4 with the SO! logo, Signika, report name, generated-at time and filters, totals and at most 2,000 rows (note when more exist), page numbers; logged like Excel / CSV with the rows printed. Migration `20261207090000_reports_pdf.sql` (export log accepts `pdf`). Libraries `pdf-lib` 1.17.1 and `@pdf-lib/fontkit` 1.1.1; `npm audit` 0. Brand font and logo kept in the server bundle (`outputFileTracingIncludes`).
- Faster exports: the business date and month formatters are built once instead of for every cell (a year at 3× volume as Excel went from ~15–20 s to a few seconds).
- `npm run check`: 32 files / **544 tests** passed, build OK.

**Manual steps for the owner:** paste `supabase/sql-editor/20261206090000_reports.sql` (done 6 Dec) and `supabase/sql-editor/20261207090000_reports_pdf.sql` into **Outdoor** and **Outdoor Training**; then I rebuild the training site. Test: open Reports as Super Admin, change filters, download CSV and Excel; open the same report as a Team Leader and as the Stock Officer; check Export log.

**Risks / points to confirm**
- The Follow-up Team has no reports (the BRD matrix gives them no reports permission) even though §9.2 lists them as users of Customer classification and Follow-up outcome. Super Admin can grant *View reports* in Users → Roles, but they would also need *View sales* to open those reports.
- A PDF of a long report is cut at 2,000 rows (D-45); Excel / CSV hold everything. The host's time limit for one request must allow large exports (Vercel Pro: 60 s); CSV streams as it goes.
- Agent performance shows no titles yet (Phase 19) and no band for periods longer than a month.

**Next prompt (not executed):**
> Proceed with Phase 16 only: payroll and incentives. Follow BRD/SDD v1.5 and CLAUDE.md, inspect first, implement only Phase 16, run `npm run check`, update the logs, report the gate and stop.

---

## Phase 16 — Payroll and incentives

**Date:** 7 Dec 2026 · **Status:** ✅ **PASSED — accepted by the owner on 7 Dec 2026 (commit 856420e, CI green).** Parallel run with real data and Finance sign-off still to do before go-live.

Before building, the owner's November 2026 payroll sheet was compared with the BRD rules; they differed (four pay rules, part-month salary, cutoff). The owner's answers are recorded as **D-46**, which replaces D-05, D-07 and D-08.

**Scope delivered (Roadmap Phase 16; BRD §6.9 as changed by D-46; SDD §15; T-33)**
- Migration `20261208090000_payroll.sql`: `pay_rules` (Permanent / Temporary Hargeisa / Temporary regional / Temporary FTTB, versioned), `payroll_groups`, `payroll_profiles`, `payroll_runs`, `payroll_lines`, `payroll_adjustments`, `monthly_rankings`; `payroll_calculate`, `payroll_set_review`, `payroll_finalize`, `save_pay_rule`, `save_payroll_group`, `save_payroll_profile`, `payroll_people`, `dashboard_person_bands`, `log_payroll_export`; part-month salary (÷ 26 × working days without Fridays and public holidays); finalized-month lock on sales and sale items (refund reversal still allowed); adjustments for refunds and Confirmed issues after finalization; `app.month_finalized` now real; payroll cutoff day may be 0 and is set to 0; per-person bands used by Targets & KPIs, Agent performance and the dashboard.
- Migration `20261209090000_payroll_auto_update.sql` (D-47): triggers on sales (approval, rejection, reversal), audit cases and case links, and pending payroll adjustments rebuild every open payroll run whose result changed (dry run first, so unchanged runs and the change history are untouched); a run under review that changes goes back to draft; a failed rebuild never blocks the sale or audit action. 3 new database tests.
- App: **Payroll** menu item enabled (`COMPLETED_PHASE = 16`): month sheet in the November layout with search, region filter, sorting, the breakdown behind every line, warnings, Calculate / Send for review / Finalize; **Payroll profiles** and **Pay rules** (Super Admin edits, Finance reads); agents see their own payslips once a month is finalized. Downloads: Excel (November layout, ZAAD as text, totals row), PDF sheet and PDF payslip — logged in the export log.
- Settings: base salary, incentive threshold and rate are marked as replaced by Pay rules; the cutoff hint explains 0.
- Documents: `docs/06-operations/payroll.md`, D-46, T-33, roadmap status, traceability, README.

**Commands run (8 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run tests/db/payroll.test.ts` | 22 passed — includes the **November 2026 sheet: all 35 rows and the totals** ($8,590.00 revenue, $1,135.00 incentive, $3,376.92 salary, $4,511.92 gross) |
| `npx vitest run tests/unit/payroll.test.ts` | 12 passed |
| `npm run db:sql-editor` | `supabase/sql-editor/20261208090000_payroll.sql` and the fresh-project file written |
| `npm run check` | lint clean, typecheck clean, **34 files / 581 tests passed**, build OK (`/payroll`, `/payroll/profiles`, `/payroll/rules`, `/api/payroll/[month]` added) |
| Browser | Not checked: the new SQL must be pasted into Supabase first |

Older tests changed for D-46: the seeded cutoff day is now 0 (master-data test) and the dashboard's cutoff tests set 3 explicitly.

**Acceptance gate (UAT-10, 11, 23, 31, 40, 41, 46)**
| Criterion | Result |
|---|---|
| Boundary tests (0, 1, 14, 15, 16, 17, 20, 30 units) | ✅ per rule: Permanent 15 → $0, 16 → $5; Hargeisa 14 → $0, 15 → $75; regional 1 → $5, 12 → $60; FTTB 7 → $0, 8 → $40 (database and unit tests) |
| Cutoff before / after | ✅ eligibility tests (configurable cutoff day); production value 0 = approved by month end (D-46) |
| Refund before / after finalization | ✅ before: the sale is reversed and not paid (Phase 12 tests); after: correction in the next run (15 → 14 units takes back $75) |
| Mid-month start / end | ✅ changed by D-46: salary ÷ 26 × working days (Adirsaq 20 days → $76.92; 15 Dec start; leaving; public holiday) |
| Base-salary change leaves finalized runs unchanged | ✅ rule changed after finalization; the finalized line keeps $100 / $75 |
| `monthly_rankings` written once | ✅ written at finalization; second finalize refused; table append-only |
| Recalculation reproduces the snapshot | ✅ recalculating gives identical lines; finalize refuses if anything changed since review |
| Only Finance / Super Admin calculate and finalize; agents see their own line only | ✅ Team Leader, Auditor, Stock Officer and agents refused; agents see nothing before finalization, then only their own line |
| Holds and mismatches block finalization | ✅ missing profile / ZAAD block (tested); hold and mismatch use the same check |
| Parallel-run reconciliation signed by Finance | ⏳ needs one real month (November 2026 sheet reproduced exactly in tests) |
| Owner test on staging and training | ⏳ pending |

**Manual steps for the owner:** paste `supabase/sql-editor/20261208090000_payroll.sql` into **Outdoor** and **Outdoor Training**; then I rebuild the training site. As Super Admin, open **Payroll → Payroll profiles** and give each Sales Agent and Team Leader a pay rule, region and ZAAD number; then as Finance or Super Admin calculate a month and compare it with your sheet.

**Risks / points to confirm**
- Nobody can be paid until they have a payroll profile; existing users need one each (Payroll → Payroll profiles).
- Changing the cutoff to 0 also changes which month a sale counts in on the dashboard and reports from now on.
- A Team Leader who sells is paid by their own profile; set one for each.
- Titles (Best Agent, Hall of Fame, Champion) come in Phase 19; the ranking table already stores rank, band, best agent and streak.

**Next prompt (not executed):**
> Proceed with Phase 17 only: leave management. Follow BRD/SDD v1.5 and CLAUDE.md, inspect first, implement only Phase 17, run `npm run check`, update the logs, report the gate and stop.

## Phase 17 — Leave management

**Date:** 7 Dec 2026 · **Status:** ✅ **PASSED — accepted by the owner on 7 Dec 2026 (commit 61ac3e4, CI green).**

**Scope delivered (Roadmap Phase 17; BRD §6.8 FR-LEAVE-01…08; SDD §16; T-34)**
- Migration `20261210090000_leave.sql`: `leave_entitlements`, `leave_requests`, `private_attachments` (RLS, explicit grants, change history, guards); `leave_days_preview`, `leave_balance`, `request_leave`, `decide_leave`, `cancel_leave`, `set_leave_entitlement`, `leave_people`, `attach_leave_document`, `leave_document`, `report_leave`; private Storage bucket `leave-attachments` with its policies; notifications leave_pending / approved / rejected / cancelled; Leave report in the catalogue (Super Admin only).
- App: **Leave** menu item enabled (`COMPLETED_PHASE = 17`). Everyone except Super Admin: **My leave** (annual balance for the year, Request leave with the working days counted as the dates change and a warning above the remaining days, own requests with decisions and the signed form). Super Admin: **Requests** (waiting requests with the annual balance, approve / reject, override reason when above the balance; every request of a year with status filter, cancel before the start, attach / replace / open the signed form) and **Entitlements** (annual days per person and year).
- Migration `20261211090000_sick_leave.sql` (D-48, owner change during testing): Settings `sick_leave_days_per_year` (15) and `sick_proof_after_days` (3); sick leave above the yearly limit refused at request and at approval; sick leave longer than 3 working days needs a medical certificate uploaded by the person (private bucket, `proof/{user}/…`, Storage policy: own folder, never Super Admin; read by the person and Super Admin); balance, people, document and report functions extended. Requests now go through `/api/leave/request`.
- Migration `20261212090000_leave_options.sql` (D-49, owner change during testing): the person no longer uploads; Super Admin attaches the medical certificate (`attach_medical_certificate`, request folder `leave/{request}/…`, waiting or approved sick leave) and sick leave above 3 days cannot be approved without it; Settings switches `leave_sick_enabled` / `leave_maternity_enabled` (`leave_types_enabled`); a switched-off type is refused.
- Follow-up after acceptance (D-50): migration `20261213090000_leave_report_balance.sql` adds annual and sick days left to `report_leave`; "working days" became "leave days" in the leave texts; the Leave report summary gets its missing title. 1 database test added.
- Upload / download: `/api/leave/[id]/document` (POST: Super Admin, file checked by its first bytes, name and type, ≤ 5 MB; GET: the person or Super Admin, 5-minute signed link).
- Reports: **Leave** report (period, status; by type summary; Excel / CSV / PDF like the others).
- Documents: `docs/06-operations/leave.md`, T-34, roadmap status, traceability, README.

**Commands run (7 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run tests/db/leave.test.ts` | 24 passed (17 + 7 for sick leave, D-48 / D-49) |
| `npx vitest run tests/unit` | 177 passed (incl. 4 new leave helper tests) |
| `npm run db:sql-editor` | `supabase/sql-editor/20261210090000_leave.sql` and the fresh-project file written |
| `npm run check` | lint clean, typecheck clean, **36 files / 602 tests passed**, build OK (`/leave`, `/leave/entitlements`, `/api/leave/[id]/document` added) |
| Browser | Not checked: the new SQL must be pasted into Supabase first |

Older tests changed: the report catalogue test now expects the Leave report for Super Admin; the notifications test reads the latest kinds constraint (Phase 17). The PGlite test harness gained a small Supabase Storage stand-in (buckets, objects with RLS).

**Acceptance gate (UAT-25)**
| Criterion | Result |
|---|---|
| Invalid date ranges rejected | ✅ last day before first, past 31 December, more than a year away, only Fridays / holidays, overlapping requests — all refused by the database |
| Working-day calculation tested with holidays | ✅ Sat–Fri = 6; with a Monday holiday = 5; Saturday added to weekend days in Settings = 4 |
| Attachments never publicly reachable | ✅ bucket private; no public link exists; downloads only through a 5-minute signed link after the permission check |
| Unauthorized download denied | ✅ other agent, Team Leader, Finance and anon refused in the app function **and** directly in Storage; a deactivated person loses access; every opening logged |
| Only Super Admin uploads, only to approved leave | ✅ agents, anon, pending requests and wrong paths refused by the Storage policy; type / size / missing file refused by the database |
| Leave does not change payroll base | ✅ five approved days of leave in a month; payroll salary stays $100 |
| Sick leave (D-48, D-49) | ✅ people cannot upload; 6 days cannot be approved until Super Admin attaches the certificate (type, size, really stored, right request, used once); 15 days a year incl. waiting refused above; approval above the limit refused; only the person and Super Admin open the certificate; Sick / Maternity switched off → refused, Annual stays, old requests stay |
| Super Admin approves / rejects; history kept | ✅ others refused; reject needs a reason; override reason kept; cancel before start; no edit, no delete; change history rows written |
| Owner test on staging and training | ⏳ pending |

**Manual steps for the owner:** paste `supabase/sql-editor/20261210090000_leave.sql` into **Outdoor** and **Outdoor Training** (it also creates the private file bucket); then I rebuild the training site. As Super Admin, set annual leave days in **Leave → Entitlements**; sign in as an agent and request leave; approve it as Super Admin and attach a signed form (PDF / JPG / PNG).

**Risks / points to confirm**
- Sick-leave limits (15 days, certificate above 3 days) and the Sick / Maternity switches are in Settings → Leave; changing them affects new requests and decisions from then on.
- Annual leave days are not set for anyone yet; until they are, every annual request shows as above the balance and needs an override reason.
- Super Admins cannot request leave in the system (as in the SDD access matrix).
- A request cannot cross 31 December; leave over New Year is two requests.
- Retention of leave files (3 years after employment ends, D-28) is still open and is enforced in Phase 20.
- If the Storage bucket cannot be created by the SQL Editor on a project, uploads fail with a clear message; the bucket can then be checked under Storage in Supabase.

**Next prompt (not executed):**
> Proceed with Phase 18 only: KoboToolbox integration. Follow BRD/SDD v1.5 and CLAUDE.md, inspect first, implement only Phase 18, run `npm run check`, update the logs, report the gate and stop.

---

> Proceed with Phase 18a only: KoboToolbox connection and sync

## Phase 18a — KoboToolbox connection and sync

**Date:** 8 Dec 2026 · **Status:** ✅ **PASSED — accepted by the owner on 8 Dec 2026 (commit 5ac1687, CI green); live sync working on staging and training; field lists checked by the owner.** D-27 closed by D-51.

**Agreed with the owner first (D-51):** five separate surveys (Hargeisa, Hargeisa SME, Burco, Borama, Berbera) in one Kobo account; Super Admin only; every 5 minutes while the app runs + Sync now; deleted in Kobo kept and marked; test entries marked by Super Admin; leads list; same phone twice = warning; form designs read from Kobo; training site connected; built as 18a (connection, sync, Integration page, field lists) and 18b (dashboards, overview, leads). The owner added the API key to `.env.local` and `.env.training.local` themself; a read-only check opened all five projects (names match the files the owner sent).

**Scope delivered (Roadmap Phase 18 part 1; BRD §6.15 FR-KOB-01…05; SDD §17.2; T-35)**
- Migration `20261214090000_kobo.sql`: permissions `surveys.read / history / sync / submissions / export / mappings / quality` (Super Admin); tables `survey_projects` (5 seeded with the confirmed IDs), `survey_form_versions`, `survey_submissions` (unique per survey and Kobo id; original JSON kept), `survey_sync_runs`, `survey_sync_errors`, private `app.survey_sync_state`; sync functions for service_role only; `survey_overview`, `survey_may_sync`, `survey_set_enabled` for people; RLS, grants and change log on every table.
- Server: Kobo adapter with retries and timeouts (`src/server/kobo/client.ts`), sync engine (`sync.ts`: light list → compare → fetch changed → store → older form versions), runner with the secret key (`run.ts`), 5-minute timer (`scheduler.ts`, started from `src/instrumentation.ts`), `POST /api/surveys/sync` (Sync now / Reload all), `GET /api/cron/kobo-sync` (for hosting).
- Screens: **KoboToolbox surveys** (menu) — five cards with status, last sync, last check, next check, latest submission, counts, problems, Sync now, Reload all, Switch on/off, and the sync history; **Fields and history** per survey — field list per form version with choices and kind, the survey's history and record problems. Refreshes itself every 30–60 s.
- Field list parser `src/lib/kobo.ts` (`surveyFields`); wording in `messages/en.json` (`surveys.*`); menu item now on `surveys.read`; `COMPLETED_PHASE = 18`.
- Docs: `docs/06-operations/surveys.md`; D-51, T-35, D-27 closed; `.env.example` (`KOBO_API_TOKEN`, `KOBO_SERVER_URL`, `KOBO_AUTO_SYNC`); CLAUDE.md and `admin.ts` list the new secret-key use.

**Commands run**
| Command | Result |
|---|---|
| `npx vitest run tests/db/kobo.test.ts` | 19 passed |
| `npx vitest run tests/unit/kobo.test.ts` | 10 passed |
| `npm run db:sql-editor` | `supabase/sql-editor/20261214090000_kobo.sql` written |
| `npm run check` | lint clean, typecheck clean, **38 files / 639 tests passed**, build OK (`/surveys`, `/surveys/[key]`, `/api/surveys/sync`, `/api/cron/kobo-sync` added) |
| Live sync | ✅ SQL pasted into Outdoor and Outdoor Training; both sites restarted; the automatic sync loaded all five real surveys on its own (13:13): Hargeisa 2 submissions / 2 form versions; Hargeisa SME, Burco, Borama, Berbera 1 / 1 each; 0 record problems; names read from Kobo — the same on both sites (owner screenshots) |

Older test changed: the navigation test now reads permission keys from every migration (new keys are added in later migrations).

**Acceptance gate (UAT-15) — automated part**
| Criterion | Result |
|---|---|
| Success, history load, pagination | ✅ 2,345 made-up submissions: 3 list pages, 24 fetch batches, all stored with the original JSON; form design kept |
| Re-sync without duplicates | ✅ second run stores nothing; unique key per survey and Kobo id; quiet check writes no history row |
| Edited submissions | ✅ new instanceID → updated, edit counted, earlier version in the change log |
| Deleted in Kobo | ✅ kept, marked, left out of counts; restored when it comes back; never marked from an incomplete list |
| Timeout / server error | ✅ retried then carried on; after 3 retries recorded as failed, stored data kept |
| API errors | ✅ refused key (401/403) and missing project (404) not retried; unreadable answer fails cleanly; record without id noted once |
| One survey failing never stops another | ✅ Hargeisa failing (500), Burco synced |
| No overlapping jobs | ✅ second run of the same survey refused; unfinished run closed as "stopped" after 15 minutes |
| Backoff | ✅ after two failures the next automatic try waits 20 minutes |
| Access | ✅ only Super Admin reads projects, history, errors, submissions; agents / Finance / anon refused; nobody but the server (service_role) can write; Sync now needs surveys.sync and cannot run as somebody else; only Super Admin switches a survey off (logged) |
| Survey data never modifies customers or sales | ✅ |
| Live sync verified on staging against the real forms | ✅ all five Connected on staging and training, counts match Kobo |

**Manual steps for the owner:** paste `supabase/sql-editor/20261214090000_kobo.sql` into **Outdoor** and **Outdoor Training**; then both sites are restarted and synced live.

**Risks / points to confirm**
- The automatic sync runs only while a site is running on this computer; nothing syncs while it is off (the next check catches up). Instant push waits for hosting (D-43).
- Main and training sites each sync the real surveys into their own database (D-51), so Kobo is read twice every 5 minutes — gentle, and no Kobo limits were seen.
- If the Kobo key is regenerated, both settings files must be updated and the sites restarted.
- The "kind" of each field is a first guess for the owner to check; the dashboards (18b) use only fields the owner confirms.
- Survey retention is not decided (D-28 retention part is still open; Phase 20).

**Next prompt (not executed):**
> Proceed with Phase 18b only: KoboToolbox survey dashboards, management overview and leads list.

---

> Proceed with Phase 18b only: KoboToolbox survey dashboards, management overview and leads list

## Phase 18b — KoboToolbox survey dashboards, management overview and leads

**Date:** 8 Dec 2026 · **Status:** ✅ **PASSED — accepted by the owner on 8 Dec 2026 (commit c51de3b, CI green), including the KPI cards (D-53).**

**Agreed with the owner first (D-52):** the five real forms were read (questions only) and the chart plan per survey shown before building. Leads = offer Yes + Thinking (marked); SME = businesses not with SOGASHO + unhappy SOGASHO businesses; Google Maps button per submission + free OpenStreetMap map; leading 0 added back to phone numbers.

**Charts per survey (only where the survey asks the question)**
| Chart | Hargeisa | Burco | Borama | Berbera | Hargeisa SME |
|---|---|---|---|---|---|
| District | ✅ | ✅ | ✅ | ✅ | Zone, Branch |
| Customer type | ✅ | ✅ | ✅ | ✅ | Business type |
| Has internet, Provider, Service, Monthly spend / Price, Without internet uses | ✅ | ✅ | ✅ | ✅ | ✅ |
| Status (Active / Expire) | ✅ | — | — | ✅ | ✅ |
| Former SOGASHO customer | ✅ | — | — | — | ✅ |
| SIM card | ✅ | — | — | ✅ | — |
| Mobile data bundle | ✅ | — | — | — | — |
| Bundle offer | ✅ | ✅ | ✅ | ✅ | — |
| Satisfaction, Complaints go to | — | — | — | — | ✅ |
| Map | ✅ | ✅ | ✅ | ✅ | — (no GPS question) |

Every dashboard also has: submissions in the period, today, this week, this month, % with internet and SOGASHO share, leads, the trend (days / weeks / months), enumerators (period, today, share) and data-quality warnings (wrong phone, same phone twice, no GPS, older form version) that open the matching submissions.

**Scope delivered (Roadmap Phase 18 part 2; T-36)**
- Migration `20261215090000_kobo_dashboards.sql` (counts, trends, quality, list, map points, test marks, logged exports).
- `src/lib/kobo-model.ts` (question roles, labels, phones, leads), `src/lib/kobo-list.ts` (filters), `src/lib/kobo-period.ts`; `src/server/kobo/dashboard.ts`, `export.ts`, `markSurveyTest` action.
- Pages: **Overview** (all five compared, trend, per-survey bars), **Integration** (Phase 18a cards, moved to `/surveys/integration`), per survey **Dashboard**, **Submissions** (search, filters, test / deleted toggles, pages of 50, Excel / CSV), **Submission** (every answer with its own form version, Google Maps button, Mark as test), **Leads** (Yes / Thinking or the two SME lists, filters, export), **Fields and history**.
- Leaflet 1.9.4 for the map; wording in `messages/en.json`; export log names.

**Commands run**
| Command | Result |
|---|---|
| `npx vitest run tests/db/kobo-dashboards.test.ts` | 9 passed |
| `npx vitest run tests/unit/kobo-model.test.ts` | 7 passed |
| `npm run db:sql-editor` | `supabase/sql-editor/20261215090000_kobo_dashboards.sql` written |
| `npm run check` | lint clean, typecheck clean, **40 files / 655 tests passed**, build OK (survey pages and `/api/surveys/[key]/export` added) |
| Browser | ✅ SQL pasted into Outdoor and Outdoor Training; both sites rebuilt and restarted; owner checked overview, dashboards, submissions, leads and SME lists: "everything is working well" (dashboard polish to come later) |

**Gate**
| Criterion | Result |
|---|---|
| Charts only from each survey's real questions | ✅ roles recognised from the real field names of all five forms (tested with forms shaped like them); a missing question shows no chart / "—" |
| Respondents never mixed | ✅ every list, count and export is for one survey; the overview only adds up counts |
| Test and deleted entries not counted | ✅ |
| Leads as agreed | ✅ offer Yes + Thinking (tagged); SME prospects (other provider or no internet) and unhappy SOGASHO businesses |
| Phone numbers | ✅ 634123456 / +252… shown as 0634123456; wrong lengths flagged; same phone twice flagged |
| Search, filters, dates | ✅ by answer, either-or, dates (EAT), text and phone with or without 0, quality |
| Exports logged; access | ✅ only surveys.export; logged before the file is sent; agents / Finance / anon refused counts, lists and points |
| Owner test on staging and training | ✅ working; small dashboard improvements planned later |

**Manual steps for the owner:** paste `supabase/sql-editor/20261215090000_kobo_dashboards.sql` into **Outdoor** and **Outdoor Training**; the sites are then rebuilt and restarted.

### 18b addition — dashboard KPI cards (D-53), 8 Dec 2026

Owner's enhancement brief, read and agreed before building (answers: market share of provider + mobile data answers = 100 %; status for SOGASHO customers only; Overview and every survey dashboard; SME service names mapped). Existing cards, comparison table, charts, filters and sync unchanged.

**Fields mapped (read from the live forms)**
| Card | Field (all five unless noted) | Counted |
|---|---|---|
| SOGASHO / Telesom / Bluekom / Soltelco | `if_Yes_Which_Provider` (city forms in group `group_eq9ln15`) | by choice label |
| Mobile data | `If_No_What_do_you_use` ("Mobile Data"; SME "Mobile Data – Telsom / Somtel / Soltelco") | only when no provider was named |
| Active / Expired SOGASHO | `Status` (Hargeisa, SME), `STATUS` (Berbera); **not asked in Burco, Borama → N/A** | provider SOGASHO and Active / Expire |
| FTTA / FTTB / FTTH / Home Router | `Which_service_product_do_you_use` (city), `Which_Service` (SME); **FTTH not offered in Burco and SME → N/A** | provider SOGASHO; by label (city code `fttb` is labelled FTTA, `4g___5g_router` FTTB) |

Denominators: market share = valid provider + mobile data answers; status = SOGASHO customers with an Active / Expire answer; service = SOGASHO customers with a recognised service answer. Overview adds up only the surveys that ask a card and says "k of 5 surveys ask this". All questions are single choice, so nobody is counted twice; test and deleted entries are left out.

- Migration `20261216090000_kobo_kpis.sql`: `survey_pairs` (answer-pair counts, surveys.read). `src/lib/kobo-kpis.ts` (calculation), `getKpis` in `src/server/kobo/dashboard.ts`, `src/app/(app)/surveys/survey-kpis.tsx` (three sections under the existing cards on the Overview and on each survey dashboard).

| Command | Result |
|---|---|
| `npx vitest run tests/unit/kobo-kpis.test.ts tests/db/kobo-dashboards.test.ts` | 16 passed (6 new unit, 1 new database incl. denied access) |
| `npm run db:sql-editor` | `supabase/sql-editor/20261216090000_kobo_kpis.sql` written |
| `npm run check` | lint clean, typecheck clean, **41 files / 662 tests passed**, build OK |
| Kobo raw data (read-only) | expected all-time figures: SOGASHO 1 (Borama, FTTA), Telesom 1, Soltelco 1, Bluekom 0, Mobile data 3 of 6 answers; no SOGASHO status answers yet |

**Manual step:** paste `supabase/sql-editor/20261216090000_kobo_kpis.sql` into **Outdoor** and **Outdoor Training**; the training site is then rebuilt. ✅ Pasted into both by the owner; both sites rebuilt / running with no errors; owner asked to upload and accept 18b.

**Risks / points to confirm**
- Roles are recognised by field name. If a question is renamed in Kobo (its *name*, not only its label), its chart disappears until the name is matched — the Fields page shows every question either way.
- The map loads OpenStreetMap tiles from the internet (only the map area is requested).
- Only the latest form version's questions are exported as columns; older answers to removed questions stay visible on the submission page.

**Next prompt (not executed):**
> Proceed with Phase 18c only: CRM verification columns on the survey submissions page.

## Phase 18c — CRM verification columns on the survey submissions page

**Date:** 8 Dec 2026 · **Status:** ✅ **PASSED — accepted by the owner on 8 Dec 2026 (commit 12694cf, CI green).**

**Agreed with the owner first (D-54), owner's version exactly:** four columns on every survey's Submissions page, after Monthly spend and before Enumerator, edited in the row by the Follow-up Team (and Super Admin). No CRM connection or export (privacy policy): the team checks each number by hand in SOGASHO's CRM and records the result. **Mandatory:** not part of Kobo or the Kobo sync; raw data must keep coming no matter what.

| Column | Values | Empty shows |
|---|---|---|
| CRM Verification Status | Verified – Active · Verified – Expired · Not Found | Pending Verification |
| Former SOGASHO Customer History | Former SOGASHO Customer · Never SOGASHO Customer (customers using Telesom, Bluekom, Soltelco; others "—") | Pending Verification |
| Follow-up Team Index | 8-digit Index Number, typed by hand (warning if already on another submission or a customer in this system) | empty |
| Assigned Branch | registered, active branches of the survey's city (Settings) | Unassigned |

Under each value: who changed it last and when; every change also goes to the activity log and the before/after change log.

**Scope delivered (T-37)**
- Migration `20261217090000_survey_verification.sql`: table `survey_verifications`, functions `survey_verify`, `survey_verification_list`, `survey_branches`; permission `surveys.verify` (Super Admin, Follow-up Team) and `surveys.submissions` for the Follow-up Team.
- `src/lib/kobo-verify.ts`, `saveVerification` action, `getVerifications` / `getSurveyBranches`, `src/app/(app)/surveys/verify-cells.tsx`; Submissions table columns; Follow-up Team menu goes straight to the submissions (no Overview, Dashboard, Leads, Fields, Integration, exports).
- **Kobo sync untouched:** no change to `src/server/kobo/sync.ts`, `run.ts`, `scheduler.ts` or any `survey_sync_*` function; `survey_submissions` unchanged.

**Commands run**
| Command | Result |
|---|---|
| `npx vitest run tests/db/survey-verification.test.ts tests/db/kobo.test.ts tests/unit/navigation.test.ts` | 51 passed (incl. the real sync engine: new, edited, deleted and full reload with verification values present — values unchanged) |
| `npm run db:sql-editor` | `supabase/sql-editor/20261217090000_survey_verification.sql` written |
| `npm run check` | lint clean, typecheck clean, **43 files / 674 tests passed**, build OK |

**Gate**
| Criterion | Result |
|---|---|
| Four columns, owner's values and position | ✅ |
| Saved per value with who / when; history kept | ✅ activity log + change log |
| Index 8 digits; branch of the survey's city only; former history only for competitor customers | ✅ database and server checks |
| Kobo sync and raw data never affected | ✅ tested with the real sync engine |
| Access | ✅ Super Admin and Follow-up Team edit; agents, Finance, anon refused (database and UI); nobody writes the table directly |
| Owner test on staging and training | ⏳ pending |

**Manual steps for the owner:** paste `supabase/sql-editor/20261217090000_survey_verification.sql` into **Outdoor** and **Outdoor Training**; the training site is then rebuilt. To try it as the Follow-up Team, sign in with a user that has the Follow-up Team role.

**Risks / points to confirm**
- A branch must exist in Settings for the survey's city (Hargeisa, Burco, Borama, Berbera); otherwise only "Unassigned" can be chosen.
- The four values are not in the Excel / CSV exports or the Leads list (not part of the agreed version).

**Next prompt (not executed):**
> Proceed with Phase 19 only: performance and recognition.

---

## Redesign R1 — Shell and Sales Overview (redesign round 2) — 9 Dec 2026

**Status:** ✅ **PASSED — accepted by the owner on 9 Dec 2026 (commit c74ee30, CI green).** Not a roadmap phase. Owner's Claude Design handoff "Sales Overview v2"; **user interface only** — functions, logic, database and APIs unchanged (owner's mandatory rule). See T-38 and D-55 (Title Case titles).

**Plan (owner, 9 Dec 2026):** the same design on every page, phase by phase — R1 shell + Sales Overview · R2 shared building blocks (tables, forms, buttons, dialogs, tabs, badges, empty states, grey page) · R3 other Dashboard tabs · R4 Sales / New Sale / Sale detail / Free-month / Customers · R5 Approvals / Product Switch / Refunds / Notifications · R6 Follow-up / Targets · R7 Stock · R8 Audit / Reports · R9 KoboToolbox Surveys · R10 Payroll / Leave · R11 Administration · R12 sign-in, verify, change password, loading, error, no-access.

- **Changed (display only):** `src/components/layout/*` (sidebar, menu, header, toggle, user card, bell), `src/components/ui/sidebar.tsx` (widths 248 / 64 px), `src/app/(app)/layout.tsx` (main area may shrink beside the folded sidebar), `src/app/(app)/page.tsx` (Sales Overview layout), `src/components/dashboard/overview.tsx` (new), `definitions.tsx` (new), `frame.tsx`, `filter-bar.tsx`, `parts.tsx` (tabs), `src/components/environment-banner.tsx` (the training strip no longer covers the sidebar and top bar), `messages/en.json` (page titles and Sales Overview section titles in Title Case only), `globals.css` comment, `CLAUDE.md` brand line.
- **Not changed:** `src/server`, `supabase`, queries, actions, permissions, routes, figures, links. No SQL to paste.
- **Shared by all dashboard views:** the new tabs, pill filters and context line also appear on Branch Performance, Technology, Trends, Reports and Operations (their cards and charts are restyled in R3).
- **Brand rules kept:** the SO! mark and full logo stay at the 30 px minimum with clear space (the sidebar tile is therefore wider than in the mock and hidden when the sidebar is folded); the unread badge uses orange 700 instead of 500 so the white number passes WCAG AA.

**Commands run (9 Dec 2026, local)**
| Command | Result |
|---|---|
| `npm run lint`, `npm run typecheck` | clean |
| `npm run check` | lint and typecheck clean, **43 files / 674 tests passed**, build OK |
| `npm run training:build` + `training:start` | training site rebuilt and running on port 3001 |
| Browser (training site, signed in by the owner) | desktop 1440, tablet 834 (sidebar folded to icons, no sideways scroll) and phone 375 (title under the bar, menu drawer) checked; definitions open and close |

**Next prompt (not executed):**
> Proceed with Redesign R2 only: shared building blocks (tables, forms, buttons, dialogs, tabs, status badges, empty states, grey page background).

---

## Redesign R2 — Shared building blocks — 9 Dec 2026

**Status:** ✅ **PASSED — accepted by the owner on 9 Dec 2026 (commit 7c3523f, CI green).** User interface only; functions, logic, database and APIs unchanged. See T-39.

- **Changed (display only):** `src/app/globals.css` (corner radius 8 px), `src/app/(app)/layout.tsx` (grey page background everywhere), `src/app/(app)/page.tsx` (no own background), `src/components/ui/` (card, button, input, native-select, select, dropdown-menu, checkbox, table, dialog, badge), `src/components/status-badge.tsx`, `page-tabs.tsx`, `access-denied.tsx`, new `notice.tsx`, dashboard `Empty` and could-not-load card, `messages/en.json` ("No Access", "Figures Could Not Be Loaded").
- **Not changed:** `src/server`, `supabase`, queries, actions, permissions, routes, page contents. No SQL to paste. The whole-app error and not-found screens follow in R12.

**Commands run (9 Dec 2026, local)**
| Command | Result |
|---|---|
| `npm run lint`, `npm run typecheck` | clean |
| `npm run check` | **43 files / 674 tests passed**, build OK |
| `npm run training:build` + `training:start` | training site rebuilt and running on port 3001 |
| Browser (training site) | My Sales, Stock, Leave (with the Request leave dialog opened and closed, nothing sent) and the Settings no-access screen checked at 1440 px |

**Next prompt (not executed):**
> Proceed with Redesign R3 only: the other Dashboard tabs (Branch Performance, Technology, Trends, Reports, Operations) and Sales Behind the Figure, in the Sales Overview style.

---

## Redesign R3 — Other Dashboard tabs and Sales Behind the Figure — 9 Dec 2026

**Status:** ✅ **PASSED — accepted by the owner on 9 Dec 2026 (commit e9ef333, CI green).** User interface only; functions, logic, database and APIs unchanged. See T-40.

- **Pages:** Branch Performance, Technology Sales, Sales Trends, Performance Reports, Operations, Sales Behind the Figure. They now use the same cards, number cards, charts, legends, "View sales →" links and spacing as the Sales Overview. On phones the title sits under the top bar.
- **Changed (display only):** the six pages under `src/app/(app)/dashboard/`, `src/app/(app)/page.tsx` (now uses the shared page shell; looks the same), `src/components/dashboard/overview.tsx` (panel colour marker, panel link, smaller number tile, figure list, multi-colour legends, ring beside its legend on wide panels, insight colour swatch), `charts.tsx` (dark hover box, square legend, optional "No sales yet"), `frame.tsx` (`DashboardShell`), `parts.tsx` (target bar size option, unused `Insight` removed), `skeleton.tsx` (loading placeholder in the new layout), `messages/en.json` (31 section titles in Title Case), `DECISIONS.md` (T-40).
- **Not changed:** `src/server`, `supabase`, queries, actions, permissions, routes, figures, filters, links. No SQL to paste.
- **Shared with later pages:** the survey charts use the same chart file, so they already show the new hover box and legend; the survey pages themselves are restyled in R9.
- **Small display fixes found in the browser check:** the Technology bar charts' hover box now names the figure ("Sales" / "Revenue") instead of "value"; city cards on Branch Performance take the full width below large screens so their figures do not wrap on tablets. **Owner review:** the filter lists (Period, City, Branch, Product, Agent) showed the plain system list with the text against the edge; on computers they now open as a white menu with spacing, rounded corners and a tick on the chosen item (`.pill-select` in `globals.css`, Chrome and Edge; phones keep their own picker; other browsers keep the plain list). Same <select>, values and reload as before.

**Commands run (9 Dec 2026, local)**
| Command | Result |
|---|---|
| `npm run lint`, `npm run typecheck` | clean |
| `npm run check` (run three times: after the build, after the browser fixes, after the filter-list fix) | **43 files / 674 tests passed**, build OK |
| `npm run training:build` + `training:start` | training site rebuilt and running on port 3001 |
| Browser (training site, signed in by the owner) | all six pages at 1440 px; Branch Performance at tablet 834 (no sideways scroll, tables scroll inside their cards); Technology Sales on a phone 375 (title under the bar, ring above its legend); chart hover boxes, "No sales yet" on empty charts, Sales Overview unchanged; Period list opened (spacing, tick, hover) and "Previous month" chosen — page reloaded for November 2026 as before, then Clear filters |

**Next prompt (not executed):**
> Proceed with Redesign R4 only: Sales, New Sale, Sale detail, Free-month and Customers in the Sales Overview style.

## Redesign R4 — Sales, New Sale, Sale detail, Free-month and Customers — 10 Dec 2026

**Status:** ✅ **PASSED — accepted by the owner on 10 Dec 2026 (commit 39e4d1c, CI green).** User interface only; functions, logic, database and APIs unchanged. See T-41.

- **My Sales and Free-Month Sales:**
  - Month and Agent filters are now the Dashboard's filter pills. Picking a value reloads the same `?month=` / `?agent=` address the Show button used (the button is kept for browsers without JavaScript); "Clear filters" appears when a filter is set.
  - The four totals are Sales Overview figure tiles with icons and the month underneath. Labels wrap on phones.
  - "Past months are read-only" is a grey information strip.
  - The table sits in a "Sales" box with "N sales in <month>"; an empty month shows the "no sales" card.
  - The New Sale button keeps its rules: current month only, never for Super Admins.
- **New Sale:**
  - The intro line is an information strip; Customer and Sale are titled boxes; New / Retention are two choice boxes (same radio buttons).
  - On wide screens the "Amount to collect" total, Submit sale and Clear form sit in a box on the right that stays in view; on phones and tablets they stay at the bottom as before.
  - Fields, checks, draft saving, request id, free-month rule and submit are unchanged. The Super Admin message is a notice card.
- **Sale detail:**
  - "Back to my sales" moved to the top.
  - A header card shows the customer, type, product, plan, amount and the status chips, with Request refund / Open case (same rules) underneath.
  - Four boxes follow: Customer, Plan and Payment, Location and Team, History (submitted, sale month, approved, decisions, refunds, audit cases). Same facts as before.
  - "Not found" is a notice card. The refund and case pop-ups are restyled in R5 and R8.
- **Customers:**
  - The search box has a search icon and a Search button, plus "Clear" while searching.
  - The table is in a "Customer List" box with the count. It says so when only the newest 200 are shown, which is the query's existing limit.
  - The Change Phone / Index pop-up title is in Title Case.
- **Shared parts:**
  - Moved without changing them: `Panel` and `PanelLink` to `src/components/panel.tsx` (the Dashboard imports still work), and the filter pill to `src/components/pill-select.tsx`.
  - New: `PageShell` (the Dashboard shell now uses it), `InfoStrip` (Performance Reports uses it; looks the same), and `page-skeleton.tsx` (loading placeholders shaped like the new pages).
  - `OverviewKpi` gained an optional `wrapLabel`, used only by the sales tiles; the Dashboard is unchanged.
- **Changed (display only):**
  - Pages: `src/app/(app)/sales/` (`page.tsx`, `month-filter.tsx`, `sales-table.tsx`, `new/page.tsx`, `new/sale-form.tsx`, `new/sale-form-loader.tsx`, `[id]/page.tsx`), `free-month/page.tsx`, `customers/page.tsx`, `customers/identity-dialog.tsx`, `dashboard/reports/page.tsx`.
  - Components: `src/components/dashboard/{overview,filter-bar,frame}.tsx`, the five new shared files above.
  - Text and docs: `messages/en.json` (Customer / Sale section titles and the pop-up title in Title Case; box titles, counts, Search / Clear labels), `DECISIONS.md` (T-41).
- **Not changed:** `src/server`, `supabase`, `tests`, queries, actions, permissions, routes, figures. No SQL to paste.
- **Browser-check fixes:**
  - The sales table scrolled sideways at 1440 px inside its new box, so its minimum width went from 1100 to 1040 px.
  - "1 sales" / "1 customers" now read "1 sale" / "1 customer".
  - Tile labels were cut off on phones and now wrap.

**Commands run (10 Dec 2026, local)**
| Command | Result |
|---|---|
| `npm run lint`, `npm run typecheck` | clean |
| `npm run check` (run twice: after the build, after the browser fixes) | **43 files / 674 tests passed**, build OK |
| `npm run training:build` + `training:start` (twice) | training site rebuilt and running on port 3001 |
| Browser (training site, signed in by the owner) | Checked: <ul><li>My Sales at 1440 px: December (empty) and October 2026 (4 sales, no sideways scroll after the fix). Picking November in the Month pill reloaded `?month=2026-11` with the read-only strip and Clear filters.</li><li>Sale detail at 1440, tablet 834 and phone 375 (refund history shown).</li><li>New Sale at 1440 and phone: picking FTTA / SO-Lite showed $35.00 in the summary, which stays in view while scrolling; Clear form reset the test choices; nothing was submitted.</li><li>Free-Month Sales for October ("1 sale", tile labels wrap on the phone).</li><li>Customers list and search "cumar" ("1 found", Clear link).</li><li>Performance Reports unchanged.</li></ul>The console's only errors were from the in-app browser refusing the offline helper (`/sw.js` loads fine) and from the server restart. |

**Next prompt (not executed):**
> Proceed with Redesign R5 only: Approvals, Product Switch, Refunds and Notifications in the Sales Overview style.

## Redesign R5 — Approvals, Product Switch, Refunds and Notifications — 10 Dec 2026

**Status:** ✅ **PASSED — accepted by the owner on 10 Dec 2026 (commit e51828a, CI green).** User interface only (plus the read-only plan-price reading the owner asked for); actions, checks, database and APIs unchanged. See T-42.

- **Approvals:**
  - Figure tiles at the top: "Sales waiting", "Switches waiting", and for Super Admins "Refunds waiting". The refunds tile opens the Refunds page, as the old text link did. The counts are worked out from the cards already on the page.
  - Each waiting sale or switch is a white card: customer with the Sale / Product switch and New / Retention chips, plan and amount, then agent, team and time.
  - The device (WiFi Router, PDCOM or CALIX, with "N in team") is picked from choice boxes; they are the same radio buttons with the same one-device rule.
  - Reject and Approve sit along the bottom. The Reject pop-up has a Title Case title and the customer's name.
  - Cards are two per row on wide screens. "Nothing is waiting" is the empty-state card.
- **Product Switch:**
  - On wide screens the "New Switch" form and "My Switches" (with a count) sit side by side.
  - The read-only "To product" box now has the same height and label style as the fields next to it.
  - Super Admins see the notice card. The form, its checks and the request id are unchanged.
  - **Owner request during review (10 Dec 2026):** the New plan list now shows each plan's price from the system, the same way New Sale does ("SO-Home — $25.00"). Under the list it shows "$X per month · installation $Y".
    - To get the prices, `getSwitchFormData` in `src/server/approvals/queries.ts` also reads today's prices from `plan_prices`, as the sales form does. This is read-only, and every active user may already read that table.
    - Which plans can be chosen and how a switch is checked and saved are unchanged.
    - New plan has its own full-width row under From / To so the name and price fit.
- **Refunds:**
  - "How to ask for a refund" is an information strip with the Go to Sales link.
  - "Waiting for Decision" and "Decided" are titled boxes with counts and empty-state cards; the columns are unchanged.
  - The Request / Approve / Reject Refund pop-ups have Title Case titles. Request Refund also opens from Sale detail.
- **Notifications:**
  - One "Your Notifications" box shows "N unread" (or "All read"), with Mark all as read in its header.
  - Each row is the message and its time. Unread rows have a green dot, bold text and an "Unread" label for screen readers. Same links and same read marking.
- **Shared:** `page-skeleton.tsx` gained `CardsSkeleton` and `PanelsSkeleton`, and `ListSkeleton` can leave out the pills.
- **Changed (display only):**
  - Pages: `src/app/(app)/approvals/{page,approvals-list}.tsx`, `switches/{page,switch-form}.tsx`, `refunds/{page,refund-ui}.tsx`, `notifications/page.tsx`.
  - Components: `src/components/page-skeleton.tsx`.
  - Text and docs: `messages/en.json` (Title Case titles; tile labels, counts, "All read", "Unread"), `DECISIONS.md` (T-42).
- **Not changed:** `supabase`, `tests`, actions, permissions, routes, and every server query except the plan-price reading above. No SQL to paste.

**Commands run (10 Dec 2026, local)**
| Command | Result |
|---|---|
| `npm run lint`, `npm run typecheck` | clean |
| `npm run check` (run four times: after the build, after the "To product" label fix, after the plan prices, after the full-width plan row) | **43 files / 674 tests passed**, build OK |
| `npm run training:build` + `training:start` (four times) | training site rebuilt and running on port 3001 |
| Browser (training site, signed in by the owner) | Checked: <ul><li>Approvals at 1440 px and phone 375 (tiles and empty state).</li><li>Product Switch at 1440: form and My Switches side by side; "To product" lined up after the fix; New plan list shows SO-Prime $60, SO-Basic $35, SO-Home $25, SO-Home Basic $20; picking SO-Home Basic shows the full name and price and "$20.00 per month · installation $0.00"; nothing submitted.</li><li>Refunds at 1440 (empty Waiting box; Decided table with one refund).</li><li>Notifications at 1440 and phone (3 unread with dots; Mark all as read not pressed).</li><li>Request Refund pop-up opened from an approved sale and closed with Cancel; nothing sent.</li></ul>**Not seen:** a filled approval card, because nothing is waiting for approval on the training site. |

**Next prompt (not executed):**
> Proceed with Redesign R6 only: Follow-up and Targets in the Sales Overview style.

## Redesign R6 — Customer Follow-up and Targets and KPIs — 10 Dec 2026

**Status:** ✅ **PASSED — accepted by the owner on 10 Dec 2026 (commit 2f8292e, CI green).** User interface only; functions, logic, database and APIs unchanged. See T-43.

- **Customer Follow-up (Due list and Overdue tabs):**
  - The page frame matches the other restyled pages. The two tabs show at once, while the list loads.
  - Due list:
    - "Follow-up month" and "Show" are filter pills. Picking one reloads the same `month` / `show` address as before, and "Clear filters" appears when either is changed.
    - The "Follow-up month … customers sold in …" line is an information strip.
    - The six totals are figure tiles with icons: Due, Active, Expire, Not Reached, Still to do / Not Reviewed, Completed. They are counted as before.
    - The table sits in a "Customers" box with a count, and an empty list shows the "nothing here" card.
  - Overdue: the table is in a "Not Reviewed" box, and the "where recorded" note is an information strip.
  - The Record / Change pop-up has a Title Case title. The three outcomes are choice boxes using the same radio buttons.
- **Targets and KPIs:**
  - The month is a filter pill, with "Back to this month" when another month is shown.
  - "My performance" is a card showing eligible units, target, remaining and progress as figures, with the band chip, a progress bar and the band rule. These are the same facts as the old one-line summary.
  - "Performance Bands" is a titled box. The band counts are chips, the Underperforming list is a grey note, and the table progress bars are thicker.
  - "Targets" is a titled box with Add target in its header and an empty-state card.
  - The Add / Edit / Delete Target pop-ups have Title Case titles. Person / Team are two choice boxes.
- **Shared:** `PageShell` gained `before` (content shown above the loading placeholder, used for the Follow-up tabs).
- **Changed (display only):**
  - Pages: `src/app/(app)/follow-up/` (`page.tsx`, `overdue/page.tsx`, `follow-up-shell.tsx`, `follow-up-filter.tsx`, `follow-up-table.tsx`, `follow-up-ui.tsx`), `targets/page.tsx`, `targets/targets-ui.tsx`.
  - Components: `src/components/layout/page-shell.tsx`.
  - Text and docs: `messages/en.json` (Title Case titles; Customers / Not Reviewed box titles, counts, Clear filters, Back to this month), `DECISIONS.md` (T-43).
- **Not changed:** `src/server`, `supabase`, `tests`, queries, actions, permissions, routes, follow-up rules, target and band figures. No SQL to paste.

**Commands run (10 Dec 2026, local)**
| Command | Result |
|---|---|
| `npm run lint`, `npm run typecheck` | clean |
| `npm run check` | **43 files / 674 tests passed**, build OK |
| `npm run training:build` + `training:start` | training site rebuilt and running on port 3001 |
| Browser (training site, signed in by the owner as a Temporary agent) | Checked: <ul><li>Targets and KPIs at 1440 px for December (My performance, Performance Bands with chips and the Underperforming note, empty Targets box) and October 2026 ("Back to this month"; 1 of 20, 5%).</li><li>Targets on a phone 375.</li><li>Customer Follow-up as the agent: the tabs show and the page says No Access, which is correct for an agent account.</li></ul> |
| Browser (training site, owner signed in a staff account on request) | Checked at 1440 px: <ul><li>Follow-up Due list for December (empty tiles and the "no customers" card) and November 2026 with Show: All (3 due, 3 Expire, Completed 100%; pills tinted; Clear filters; Customers table with a count).</li><li>Overdue tab (empty Not Reviewed box and the information strip).</li><li>Record Follow-up pop-up opened on a row with Change, showing three choice boxes, then Cancel.</li><li>Targets as staff: no My performance card, which is correct for a non-seller; Add target in the Targets header; Add Target pop-up opened with Person / Team choice boxes, then Cancel.</li></ul>Nothing was saved. |

**Next prompt (not executed):**
> Proceed with Redesign R7 only: Stock in the Sales Overview style.

## Month and Year everywhere, with All months (owner request, before R7) — 10 Dec 2026

**Status:** ✅ **PASSED — accepted by the owner on 10 Dec 2026 (commits a9174a3 and 95ef1f1, CI green).** User interface only: no change to `src/server`, `supabase`, queries, actions or permissions. See T-44.

- **Every month or year choice is now Month + Year (2026–2036):**
  - Filter pills: My Sales, Free-Month Sales, Customer Follow-up, Targets and KPIs.
  - Labelled boxes: Payroll, Reports, Leave (My Leave, Review), Leave entitlements (Year only, because entitlements are yearly).
  - Form windows: Add / Change Target "From month" and "To month"; pay rule and pay profile "From month". These open on the same month as before: next month for a rule; for a profile, this month or the month the person joined.
- **"All months" (whole chosen year) on every filter:**
  - Sales / Free Month: the year's sales; the table shows the newest 1,000, and the figures count them all.
  - Follow-up: the year's follow-up months, with a month column. This replaces D-44's "every month ever".
  - Targets: every target that includes a month of the year. A note says bands are per month.
  - Payroll: "Payroll in 2026", one row per started month with status, people, units, revenue, incentives, salaries and gross, plus a year total. Each month links to its own page for calculate / review / finalize / export.
  - Reports: All months turns a Month report into the Year report, and picking a month from the Year report goes back to that month.
  - Leave: All months is the default, with the same list as before; picking a month narrows the request list to leave starting that month. The balance stays for the whole year.
- **What the database still checks:**
  - A target period must stay within 12 months; the form now also shows that message while To is before From.
  - Payroll is not calculated for a future month.
  - Reports cannot cover a future period, so their months and years that have not started are greyed out.
- **No All months in forms**, because a form needs one month.
- **Unchanged:** native date boxes (custom dates on the dashboard and reports, leave dates, stock history, product prices, holidays, user start date).
- **Fix found by the owner:** Follow-up showed "something went wrong" for a single month. It is fixed (it was in a9174a3's working state before that commit).
- **Changed:**
  - `src/components/month-year-pills.tsx` (`MonthYearPills`, `MonthYearFields`, `MonthYearSelect`), `src/lib/dates.ts`, `src/app/(app)/sales/sales-period.ts`.
  - Sales, Free Month, Follow-up, Targets (page, picker, target window).
  - Payroll (`page.tsx`, `payroll-ui.tsx`, `profiles/`, `rules/`), Reports (`report-filters.tsx`, `[report]/page.tsx`), Leave (`page.tsx`, `leave-ui.tsx`, `entitlements/page.tsx`).
  - `messages/en.json` (`picker.*`, `sales.listCapped`, `followUp.yearLine` / `noneYear`, `targets.yearBandsNote`, `payroll.year*`), `tests/unit/format.test.ts`, `DECISIONS.md` (T-44).
- No SQL to paste on either site.

**Commands run (10 Dec 2026, local)**
| Command | Result |
|---|---|
| `npm run lint`, `npm run typecheck` | clean |
| `npm run check` | **43 files / 678 tests passed**, build OK |
| `npm run training:build` + `training:start` | training site rebuilt and running on port 3001; no server errors in its log |
| Browser (training site, staff account) | Checked: <ul><li>My Sales: All months 2026 shows the 5 training sales with year figures; picking All months from October reloaded to the year by itself; 2030 is empty; March 2026 shows the read-only strip.</li><li>Follow-up: December 2026 opens (the owner's crash is fixed); All months 2026 shows 3 rows with the month column and the year line.</li><li>Targets: All months 2026 shows the bands note and "Targets that include 2026". The Add Target window has From / To as Month + Year 2026–2036 (Cancel).</li><li>Payroll: opens on November 2026. All months 2026 lists the 12 months, with October and November Draft and their totals, plus the year total. Pay rule window: From month January 2027, years to 2036 (Cancel). Pay profile window: December 2026, years to 2036 (Cancel).</li><li>Reports (sales performance): Month report → All months → Year report; Year shows "All months"; Quarter shows "Quarter of" without All months; 2027–2036 greyed out.</li><li>Leave: All months 2026 by default with years to 2036; November 2026 shows "leave requests in November 2026"; Entitlements Year 2026–2036.</li></ul>Nothing was saved. |

**Next prompt (not executed):**
> Proceed with Redesign R7 only: Stock in the Sales Overview style.

## Redesign R7 — Stock — 10 Dec 2026

**Status:** ✅ **PASSED — accepted by the owner on 10 Dec 2026 (commit c545d1a, CI green).** User interface only; functions, logic, database and APIs unchanged. See T-45.

- **All four tabs:**
  - Same page frame as the other restyled pages; the tabs show at once while the tab loads.
  - Titled white boxes with counts.
  - Empty lists show the "nothing here" card.
  - Windows have Title Case titles: Receive Stock, Issue Stock, Cancel Issue, Record a Return, Record Refund Return, Request Adjustment, Approve / Reject Adjustment.
- **Overview:**
  - "Stock Waiting for Your Acceptance" is highlighted, with a count, and shows only when something is waiting, as before.
  - "Stock by Location" shows today's quantities, with "+n in transit".
- **Issue & receive:** "Stock Issued to Supervisors", with Receive stock and Issue stock in the box header and a count of issues.
- **Returns & adjustments:**
  - "Refund Devices to Collect" (highlighted while any are waiting) and "Record a Return".
  - "Adjustments" with Request adjustment in its header and a count.
  - The "faulty" checkboxes are choice boxes.
- **Report & history:**
  - From / To are filter pills with Show, plus "Back to this month" when changed. Same `from` / `to` address, still calendar dates.
  - "Stock Report".
  - "Received" and "Issued" with item chips; issued status as badges, and cancelled issues still crossed out.
  - "Stock by Location" on the end date.
  - A collapsible "Movement History" box.
  - Received / Issued sit side by side only on very wide screens, so their tables fit at 1440 px.
- **Changed (display only):**
  - `src/app/(app)/stock/`: `stock-shell.tsx`, `page.tsx`, `deliveries/page.tsx`, `returns/page.tsx`, `history/page.tsx`, `stock-ui.tsx` (window titles, date filter pills), new `stock-parts.tsx`.
  - `messages/en.json`: Title Case box and window titles, counts, "Back to this month"; `refunds.collectTitle` / `returnTitle` in Title Case.
  - `DECISIONS.md` (T-45).
- **Not changed:** `src/server`, `supabase`, `tests`, queries, actions, permissions, routes, stock rules (no stock below zero, acceptance, adjustments approval). No SQL to paste.

**Commands run (10 Dec 2026, local)**
| Command | Result |
|---|---|
| `npm run lint`, `npm run typecheck` | clean |
| `npm run check` | **43 files / 678 tests passed**, build OK |
| `npm run training:build` + `training:start` | training site rebuilt and running on port 3001 |
| Browser (training site, staff account) | Checked: <ul><li>Overview at 1440 px: Stock by Location shows Central Store and Andi Cige.</li><li>Issue & receive: 1 issue, Accepted badge, both buttons in the header. The Issue Stock window opened with a Title Case title and was closed.</li><li>Returns & adjustments: Refund Devices to Collect (1 to collect), Record a Return, Adjustments (0, with the "nothing here" card). The Record a Return window opened with the faulty choice box and was closed.</li><li>Report & history for this month (pills, empty Received / Issued cards) and for 01/10–10/12/2026: received 10 of each, issued 5 of each, Back to this month, Movement History opened with 13 rows. No box scrolls sideways at 1440 px.</li><li>Phone 375 (Returns, History) and tablet 834 (Issue & receive): the page never scrolls sideways.</li></ul>Nothing was saved. |

**Next prompt (not executed):**
> Proceed with Redesign R8 only: Audit and Reports in the Sales Overview style.

## Redesign R8 — Audit and Reports — 10 Dec 2026

**Status:** ✅ **PASSED — accepted by the owner on 10 Dec 2026 (commit b00532b, CI green).** User interface only; functions, logic, database and APIs unchanged. See T-46.

- **Audit — Cases, Events, Rules:**
  - The page frame matches the other restyled pages; the tabs show at once.
  - Cases: the status filter is a pill (Open + under review, each status, All) with "Clear filters".
    - The alert-email line is a white strip.
    - The cases table sits in a "Cases" box with a count.
    - The New Case window has a Title Case title.
  - Events: the rule filter is a pill; the event cards sit in an "Events" box with a count.
  - Rules: one titled box per rule, with its on/off badge in the header and its settings below. "Switched on" is a choice box. Two columns on wide screens.
- **Audit case page:**
  - Back link and a header card: case number, title, rule and status.
  - "Case Details" and "Actions" side by side on wide screens.
  - Then "Who and What", "Linked Sales" (with a count), "Events" and "History".
- **Reports:**
  - Report list: one white card per report, with an icon, a description, a download note and "Open →".
  - One report:
    - A header card with the name, description, downloads and the "Made at" line.
    - The filters as pills: Period, Month and Year with All months, City, Branch, Product, Plan, Agent, Status, Rule, Group by, and Reset.
    - "Totals" and "The Sales and Records Behind the Totals" boxes with a row count, and the "nothing here" card when empty.
  - A refused period now shows its message inside the page, with the filters still there to fix it. Before, the whole page was replaced and you had to go back.
  - Downloaded file headings are unchanged.
- **Changed (display only):**
  - `src/app/(app)/audit/`: `page.tsx`, `events/page.tsx`, `rules/page.tsx`, `rules/rules-editor.tsx`, `cases/[id]/page.tsx`, `audit-ui.tsx`, `case-forms.tsx`, new `audit-shell.tsx` and `audit-filters.tsx`.
  - `src/app/(app)/reports/`: `page.tsx`, `[report]/page.tsx`, `report-filters.tsx`, `report-table.tsx`.
  - `src/components/month-year-pills.tsx`: the pills can grey out future months for reports, as the boxes already did.
  - `messages/en.json`, `DECISIONS.md` (T-46).
- **Not changed:**
  - `src/server`, `src/app/api`, `supabase`, `tests`.
  - Queries, actions, permissions, audit rules, report numbers, and the download contents and headings.
  - No SQL to paste.

**Commands run (10 Dec 2026, local)**
| Command | Result |
|---|---|
| `npm run lint`, `npm run typecheck` | clean |
| `npm run check` | **43 files / 678 tests passed**, build OK |
| `npm run training:build` + `training:start` | training site rebuilt and running on port 3001 |
| Browser (training site, staff account) | Checked at 1440 px:<ul><li>Audit Cases with All: 2 cases, the email strip, and the pill with Clear filters. The New Case window opened ("Open an Audit Case") and was closed.</li><li>Case #2: header card, Case Details / Actions side by side, Who and What, Events, History. Nothing pressed.</li><li>Events: 1 event, rule pill with 13 choices.</li><li>Rules: 12 rule boxes in two columns, with the Switched on choice box.</li><li>Reports list: 10 cards.</li><li>Sales performance for October 2026: pills, Totals (3 units, $75.00) and 3 rows, downloads in the header.</li><li>A custom period with start after end shows the message with the filters still there and no downloads.</li><li>Phone 375: the report and Case #2. The page never scrolls sideways.</li></ul>Nothing was saved or downloaded. |

**Next prompt (not executed):**
> Proceed with Redesign R9 only: KoboToolbox Surveys in the Sales Overview style.

## Redesign R9 — KoboToolbox Surveys — 10 Dec 2026

**Status:** ✅ **PASSED — accepted by the owner on 10 Dec 2026 (commit 80db43d, CI green).** User interface only; functions, logic, database, APIs and the KoboToolbox sync unchanged. See T-47.

- **Overview and Integration:**
  - The page frame matches the other restyled pages; the Overview / Integration tabs show at once.
  - Overview: filter pills (Period, Show by), four figure tiles, then "ISP Market Share", "SOGASHO Customer Status" and "SOGASHO Service" as titled boxes of small tiles.
    - "Surveys Compared" table, "Submissions Over Time" and "Submissions per Survey" charts in titled boxes, and the counting note as a white strip.
  - Integration: one titled box per survey with its status badge, the sync lines and the buttons; "Sync History" box.
    - The Reload all and Switch on / off pop-ups have Title Case titles.
- **One survey:**
  - "← Overview" link, the five surveys as a white switcher strip, the status badge and the survey tabs.
  - Dashboard: survey name and last-sync line, filter pills, figure tiles (Submissions and the leads tile open their lists), the three KPI boxes, "Submissions Over Time", one box per question, "Enumerators", "Map" and "Data Quality" (each warning is a row with an icon).
  - Submissions and Leads: all filters as pills (each answer filter, Search, "Include test entries", "Include deleted in Kobo", "Clear filters"); the "Showing: …" quality filter is a tinted chip with "Show all".
    - The list sits in a "Submissions" box (Leads: the list's own title) with the count and the Excel / CSV buttons; "nothing here" card when empty.
    - Leads: the lead lists as a switcher strip and the list's explanation as a white strip.
    - The CRM verification cells are unchanged.
  - One submission: back link, header card with the badges, Open in Google Maps and Mark as test, then the "Answers" box.
  - Fields and history: survey name and line, "Form Fields" box with the form-version pill, the kind counts as chips, the field table, then "Sync History" and "Records with Problems".
- **Display fixes:** long answers (e.g. a zone name), field names, answer choices and sync problems now wrap inside their column. Before, some ran over the next column or made the table scroll sideways.
- **Changed (display only):**
  - `src/app/(app)/surveys/`: `page.tsx`, `integration/page.tsx`, `[key]/page.tsx`, `[key]/submissions/page.tsx`, `[key]/submissions/[id]/page.tsx`, `[key]/leads/page.tsx`, `[key]/fields/page.tsx`, `[key]/fields/version-picker.tsx`, `parts.tsx`, `survey-filters.tsx`, `survey-kpis.tsx`, `survey-list.tsx`, `survey-parts.tsx`, `surveys-ui.tsx`.
  - `src/components/dashboard/overview.tsx` (a tile's note can have two lines), `src/components/pill-select.tsx` (optional `pillClassName`; a long value shortens with "…").
  - `messages/en.json` (Title Case survey titles; page-only `surveys.list.panelTitle` and `surveys.leads.panel`), `DECISIONS.md` (T-47).
- **Not changed:**
  - `src/server`, `src/app/api`, `src/lib`, `supabase`, `tests`, `verify-cells.tsx`.
  - The KoboToolbox sync, stored submissions, queries, actions, permissions, figures, filters' addresses, and the download contents and headings.
  - No SQL to paste.

**Commands run (10 Dec 2026, local)**
| Command | Result |
|---|---|
| `npm run lint`, `npm run typecheck` | clean |
| `npm run check` | **43 files / 678 tests passed**, build OK (run again after the column fixes: same result) |
| `npm run training:build` + `training:start` | training site rebuilt and running on port 3001 |
| Browser (training site, staff account) | Checked at 1440 px:<ul><li>Overview: 6 submissions, the three KPI boxes, Surveys Compared (no side-scroll), both charts.</li><li>Integration: 5 survey boxes and Sync History (no side-scroll). The Reload all pop-up opened ("Reload Every Submission") and was closed with Close.</li><li>Hargeisa dashboard: 6 tiles, KPI boxes, 12 question boxes, Enumerators, Map, Data Quality with 3 warnings.</li><li>A Data Quality link opened Submissions with the "Showing: …" chip. Choosing a Customer type reloaded with the same address as before; "Clear filters" reset every pill.</li><li>One submission: header card and Answers. Mark as test was not pressed.</li><li>Hargeisa SME Leads: two lead lists, the zone now wraps.</li><li>Fields and history: version pill, chips, field table and Sync History (no side-scroll).</li><li>Phone 375: Overview, Integration, Dashboard, Submissions, one submission, Leads and Fields. The page never scrolls sideways.</li></ul>Nothing was saved, synced or downloaded. |

**Next prompt (not executed):**
> Proceed with Redesign R10 only: Payroll and Leave in the Sales Overview style.

## Redesign R10 — Payroll and Leave — 10 Dec 2026

**Status:** ✅ **PASSED — accepted by the owner on 10 Dec 2026 (commit 5c95de7, CI green).** User interface only; functions, logic, database and APIs unchanged. See T-48.

- **Payroll (Finance, Auditor, Super Admin):**
  - The page frame matches the other restyled pages. The Payroll / Payroll profiles / Pay rules tabs show above the loading placeholder, still only to Finance and Super Admin.
  - Payroll month and Year are pills with All months; the month it opens on (last month) shows untinted.
  - Header card: the month, its status badge, "Calculated …" / "Finalized …", Excel and PDF, and the Calculate / Send for review / Back to draft / Finalize buttons.
  - Six figure tiles (People, Eligible units, Revenue, Incentives, Salaries, Gross pay), three per row on computers so large amounts fit.
  - The "lines need attention" box has the warning border and icon; the sheet sits in a "Payroll Sheet" box with a search pill and a Region pill; a person's breakdown opens as before.
  - All months: the "Payroll in …" box with each month's status and totals.
  - "Not calculated" and empty months are notice cards.
- **My Payslips (agents):** the list sits in a "My Payslips" box with a count, or the "nothing here" card.
- **Payroll Profiles and Pay Rules:**
  - Profiles: the missing-profile note is an amber warning strip; the list sits in a "Payroll Profiles" box with a count.
  - Rules: "Pay Rules" box (with the part-month note) and "Payroll Groups" box with Add group.
  - The Edit profile, Change pay rule and Payroll group pop-ups have Title Case titles; "In use" is a choice box.
- **Leave:**
  - Requests (Super Admin): "Waiting for a Decision" and "Leave Requests in …" boxes with counts; Month, Year and Status are pills in the second box's header.
  - Requests (employees): Month and Year pills and Request leave; "Annual Leave" and "Sick Leave" figure boxes side by side; "My Requests" box.
  - Entitlements: Year pill, the missing-days note as an amber warning strip, and the "Annual Leave Days in …" box.
  - The Request, Approve, Reject, Cancel and Annual Leave Days pop-ups have Title Case titles.
- **Changed (display only):**
  - `src/app/(app)/payroll/`: `page.tsx`, `payroll-shell.tsx`, `payroll-ui.tsx`, `profiles/page.tsx`, `profiles/profile-ui.tsx`, `rules/page.tsx`, `rules/rules-ui.tsx`.
  - `src/app/(app)/leave/`: `page.tsx`, `leave-shell.tsx`, `leave-ui.tsx`, `entitlements/page.tsx`.
  - `src/components/info-strip.tsx` (optional warning tone), `src/components/month-year-pills.tsx` (optional `openingMonth`; the unused Month / Year boxes removed).
  - `messages/en.json` (Title Case titles; new box titles and count lines), `DECISIONS.md` (T-48).
- **Not changed:**
  - `src/server`, `src/app/api`, `src/lib`, `supabase`, `tests`.
  - Pay calculation, the finalize lock, leave days, balances, approvals, documents, permissions, and the payslip / payroll downloads.
  - No SQL to paste.

**Commands run (10 Dec 2026, local)**
| Command | Result |
|---|---|
| `npm run lint`, `npm run typecheck` | clean |
| `npm run check` | **43 files / 678 tests passed**, build OK. One run had `tests/db/sql-editor.test.ts` time out at 30 s while the training site was running; alone it passed (4 tests, 5 s) and the full check then passed. |
| `npm run training:build` + `training:start` | training site rebuilt and running on port 3001 |
| Browser (training site, staff account) | Checked at 1440 px:<ul><li>Payroll November 2026: header card (Draft), six tiles, Payroll Sheet with search and Region pills. The Recalculate pop-up ("Calculate Payroll") opened and was cancelled.</li><li>All months 2026: 12 months with status and totals.</li><li>Payroll Profiles: 2 people, the amber note, Edit profile pop-up opened and cancelled.</li><li>Pay Rules: 4 rules and Payroll Groups; the Add group pop-up opened ("Payroll Group", In use choice box) and was cancelled.</li><li>Leave Requests: Waiting for a Decision (none) and Leave Requests in 2026; choosing Status = Rejected reloaded with `?month=2026&status=rejected`.</li><li>Entitlements 2026: 2 people, the amber note; the Annual Leave Days pop-up opened and was cancelled.</li><li>Phone 375: Payroll, Profiles, Rules, Leave and Entitlements. The page never scrolls sideways; a $123,456.00 tile still fits.</li></ul>Not checked: an agent's My Payslips and My Leave views (needs an agent sign-in). Nothing was saved, calculated or downloaded. |

**Next prompt (not executed):**
> Proceed with Redesign R11 only: Administration (Users, Teams, Roles, Products, Settings, Brand check) in the Sales Overview style.

## Survey downloads with verification columns — 10 Dec 2026

**Status:** ✅ **PASSED — accepted by the owner on 10 Dec 2026 (commit 0490d22, CI green).** Owner request: "i need to be able to download the added column with the report as well in all the survey". See T-49.

- **What changed:** the Excel and CSV downloads of a survey's Submissions now include CRM Verification Status, Former SOGASHO Customer History, Follow-up Team Index and Assigned Branch, in the same place and with the same wording as the Submissions page. All five surveys.
- **Changed:** `src/server/kobo/export.ts` (the four columns), `src/app/api/surveys/[key]/export/route.ts` (reads the saved values in batches), new `tests/unit/kobo-export.test.ts` (5 tests), `DECISIONS.md` (T-49).
- **Not changed:** the database, permissions, the Kobo sync and stored Kobo answers, the verification cells on the page, Leads downloads. No SQL to paste.

**Commands run (10 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run tests/unit/kobo-export.test.ts` | 5 passed |
| `npm run check` | **44 files / 683 tests passed**, build OK |
| `npm run training:build` + `training:start` | training site rebuilt and running on port 3001 |
| Training site, staff account | Hargeisa SME Submissions CSV (read in the page, not saved): status 200, the four columns between "Zone Address" and "Submitted by", the row shows Pending Verification / Pending Verification / (empty) / Unassigned as on the page. This added one line to the training site's export log. |

## KoboToolbox surveys report in Reports — 10 Dec 2026

**Status:** ✅ **PASSED — accepted by the owner on 10 Dec 2026 (commit c4449c7, CI green). The owner pasted the SQL on both sites.** Owner request: "also in the report add kobo survey card report". The owner chose "Totals + submissions" and "Same as survey pages". See T-50.

- **The report:** a "KoboToolbox surveys" card in Reports with Period and Survey filters and Excel / CSV / PDF downloads.
  - "By Survey": per survey — submissions, have internet, SOGASHO share, leads, Verified – Active, Verified – Expired, Not Found, Pending Verification, with Index Number, with branch — and a total line.
  - Below: every submission with survey, time, Kobo id, name, phone, area, provider, service, enumerator and the four verification columns.
- **Who:** people who may open Reports and see the survey pages (Super Admin at release); downloads also need *Export survey data*.
- **Also fixed:** survey downloads stopped at 1,000 rows (the API's row limit); they now read every row, up to 50,000.
- **Changed:**
  - Database: `supabase/migrations/20261218090000_survey_report.sql` (+ `supabase/sql-editor/20261218090000_survey_report.sql`, `supabase/fresh-project/all_changes_in_order.sql`).
  - `src/lib/reports.ts` (the report and its Survey filter), new `src/server/reports/surveys.ts`, `src/server/reports/data.ts`, `src/server/kobo/dashboard.ts` (paged readers), `src/app/api/reports/[report]/route.ts`, `src/app/api/surveys/[key]/export/route.ts`, `src/app/(app)/reports/page.tsx`, `[report]/page.tsx`, `report-filters.tsx`, `messages/en.json`.
  - Tests: new `tests/db/survey-report.test.ts` (6), `tests/unit/kobo-export.test.ts` (+3), `tests/db/reports.test.ts` (Super Admin's list now includes the report).
  - Docs: `docs/06-operations/reports.md`, `DECISIONS.md` (T-50).
- **Not changed:** the Kobo sync, stored Kobo answers, verification values, other reports and their permissions.

**Commands run (10 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run` (new and changed test files) | 6 + 8 + 17 passed |
| `npm run db:sql-editor` | paste file written: `supabase/sql-editor/20261218090000_survey_report.sql` |
| `npm run check` | **45 files / 692 tests passed**, build OK |
| `npm run training:build` + `training:start` | training site rebuilt and running on port 3001 |
| Browser (training site, before the SQL paste) | Reports list shows the 10 reports as before; Sales performance opens normally; /reports/surveys shows No Access until the database knows the report. |
| Browser (training site, after the owner's paste, staff account) | Checked at 1440 px:<ul><li>Reports shows 11 cards, with "KoboToolbox surveys".</li><li>December 2026, all surveys: By Survey with the five surveys and a Total (6 submissions, 50 % have internet, 33 % SOGASHO share, 1 lead, 1 Not Found, 5 Pending, 1 with Index Number, 1 with branch), and the 6 submissions below with their verification values.</li><li>Survey = Hargeisa SME reloaded with `?survey=hargeisa_sme`: one line, no total, 1 submission.</li><li>Its CSV (read in the page, not saved): status 200, file `sogasho-surveys-….csv`, the filters line "Survey: Hargeisa SME", the 13 columns and the row (Not Found, Former SOGASHO Customer, Index, branch). This added one line to the training export log.</li><li>Phone 375: the page never scrolls sideways.</li></ul>After the first look: the rows box title ("The Submissions Behind the Totals"), the Kobo id shown without commas, and the By Survey headings on two lines so the table fits — then `npm run check` again (45 files / 692 tests, build OK) and training rebuilt. Not checked in the browser: the Outdoor site (needs the owner's sign-in). |

**Owner steps:** paste `supabase/sql-editor/20261218090000_survey_report.sql` into the SQL Editor of **Outdoor** and of **Outdoor Training**. Then the card appears for Super Admin and the report can be checked in the browser.

> Proceed with Redesign R11 only: Administration (Users, Teams, Roles, Products, Settings, Brand check) in the Sales Overview style.

## Redesign R11 — Administration — 10 Dec 2026

**Status:** ✅ **PASSED — accepted by the owner on 10 Dec 2026 (commit 3a3d417, CI green).** User interface only; functions, logic, database and APIs unchanged. See T-51.

- **Users, Teams, Roles & permissions:**
  - The page frame matches the other restyled pages; the three tabs show at once.
  - Users: search and Status pills (their own row on phones) and Add user; the list in a "People" box with a count. The Add / Edit user pop-up has Title Case titles and choice boxes for the type and the roles. The temporary-password box is restyled.
  - Teams: a "Teams" box with Add team and a count; Edit team has a choice box for Active.
  - Roles: a "Permissions by Role" box. The Permission column stays pinned; the table still scrolls sideways (nine roles).
- **Products & prices:** "Products", "Plans" and "Price History" boxes with their Add buttons; the Product filter is a pill; the read-only note is a white strip. The Product / Plan / Price pop-ups have Title Case titles.
- **Settings:**
  - General: one titled box per group (Payroll, Sales, Performance Bands, Calendar, Leave, Sign-in); week days as chips; on/off as a choice box.
  - Branches and Districts: a City pill, Add, and a box with a count.
  - Lists: "Customer Types" and "Stock Items" boxes.
  - Public Holidays: a box with Add and a count.
  - Pilot Readiness: a City pill (same `?city=` address, reloads on change), a header card with the Ready / Not ready badge, then "Setup in the System", "Opening Stock" and "Server Settings".
- **Brand check:** titled boxes; its text now comes from `messages/en.json`, and the typography note says Title Case (D-55). A figure tile and an empty-state card are shown as samples.
- **Changed (display only):**
  - `src/app/(app)/users/`: `page.tsx`, `users-table.tsx`, `user-dialog.tsx`, `password-reveal.tsx`, `teams/page.tsx`, `teams/teams-view.tsx`, `roles/page.tsx`, `roles/role-matrix.tsx`, new `users-shell.tsx`.
  - `src/app/(app)/products/`: `page.tsx`, `products-view.tsx`.
  - `src/app/(app)/settings/`: `settings-shell.tsx`, `general-settings.tsx`, `places-view.tsx`, `lists/lists-view.tsx`, `holidays/holidays-view.tsx`, `readiness/page.tsx`, new `readiness/readiness-city.tsx`.
  - `src/app/(app)/design-system/page.tsx`, `messages/en.json`, `DECISIONS.md` (T-51).
- **Not changed:**
  - `src/server`, `src/app/api`, `src/lib`, `supabase`, `tests`.
  - Users, passwords, permissions, teams, products, prices, settings values and readiness checks.
  - No SQL to paste.

**Commands run (10 Dec 2026, local)**
| Command | Result |
|---|---|
| `npm run lint`, `npm run typecheck` | clean |
| `npm run check` | **45 files / 692 tests passed**, build OK (again after the phone fix: same) |
| `npm run training:build` + `training:start` | training site rebuilt and running on port 3001 |
| Browser (training site, staff account) | Checked at 1440 px:<ul><li>Users: 3 people, pills and Add user; the Add a User pop-up (9 choice boxes) opened and was cancelled.</li><li>Teams: 1 team; Edit Team opened and was closed.</li><li>Roles: 47 permissions; scroll with the pinned column.</li><li>Products: Products, Plans, Price History; Product = FTTH showed only FTTH plans; Edit Plan opened and was closed.</li><li>Settings General: 6 boxes, 15 settings; Branches (16), Districts (1), Lists, Public Holidays (none; Add a Public Holiday opened and was closed).</li><li>Pilot Readiness: choosing Berbera reloaded with `?city=…` and "Go-live Checks — Berbera".</li><li>Brand check: 6 boxes, 14 colours.</li><li>Phone 375: all 11 pages; the page never scrolls sideways. The Users search was squeezed next to Add user, so the filters now take their own row on phones.</li></ul>Nothing was saved, created, disabled or reset. |

**Next prompt (not executed):**
> Proceed with Redesign R12 only: sign-in, verify, change password, loading, error, not-found and no-access pages in the Sales Overview style.

## Redesign R12 — Sign-in and system screens — 10 Dec 2026

**Status:** ✅ **PASSED — accepted by the owner on 10 Dec 2026 (commit fab1347, CI green).** User interface only; functions, logic, database and APIs unchanged. See T-52. This was the last redesign phase: R1–R12 are all accepted.

- **Sign-in steps:** Sign in, Verify (SMS code) and Change password share one frame: the brand strip and a white card with the logo, on the app's light-grey page background.
  - Title Case titles: "Sign In", "Enter Your Code", "Choose a New Password".
  - Verify and Change password have an icon tile above the title; the code box is bolder; "Send a new code" is a full-width link button.
- **System screens:**
  - Page not found and Something went wrong use the same card, with an icon tile, the Title Case title and the button (Back to dashboard / Try again).
  - Loading: the top bar and a placeholder with the same shape and spacing as the restyled pages.
  - No access: unchanged (already the notice card since R2).
- **Changed (display only):** new `src/components/layout/centered-card.tsx`; `src/app/(auth)/layout.tsx`, `login/page.tsx`, `verify/page.tsx`, `verify/verify-form.tsx`, `change-password/page.tsx`; `src/app/not-found.tsx`, `src/app/error.tsx`, `src/app/(app)/loading.tsx`; `messages/en.json`; `DECISIONS.md` (T-52).
- **Not changed:** `src/server`, `src/app/api`, `src/lib`, `supabase`, `tests`; sign-in, passwords, SMS codes, code expiry and retries, the forced password change, sign-out and access. No SQL to paste.

**Commands run (10 Dec 2026, local)**
| Command | Result |
|---|---|
| `npm run lint`, `npm run typecheck` | clean |
| `npm run check` | **45 files / 692 tests passed**, build OK (again after the grey background: same) |
| `npm run training:build` + `training:start` | training site rebuilt and running on port 3001 |
| Browser | Page not found (training site, a wrong address, status 404): the card with "Page Not Found" and Back to dashboard, at 1440 px and 375 px. Sign In (local Outdoor dev site, signed out): the card with "Sign In", both boxes 44 px high, at 1440 px and 375 px; nothing typed. A signed-in page still opens normally. The page never scrolls sideways. Not checked in the browser: Verify and Change password (they need a real sign-in, which only the owner does), Something went wrong (needs a failing page) and the loading placeholder (shows only while a page loads); all are built and type-checked. |

**Owner step:** sign in once on the training site to see Verify (and Change password if that account must change its password).

**Next prompt (not executed):**
> Proceed with Phase 19 only: performance and recognition.

> Proceed with Phase 19 only: performance and recognition.

## Phase 19 — Performance and recognition — 10 Dec 2026

**Status:** ✅ **PASSED — accepted by the owner on 10 Dec 2026 (commit 4bba486; CI green on 343a4d2 — see the CI note below). The owner pasted the SQL on both sites.** Owner decisions before building: D-56 (keep today's permissions) and D-57 (Sales Agents only). Technical choices: T-53.

- **Agent performance page** (`/performance`, the menu item is now open):
  - Month and Year (with All months) and City filters; a line explaining how ranking works; a strip saying whether the month is **Final** (frozen with payroll) or **Provisional** (this month so far).
  - Tiles: Best Agent (Your Place for agents), Agents Ranked, Top Product, Top Branch.
  - **Leaderboard**: place, agent (team · city), eligible units, revenue, band, title (Best Agent / Hall of Fame / Champion; "provisional" before the month is final).
  - **Recognition History**: the Best Agent of each of the last 12 finalized months with title and months in a row. All months shows the year's titles and tops.
- **Ranking and titles** (FR-PERF-01…04, D-19): Sales Agents only (D-57); eligible units, then revenue, then the earlier approval of the last counted unit; agents with a Confirmed Issue case that month left out; titles frozen when payroll is finalized.
- **Access** (D-56): agents see only themselves, Team Leaders their team, Auditor and Super Admin everyone — enforced in the database. **Fixed:** the frozen ranking table could be read in full by anyone with the performance permission; it now follows the scope.
- **Payroll finalize** now freezes the ranking through `app.freeze_rankings` (with the full tie-break, the exclusions and the title); nothing else in payroll changed.
- **Changed:**
  - Database: `supabase/migrations/20261219090000_performance.sql` (+ `supabase/sql-editor/20261219090000_performance.sql`, `supabase/fresh-project/all_changes_in_order.sql`).
  - App: new `src/app/(app)/performance/page.tsx`, `performance-filters.tsx`, `src/server/performance/queries.ts`; `src/lib/navigation.ts` (`COMPLETED_PHASE = 19`); `messages/en.json`.
  - Tests: new `tests/db/performance.test.ts` (10).
  - Docs: new `docs/06-operations/performance.md`; `docs/04-quality/traceability-matrix.md`; `DECISIONS.md` (D-56, D-57, T-53).

**Commands run (10 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run tests/db/performance.test.ts tests/db/payroll.test.ts` | 10 + 25 passed (payroll finalize still passes with the new freeze) |
| `npm run db:sql-editor` | paste file written: `supabase/sql-editor/20261219090000_performance.sql` |
| `npm run check` | **46 files / 702 tests passed**, build OK |
| `npm run training:build` + `training:start` | training site rebuilt and running on port 3001 |
| Browser (training site, before the SQL paste) | The menu shows **Agent performance** (no longer greyed out); other pages open normally. The page itself needs the SQL paste. |
| Browser (training site, after the owner's paste, Super Admin) | Checked at 1440 px:<ul><li>December 2026: no eligible sales yet — empty cards, no error.</li><li>October 2026 (payroll not finalized): "Provisional" strip; farhan adan #1 with 2 eligible units and "Best Agent · provisional"; Andi Cige (Team Leader and agent) left out (D-57); Top Product FTTA, Top Branch Adna.</li><li>City = Berbera reloaded with `?month=2026-10&city=…` and showed no ranked agent.</li><li>All months 2026: "Titles in 2026" (no finalized month yet) and the year's top product and branch.</li><li>Phone 375: the page never scrolls sideways.</li></ul>After the first look: "1 eligible unit" (singular) and a clearer provisional note for past months not yet finalized; `npm run check` again — 46 files / 702 tests, build OK; training rebuilt. Not checked in the browser: an agent's and a Team Leader's own view (needs their sign-in; covered by the scope tests) and a finalized month (no month finalized on the training site; covered by the freeze tests). |

**UAT evidence (tests/db/performance.test.ts):** UAT-39 streak fixture — #1 for 1, 2, 3, 4, 5 months then not #1 gives Best Agent, Best Agent, Hall of Fame, Champion, Champion, reset; UAT-27 — ties decided by revenue then the earlier last approval, Team Leader and Confirmed-Issue agent left out, scope (agent / Team Leader / Super Admin), refusals (no permission, anon, future month), provisional current month.

**CI note (corrected 11 Dec 2026):** the "checks" job failed once on 4bba486, in an older test, `tests/db/change-log.test.ts` — not in Phase 19 code. That test sorted a record's history by time and then alphabetically, so when the insert and update got the same timestamp on a fast machine, UPDATE came before INSERT. The same code passed on the next commit (343a4d2). The test now breaks ties in the order insert → update → delete, and a new case forces identical timestamps to prove it (9 tests in that file; `npm run check` 46 files / 703 tests). It was first reported here as "CI green" on 4bba486 by mistake.

**Owner steps:** paste `supabase/sql-editor/20261219090000_performance.sql` into the SQL Editor of **Outdoor** and of **Outdoor Training**; then the page can be checked in the browser.

**Next prompt (not executed):**
> Proceed with Phase 20 only: QA, security review, UAT and production cutover.

> Owner: "let's start with this first" — Voucher Management, step V1 (campaigns and generation).

## Voucher Management V1 — Campaigns and vouchers — 11 Dec 2026

**Status:** ✅ **Accepted by owner 11 Dec 2026** ("Accept V1"); both SQL files pasted on Outdoor and Outdoor Training. **PASSED** — CI green on bad5ca7 (checks, supabase-db, secret-scan, migrate-staging). Decisions: D-58 (spec answers, incl. sale from a redeemed voucher for V4), T-54.

- **New campaign:** name, **Total number of vouchers** (required), customer type (New / Existing / Expired customers), voucher type (offer), start and expiry dates. Creating it generates exactly that many vouchers, each with a unique voucher code (e.g. SG-7KQ4M-X2PHD) and a unique QR identity.
- **Never more than approved:** generation refuses to go past the approved quantity. **Raise quantity** needs Super Admin, a new higher total and a reason; it is recorded (Quantity Changes) and the extra vouchers are generated at once.
- **Campaign page:** counters — Generated, In stock (unallocated), With agents (allocated), With customers (distributed), Redeemed, Expired, Active, Remaining — the quantity history and the voucher list (code and status). Name and dates can be edited any time; customer type and offer only while all vouchers are still in stock.
- **All customers (owner, 11 Dec 2026):** a campaign can also be for All customers (new, existing and expired) — migration `20261220100000_voucher_all_customers`.
- **Redesign style (owner, 11 Dec 2026):** New and Edit campaign are full pages laid out like New Sale (sections on the left; customer type and offer as choice cards; a sticky summary with the vouchers to generate, offer, validity and the main button). Raise Quantity shows Approved now → New total. All new screens follow the R1–R12 style.
- **Vouchers list page** (new menu item **Vouchers**, Super Admin at release): running campaigns, totals, and each campaign's counters.
- **Settings → Lists → Voucher Offers:** "Pay 2 Months, Get 1 Month Free" and "Free Activation" to start; Super Admin can add, rename or switch off offers.
- **Not in V1 (next steps):** giving vouchers to agents and customers (V2), QR images, card design and PDF (V3), branch verification and redemption (V4), reports (V5).
- **Changed:**
  - Database: `supabase/migrations/20261220090000_vouchers.sql` (+ `supabase/sql-editor/20261220090000_vouchers.sql`, `supabase/fresh-project/all_changes_in_order.sql`).
  - App: new `src/app/(app)/vouchers/` (`page.tsx`, `new/page.tsx`, `[id]/page.tsx`, `[id]/edit/page.tsx`, `campaign-form.tsx`, `vouchers-ui.tsx`, `voucher-labels.ts`), `src/server/vouchers/` (`queries.ts`, `actions.ts`), `src/app/(app)/settings/lists/voucher-offers.tsx` and `lists/page.tsx`, `src/lib/navigation.ts`, `messages/en.json`.
  - Tests: new `tests/db/vouchers.test.ts` (7).
  - Docs: `DECISIONS.md` (D-58, T-54).

**Commands run (11 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run tests/db/vouchers.test.ts` | 8 passed |
| `npm run db:sql-editor` | paste file written: `supabase/sql-editor/20261220090000_vouchers.sql` |
| `npm run check` | **47 files / 711 tests passed**, build OK |
| `npm run training:build` + `training:start` | training site rebuilt and running on port 3001 |

**Owner steps:** paste `supabase/sql-editor/20261220090000_vouchers.sql` (done) and then `supabase/sql-editor/20261220100000_voucher_all_customers.sql` into the SQL Editor of **Outdoor** and of **Outdoor Training**; then sign in on the training site so the pages can be checked.

> Owner: "Agree, build V2" (12 Dec 2026), with the five recommendations: take back unused cards (reason), cancel a wrong handout before redemption (reason), revoke lost / stolen cards (Super Admin only), Team Leaders also hand out, handing out allowed before the start date and stopped after expiry. All screens in the R1–R12 style.

## Voucher Management V2 — Allocation and handing out — 12 Dec 2026

**Status:** ✅ **Accepted by owner 12 Dec 2026** ("Accept V2, report in V5"); the SQL was pasted on Outdoor and Outdoor Training. **PASSED** — CI green on 33f76f2 (checks, supabase-db, secret-scan, migrate-staging). The owner asked for a voucher download report; agreed to build it once in V5 (one row per card: code, card #, status, agent, customer, city, dates, plus the V3 print batch and V4 redemption columns; Excel, CSV and PDF through Reports, with a Download button on each campaign page). Decisions: D-58, T-55.

- **Allocate Vouchers** (Super Admin; Team Leader for their own team): choose a campaign (option cards with cards in stock), an agent and a number. The agent gets the **next cards in order** (e.g. #101–150), so everyone can see who holds which card. Summary card: cards to allocate, to whom, offer, valid until, in stock after.
- **Give Voucher** (agent or Team Leader): type the card code (suggestions from the cards you hold), customer name, 063 / 065 phone and city. The system checks: the card is yours and still held, the campaign has not ended, the customer fits (New / Existing / Expired / All), and one voucher per customer per campaign. Known phones link to the existing customer.
- **My Vouchers:** cards I hold, given to customers, redeemed; per campaign the card range and each card with its customer.
- **Campaign page:** Allocate button, **Agents** table (holding with card range, given out, redeemed, revoked, **Take back**), voucher list with agent and customer, **code search**, **Cancel handout** (Team Leader / Super Admin) and **Revoke** (Super Admin).
- Every step is recorded in the voucher history; take back, cancel and revoke need a reason.
- Super Admin does not hand out vouchers (does not sell): never allocated cards, no My Vouchers menu.
- **Changed:**
  - Database: `supabase/migrations/20261221090000_voucher_distribution.sql` (+ `supabase/sql-editor/20261221090000_voucher_distribution.sql`, `supabase/fresh-project/all_changes_in_order.sql`).
  - App: new `src/app/(app)/vouchers/allocate/`, `give/`, `mine/`; `vouchers/page.tsx`, `[id]/page.tsx`, `vouchers-ui.tsx`, `voucher-labels.ts`; `src/server/vouchers/queries.ts`, `actions.ts`; `src/lib/navigation.ts` (My vouchers), `src/components/layout/sidebar-nav.tsx` (most specific entry highlighted), `permitted-nav.tsx`; `messages/en.json`.
  - Tests: new `tests/db/voucher-distribution.test.ts` (11); `tests/db/vouchers.test.ts` (allocated test row now has a holder).
  - Docs: `DECISIONS.md` (T-55).

**Commands run (12 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run tests/db/vouchers.test.ts tests/db/voucher-distribution.test.ts` | 19 passed |
| `npm run db:sql-editor` | paste file written: `supabase/sql-editor/20261221090000_voucher_distribution.sql` |
| `npm run check` | **48 files / 722 tests passed**, build OK |
| `npm run training:build` + `training:start` | training site rebuilt and running on port 3001 |

**Browser check (12 Dec 2026, training site, signed in as Super Admin):** created "V2 Test Campaign" (20 cards, All customers); allocated 5 to a training agent → "5 cards (#1–#5) allocated", stock 15; campaign page Agents table showed #1–5; Take back 1 → card #5 back in stock, agent holds #1–4; code search found one card; Revoke → card Revoked, Remaining 19. Fixed: take-back summary label (Holding) and "1 voucher matches". Agent side (Give Voucher, My Vouchers) covered by the database tests; to be tried by the owner as an agent.

**Owner steps:** paste `supabase/sql-editor/20261221090000_voucher_distribution.sql` into the SQL Editor of **Outdoor** and of **Outdoor Training**; then test on the training site (allocate to an agent, sign in as that agent, give a voucher).

## Voucher Management V3 — Design & Print — 12 Dec 2026

**Status:** ✅ **Accepted by owner 12 Dec 2026** ("Accept V3"); the SQL was pasted on Outdoor and Outdoor Training; browser-checked. **PASSED** — CI green on 3efbf1c (checks, supabase-db, secret-scan, migrate-staging). The owner considered a shorter code format (SG-D2D-0000) and chose to keep the current random SG-XXXXX-XXXXX codes. Owner: "Agree, build V3" (QR link on a Sogasho web address set in Print settings, personalised cards too, Super Admin only, optional campaign picture) and the two inspiration pictures (ticket coupon, receipt-style form). Decisions: D-58, T-56.

- **Design & Print** (new menu entry under Vouchers, Super Admin): print batches with status, cards printed, batches at the printer, cards not yet printed; a warning while no QR web address is set.
- **New Print Batch** (full page in the New Sale style): campaign; blank or personalised cards and an optional card-number range; design **Ticket** (coloured band with VOUCHER, notches and tear line), **Form** (black panel with the white logo, labelled boxes for Name / Phone / City / Agent, card No) or **Artwork** (campaign picture or the SO! pattern); brand colour; offer headline and short description; which customer details appear (empty write-in boxes on blank cards); card size, bleed, safe margin, gap, cutting marks, back side. Summary card: cards, per sheet, sheets, PDF pages. **Preview** shows the first sheet marked PREVIEW; **Make final PDF** only after a preview of the current choices and once the QR address is set.
- **Back of every card:** QR code, voucher code in large letters, campaign, valid dates, "Redeem at any authorized Sogasho branch in Somaliland.", card No.
- **Batch page:** Download PDF, Mark sent to printer, Mark printed (quantity delivered), Cancel (reason; frees the cards), Reprint cards (card numbers + reason; same codes), details, reprint history, the cards with how often each was reprinted.
- **Print Settings:** QR web address and default layout.
- **Changed:**
  - Database: `supabase/migrations/20261222090000_voucher_print.sql` (+ `supabase/sql-editor/20261222090000_voucher_print.sql`, `supabase/fresh-project/all_changes_in_order.sql`).
  - App: new `src/app/(app)/vouchers/print/` (list, `new/`, `[id]/`, `[id]/reprint/`, `settings/`), `src/app/api/vouchers/print/preview`, `print/[id]/pdf`, `artwork/[campaign]`; `src/lib/voucher-print.ts`, `voucher-print-input.ts`; `src/server/vouchers/card-pdf.ts`, `print-queries.ts`, `actions.ts`; `vouchers-ui.tsx`, `voucher-labels.ts`; `src/lib/navigation.ts`; `next.config.ts` (brand files for the PDF); `messages/en.json`; `package.json` (`qrcode-generator` 2.0.4, MIT).
  - Tests: new `tests/db/voucher-print.test.ts` (9), `tests/unit/voucher-print.test.ts` (6).
  - Docs: `DECISIONS.md` (T-56).

**Commands run (12 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run tests/db/voucher-print.test.ts` | 9 passed |
| `npx vitest run tests/unit/voucher-print.test.ts` (sample PDFs written and checked by eye: all three designs, fronts and backs) | 6 passed |
| `npm run db:sql-editor` | paste file written: `supabase/sql-editor/20261222090000_voucher_print.sql` |
| `npm run check` | **50 files / 737 tests passed**, build OK |
| `npm run training:build` + `training:start` | training site rebuilt and running on port 3001 |
| after the browser-check fixes: `npm run typecheck`, `npm run lint`, `npm run test`, `npm run training:build` | clean · clean · **737 passed** · OK |

**Browser check (12 Dec 2026, training site, signed in as Super Admin):** Design & Print page with the no-address warning; preview without an address worked (sample QR address noted) and Make final PDF stayed locked; Print settings refused `http://…` and saved `https://training.example.com` (practice address, training only); batch #1 = cards #1–8, Form design → details, cards table, PDF download 200 (`sogasho-vouchers-batch-1.pdf`, 380 KB; unknown batch → 404); marked sent, then printed with 7 cards; reprint form flagged a card not in the batch, reprint #2 of card #3 kept the same code; #2 cancelled with a reason (no download, reprint count back to —); campaign picture upload saved (a 120 px picture refused: too small) and the Artwork preview used it. Fixed: customer details shown and printed in the order Name, Phone, City, Agent (the database keeps them sorted), "1 sheet" / "in 1 campaign", the Not-yet-printed icon, the reprint reason hint and the reprint count for an invalid list. The repeated console message "An unknown error occurred when fetching the script" also shows on Sales: the offline helper cannot register inside the preview pane, not from V3.

**Owner steps:** paste `supabase/sql-editor/20261222090000_voucher_print.sql` into the SQL Editor of **Outdoor** and of **Outdoor Training**. Then, in Print settings, set the QR web address Sogasho will keep (it is printed in every QR code).

## Voucher Management V4 — Branch Staff, Redemption and the Sale from a Voucher — 12 Dec 2026

**Status:** ✅ **Accepted by owner 12 Dec 2026** ("Accept V4"); the SQL was pasted on Outdoor and Outdoor Training; browser-checked. **PASSED** — CI green on 85982b9 (checks, supabase-db, secret-scan, migrate-staging). Owner: "Agree, build V4" to the recommended plan (two branch roles with one branch each; branches that accept a campaign; Verify page for phones; redeem with a phone match and the customer type checked again; undo by Branch Manager / Super Admin only while no sale; the agreed sale from a redeemed voucher). Decisions: D-58, T-57.

- **Users:** two new roles, **Branch Staff** and **Branch Manager**. The user form shows a **Branch** choice when either is ticked (required). They see only Verify Voucher and Redemptions, and start on Verify Voucher after sign-in.
- **Campaigns:** new section **Branches That Accept This Voucher** — All branches (default) or chosen branches; the campaign page shows where it is accepted and **Redemptions by Branch**.
- **Verify Voucher** (`/vouchers/verify`): type the code, or scan the QR with the phone camera (opens `/vouchers/verify/<QR identity>`). Big green **Valid** or red **Not Valid** with the reason; the card (number, campaign, offer, for, valid dates, accepted at), the customer (name, masked phone, city, given by) and, if redeemed, when, where and by whom.
- **Redeem:** the customer's phone number must match; the branch is the user's own (Super Admin picks one); a confirmation pop-up with a summary; the page then shows **Voucher Redeemed**. The agent gets an in-app message with the deadline.
- **Redemptions** (`/vouchers/redemptions`): Month / Year filter; Redeemed, Sale registered, Waiting for sale, Sale missed; the list with the sale state and deadline; **Undo** (reason) for a Branch Manager of that branch or Super Admin while no sale is registered.
- **My Vouchers:** new box **Redeemed — Register Sale** with the deadline and a **Register sale** button.
- **New Sale from a voucher** (`/sales/new?voucher=…`): a strip explains it (paid at the branch, no Free month, deadline); customer type, phone and branch are fixed; Free month is off; name and Index are pre-filled where known. Normal approval and every sale rule apply. The sale page shows "Voucher SG-… · Paid at branch".
- **Not in V4:** dashboards and the per-card download report (V5).
- **Changed:**
  - Database: `supabase/migrations/20261223090000_voucher_redemption.sql` (+ `supabase/sql-editor/20261223090000_voucher_redemption.sql`, `supabase/fresh-project/all_changes_in_order.sql`).
  - App: new `src/app/(app)/vouchers/verify/` (search, `[token]/` result + redeem form), `src/app/(app)/vouchers/redemptions/` (list + undo); `src/server/vouchers/redeem-queries.ts`; `src/server/vouchers/actions.ts` (redeem, undo, campaign branches); `src/server/sales/actions.ts` (`submitVoucherSale`); `src/app/(app)/sales/new/` (voucher mode), `sales/[id]/page.tsx` (badge); `vouchers/campaign-form.tsx`, `new/`, `[id]/`, `[id]/edit/`, `mine/`, `voucher-labels.ts`; `src/app/(app)/users/user-dialog.tsx`, `src/server/users/actions.ts`, `queries.ts`; `src/app/(app)/page.tsx` (branch users start on Verify); `src/lib/navigation.ts`, `src/lib/notifications.ts`, `src/lib/sales.ts`; `messages/en.json`.
  - Tests: new `tests/db/voucher-redemption.test.ts` (15); `tests/db/access.test.ts` now expects the two branch roles; `tests/unit/notifications.test.ts` reads the newest notification-kind list.
  - Docs: `DECISIONS.md` (T-57).

**Commands run (12 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run tests/db/voucher-redemption.test.ts` | 15 passed (two test mistakes fixed first: a missing `created_by` on a test customer, a date range over the 400-day limit) |
| `npx vitest run` access, vouchers, voucher-distribution, voucher-print, sales, approvals, navigation | all passed after the access test was updated for the two new roles |
| `npm run typecheck` | clean |
| `npm run db:sql-editor` | paste file written: `supabase/sql-editor/20261223090000_voucher_redemption.sql` |
| `npm run check` (first run) | 1 failed: `tests/unit/notifications.test.ts` read the notification kinds from a fixed older migration; it now reads the newest migration that sets them |
| `npm run check` | **51 files / 752 tests passed**, build OK |

**Browser check (12 Dec 2026, training site, signed in as Super Admin):** menu shows Verify Voucher and Redemptions; Verify page (type the code, scan hint); a made-up code → Voucher Not Found; card #1 still with the agent → Not Valid, "hasn't been given to a customer yet", card details and Accepted at; revoked card #20 → Not Valid, "cancelled (lost or stolen)"; same page at phone size 375 px fits. Practice campaign edited to Chosen branches (Adna, HQ): campaign page "Accepted at: Adna, HQ.", Verify shows the same; then set back to All branches. Campaign page shows Redemptions by Branch. Redemptions page: Month / Year, four tiles, "Every branch, December 2026.", empty list. Add user: ticking Branch Staff shows the required Branch choice (branch · city), unticking hides it; closed without creating anyone. Roles & permissions lists Branch Staff, Branch Manager and the two new permissions. Not checked in the browser: redeeming, undo and the sale from a voucher — training has no voucher with a customer, and handing one out needs an agent sign-in (owner only); these are covered by `tests/db/voucher-redemption.test.ts`. Fixed: the Vouchers list said "of 1 campaigns" (now "of 1 campaign"); then `npm run typecheck`, `npm run lint`, `npm run test` (**752 passed**) and the training rebuild.

**Owner steps:** paste `supabase/sql-editor/20261223090000_voucher_redemption.sql` into the SQL Editor of **Outdoor** and of **Outdoor Training**.

## Voucher Management V5 — Dashboards and Reports — 12 Dec 2026

**Status:** Built and checked locally; the SQL was pasted on Outdoor and Outdoor Training ("Pasted on both"); browser-checked on the training site; restyled to the R1–R12 building blocks at the owner's request. ✅ **Accepted by owner 12 Dec 2026** ("Accept V5"). **PASSED** — CI green on 9a68602 (checks, supabase-db, secret-scan, migrate-staging). Owner: "Agree, build V5" to the recommended plan (campaign dashboard with the spec's figures; Redemption % = redeemed ÷ handed to customers; branch dashboard with checks, rejections and reasons; refused redemptions recorded; branch download for Branch Manager / Super Admin; Reports → Vouchers with the per-card download and a Download box on each campaign page). Decisions: D-58, T-58.

- **Vouchers list:** totals across campaigns — running campaigns, generated, printed, handed out, redeemed, Redemption % — and Printed and Redemption % columns.
- **Campaign page:** 12 tiles (approved, generated, printed, in stock, with agents, with customers, redeemed, Redemption %, active, expired, revoked, remaining); **Sales From Redeemed Vouchers** (waiting for approval, approved, not registered yet, missed); Redemptions by Branch beside the new **Handed Out by City**; **Print Batches** (status, cards, printed quantity, handed out, redeemed); Agents gain Redemption % and Sales; **Download Cards Report** (Excel / CSV / PDF) for people who may export the Vouchers report.
- **Redemptions (branch dashboard):** Vouchers Checked, Valid, Rejected (incl. refused redemptions), Redeemed; the three sale tiles; **Rejection Reasons**; **By Campaign**; the list with a search (code, customer, phone digits), a Branch filter for Super Admin, and Excel / CSV download for a Branch Manager (their branch) and Super Admin.
- **Refused redemptions recorded:** a wrong phone, an already-redeemed card, a wrong branch and the other refusals are now kept (reason + branch) and counted as Rejected.
- **Reports → Vouchers:** filters Period, Campaign, City (customer), Branch (redeemed at), Agent, Group by (Campaign, Agent, City, Branch, Print batch); Totals table + one row per card; Super Admin all cards, Team Leaders their team's.
- **Not changed:** vouchers, sales, payroll, targets, rankings; the Kobo sync.
- **Changed:**
  - Database: `supabase/migrations/20261224090000_voucher_reports.sql` (+ `supabase/sql-editor/20261224090000_voucher_reports.sql`, `supabase/fresh-project/all_changes_in_order.sql`).
  - App: `src/app/(app)/vouchers/page.tsx`, `[id]/page.tsx`, `redemptions/page.tsx` + new `redemptions/redemption-filters.tsx`; new `src/app/api/vouchers/redemptions/route.ts`; `src/server/vouchers/queries.ts`, `redeem-queries.ts`, `actions.ts` (redeem through `voucher_redeem_attempt`); new `src/server/reports/vouchers.ts`; `src/server/reports/data.ts`, `src/lib/reports.ts`, `src/app/(app)/reports/page.tsx`, `report-filters.tsx`, `[report]/page.tsx`, `src/app/api/reports/[report]/route.ts`; `messages/en.json`.
  - Tests: new `tests/db/voucher-reports.test.ts` (13); `tests/db/voucher-redemption.test.ts` redeems through the new function; `tests/db/reports.test.ts` expects Vouchers in the Super Admin and Team Leader catalogues.
  - Docs: `DECISIONS.md` (T-58), `docs/06-operations/reports.md`.

**Commands run (12 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run tests/db/voucher-reports.test.ts tests/db/voucher-redemption.test.ts` | first run 1 failed + 1 suite error (test mistakes: log order, a query parameter type); then **13 + 15 passed** |
| `npx vitest run` reports, access, vouchers, voucher-distribution, voucher-print, voucher-redemption, survey-report, sql-editor | 3 failed: the report catalogue lists (now include Vouchers) and the SQL Editor files (regenerated); then all passed |
| `npm run db:sql-editor` | paste file written: `supabase/sql-editor/20261224090000_voucher_reports.sql` |
| `npm run typecheck` · `npm run lint` · `npx vitest run tests/unit` | clean · clean · 220 passed |
| `npm run check` | **52 files / 765 tests passed**, build OK |

**Browser check (12 Dec 2026, training site rebuilt after the paste, signed in as Super Admin):** Vouchers list totals (1 running, 20 generated, 8 printed, 1 handed out, 1 redeemed, 100 %) and the Printed / Redemption % columns. Campaign page: the 12 tiles (printed 8 = batch #1 marked Printed; the cancelled reprint not counted), Sales From Redeemed Vouchers (1 not registered yet), Redemptions by Branch (Boqol Jire 1), Handed Out by City (Hargeisa 1 · 1), Print Batches (#1 Printed 8 / 7 printed, #2 Reprint Cancelled), Agents with Redemption % and Sales, Download Cards Report — Excel, CSV and PDF all downloaded (200) with the right file names. Redemptions: Checked 8, Valid 1, Rejected 7 with reasons (not given 4, revoked 2, not found 1), By Campaign, the list with Excel / CSV; search by phone digits and by code finds the card, a made-up search shows "No redeemed voucher matches your search"; Branch HQ shows 0 (the redemption was at Boqol Jire); fits at 375 px. Reports → Vouchers: Totals by campaign, agent, print batch and the 20 card rows. Export Log lists "Vouchers" and "Voucher redemptions" downloads. Fixed during the check: the Totals headings said "Name / Part of" (now named after the grouping, e.g. Agent + Team, Print batch + Campaign); the card list was titled "The Sales and Records Behind the Totals" (now "Every Card Behind the Totals"); the file header listed the period when a campaign was chosen (now only the campaign); the redemptions file showed the deadline as 2026-12-31 (now 31/12/2026); the list line read "Every branch, December 2026. Branch: HQ." (now "HQ branch, December 2026."). Then `npm run typecheck`, `npm run lint`, the training rebuild and `npm run check` (**52 files / 765 tests passed**, build OK). Not tried in the browser: a refused redemption by a branch user and a Team Leader's view (no such sign-in on training); both are covered by `tests/db/voucher-reports.test.ts`.

**Design check (owner: "make it same as R1 to R12", 12 Dec 2026):** the V5 screens were compared with the redesign building blocks and four parts changed (styling only): the campaign page's Excel / CSV / PDF buttons moved into the header card, as on the Reports page (R8), instead of a separate box; Sales From Redeemed Vouchers uses the dashboards' label-over-value figures (FigureList, as Leave); Redemptions by Branch and Handed Out by City are tables (City also shows Redemption %); the Redemptions search is the survey filters' search pill (R9) and Rejection Reasons is the dashboards' share ring (Composition) with each reason's count and share. The Vouchers list tiles, the Reports page (R8) and the tables were already in the redesign style. Then `npm run typecheck`, `npm run lint`, `npm run check` (**52 files / 765 tests passed**, build OK), the training rebuild and a browser look at the campaign and Redemptions pages.

**Owner steps (done):** paste `supabase/sql-editor/20261224090000_voucher_reports.sql` into the SQL Editor of **Outdoor** and of **Outdoor Training**. Until it is pasted, a site running the new code cannot open the voucher pages; once pasted, an old build cannot redeem (it called `voucher_redeem` directly) — the training site is rebuilt right after the paste.

## Lead Management L1 — Registering Leads — 13 Dec 2026

**Status:** Built and checked locally; the SQL was pasted on Outdoor and Outdoor Training ("Pasted on both"); browser-checked on the training site as Super Admin. ✅ **Accepted by owner 13 Dec 2026** ("Accept L1"). **PASSED** — CI green on 7026aa3 (checks, supabase-db, secret-scan, migrate-staging). Owner: "Agree, build L1" to the L1 plan (lead number LD-000123; Team Leaders register, Super Admins do not; optional business name; a blocked duplicate is an Audit event only; the phone of an open lead may be changed). Decisions: D-59, T-59.

- **Menu:** new **Leads** (Sales group) for Sales Agents, Team Leaders and Super Admin.
- **Leads** (`/leads`): tiles Total, Hot, Potential, Cold, Follow-up Due Today, Overdue Follow-ups; filter pills Status, Service, Branch, Agent (Team Leader / Super Admin), City (Super Admin) and the search pill (name, business name, phone, lead number); the list with status, next follow-up (red when overdue), branch, agent and date. An agent sees their own leads, a Team Leader their team's, Super Admin all.
- **New Lead** (`/leads/new`): a full page like New Sale — Customer (Individual / Business, name, optional business name, phone), Interest (FTTA / FTTH / FTTB / LTE / Other and Hot / Potential / Cold as option cards), Location (own city, district, area, branch), Follow-up (date within 3 days for Hot, 14 for Potential, optional for Cold; notes) and the summary card with **Save lead**. The draft stays on the device until saved.
- **Phone checks:** another agent's open lead → "already registered as a lead" (no details) and an Audit event; the agent's own → a link to it; a customer's phone → saved and marked **Existing customer**.
- **The lead's page:** Customer, Interest, Location and Notes panels, **Edit** while open (agent, their Team Leader or Super Admin), and the **History** (registered, status changes, details changed — who and when).
- **Settings → Leads:** follow-up limits (Hot 3, Potential 14), No activity after 60 days, conversion window 90 days, and the **Lost Reasons** list (6 to start). The last three are used from L2.
- **Not in L1:** follow-up records and reminders, Lost / Converted, moving a lead to another agent (L2); Branch Manager, Marketing Manager and the Lead Dashboard (L3); the Leads report (L4).
- **Changed:**
  - Database: `supabase/migrations/20261225090000_leads.sql` (+ `supabase/sql-editor/20261225090000_leads.sql`, `supabase/fresh-project/all_changes_in_order.sql`).
  - App: new `src/app/(app)/leads/` (list, filters, form + loader, `new/`, `[id]/`, `[id]/edit/`), `src/app/(app)/settings/leads/` (page, Lost reasons); new `src/server/leads/queries.ts`, `actions.ts`, `src/lib/leads.ts`; `src/lib/navigation.ts`, `src/lib/settings.ts`, `src/app/(app)/settings/general-settings.tsx`, `settings-shell.tsx`, `src/server/settings/actions.ts`; `messages/en.json`.
  - Tests: new `tests/db/leads.test.ts` (13); `tests/unit/settings.test.ts` reads the lead settings too.
  - Docs: `DECISIONS.md` (D-59, T-59).

**Commands run (13 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run tests/db/leads.test.ts` | first run 2 failed (test mistakes: the test customer had no city, which then left triggers off for the next test); then **13 passed** |
| `npm run db:sql-editor` | paste file written: `supabase/sql-editor/20261225090000_leads.sql` |
| `npx vitest run` access, audit, master-data, sql-editor | **122 passed** |
| `npm run typecheck` · `npm run lint` | clean · clean |
| `npx vitest run tests/unit` | 1 failed: the settings test read setting keys from a fixed list of migrations; it now also reads the lead migration (settings blocks only); then passed |
| `npm run check` | **53 files / 778 tests passed**, build OK |

**Browser check (13 Dec 2026, training site rebuilt after the paste, signed in as Super Admin):** the menu shows **Leads**; the Leads page shows "Every lead registered by Sales Agents and Team Leaders.", the six tiles at 0, the Status / Service / Branch / Agent / City pills and the search, and "No leads yet."; it fits a 375 px phone screen. New Lead as Super Admin shows "Super Admins do not register leads…" (no form). Settings → Leads: the new **Leads** tab with Hot 3, Potential 14, No activity 60, Conversion 90 and the six Lost reasons; saving Hot = 20 is refused with "The Hot follow-up limit cannot be longer than the Potential one." and the value stays 3. Roles & Permissions lists Register leads, View leads and Update leads. Not tried in the browser: registering, editing and the duplicate check — they need a Sales Agent or Team Leader sign-in (owner only); they are covered by `tests/db/leads.test.ts`.

**Owner steps (done):** paste `supabase/sql-editor/20261225090000_leads.sql` into the SQL Editor of **Outdoor** and of **Outdoor Training**.

## Lead Management L2 — Follow-ups and Outcomes — 13 Dec 2026

**Status:** Built and checked locally; the SQL was pasted on Outdoor and Outdoor Training ("Pasted on both"); browser-checked on the training site as Super Admin. ✅ **Accepted by owner 13 Dec 2026** ("Accept L2"). **PASSED** — CI green on 65b2276 (checks, supabase-db, secret-scan, migrate-staging). Owner: "Agree, build L2" to the L2 plan (reminders when the agent opens the app; Team Leader / Super Admin reopen a Lost lead; a Lost lead still converts; a refunded sale leaves the lead Converted; moving needs a reason; Call / Visit / SMS-WhatsApp; the list opens on Open leads). Decisions: D-59, T-60.

- **Record Follow-up** (`/leads/<id>/follow-up`, the lead's agent or their Team Leader): a full page like New Sale — how (Call, Visit, SMS / WhatsApp), reached or not, what the customer said, then **Keep following up** (status + next date, same limits as L1) or **Close as Lost** (reason from Settings → Leads). The summary card shows the result before saving.
- **Converted automatically:** when a sale with the lead's phone is approved within 90 days of the lead (New or Retention, by any agent), the lead becomes **Converted**, linked to the sale; the lead's agent gets an in-app message. A Lost lead converts too. Nobody marks Converted by hand. Sales and approvals are unchanged.
- **Reminders:** a "follow-up due today" message on the bell, once per lead per day, made when the agent opens the app. **No activity:** open leads untouched for 60 days get a badge, a tile and a filter; never closed automatically.
- **Move to agent** (Team Leader within the team, Super Admin any agent of the lead's city, with a reason; the new agent is told) and **Reopen** a Lost lead (Team Leader / Super Admin, reason, status and date) — short confirmations with a summary box.
- **The lead's page:** Record follow-up, Edit, Move to agent and Reopen buttons as allowed; a strip for Converted (link to the sale), Lost (reason) or No activity; the **full timeline** (registered, changes, status, each follow-up with its comment, moved, Lost, Converted, reopened).
- **Leads list:** opens on **Open** leads with an **Outcome** pill (Open, Converted, Lost, All) and **No activity only**; 8 tiles (Open Leads, Hot, Potential, Cold, Due Today, Overdue, No Activity, Converted); Converted / Lost / No activity badges.
- **Not in L2:** Branch Manager, Marketing Manager and the Lead Dashboard (L3); the Leads report (L4).
- **Changed:**
  - Database: `supabase/migrations/20261226090000_lead_follow_ups.sql` (+ `supabase/sql-editor/20261226090000_lead_follow_ups.sql`, `supabase/fresh-project/all_changes_in_order.sql`).
  - App: new `src/app/(app)/leads/[id]/follow-up/` (page, form), `src/app/(app)/leads/[id]/lead-actions.tsx` (Move, Reopen); `leads/[id]/page.tsx` (actions, strips, timeline), `leads/page.tsx`, `lead-filters.tsx`; `src/server/leads/queries.ts`, `actions.ts`, `src/lib/leads.ts`, `src/lib/notifications.ts`, `src/components/layout/notification-bell.tsx`; `messages/en.json`.
  - Tests: new `tests/db/lead-follow-ups.test.ts` (12, incl. conversion through `create_sale` + `approve_sale`).
  - Docs: `DECISIONS.md` (T-60, L2 answers in D-59).

**Commands run (13 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run tests/db/lead-follow-ups.test.ts tests/db/leads.test.ts` | **25 passed** |
| `npm run db:sql-editor` | paste file written: `supabase/sql-editor/20261226090000_lead_follow_ups.sql` |
| `npx vitest run` sales, approvals, refunds, audit, follow-up, voucher-redemption, sql-editor, notifications (unit) | 1 failed as expected: the app's notification list lacked the three new lead messages; added; then passed |
| `npm run typecheck` | clean |
| `npm run check` | **54 files / 790 tests passed**, build OK |

**Browser check (13 Dec 2026, training site rebuilt after the paste, signed in as Super Admin):** every page loads with the reminder call in the bell; the Leads list shows the 8 tiles (Open Leads, Hot, Potential, Cold, Follow-up Due Today, Overdue Follow-ups, No Activity → `/leads?stale=1`, Converted → `/leads?outcome=converted`), the **Outcome** pill (Open by default, Converted, Lost, All outcomes) and **No activity only**; `?outcome=all&stale=1` keeps both choices, shows Clear filters and "No leads match these filters.". Not tried in the browser: Record Follow-up, Lost, Reopen, Move to agent, the timeline and conversion — training has no leads yet and registering one needs a Sales Agent or Team Leader sign-in (owner only); all of it is covered by `tests/db/lead-follow-ups.test.ts` (conversion through the real `create_sale` + `approve_sale`).

**Owner steps (done):** paste `supabase/sql-editor/20261226090000_lead_follow_ups.sql` into the SQL Editor of **Outdoor** and of **Outdoor Training**.

## Lead Management L3 — Branch Manager, Marketing Manager and the Lead Dashboard — 13 Dec 2026

**Status:** Built and checked locally; the SQL was pasted on Outdoor and Outdoor Training ("Pasted on both"); browser-checked on the training site as Super Admin. ✅ **Accepted by owner 13 Dec 2026** ("Accept L3"). **PASSED** — CI green on 45e9c39 (checks, supabase-db, secret-scan, migrate-staging). Owner: "Agree, build L3" to the L3 plan (dashboard for Team Leaders, Branch Managers, Marketing Manager and Super Admin — not agents; Branch Managers see phones masked; leads registered in the chosen month or year; Marketing Manager read-only; Branch Managers open their branch's lead pages). Decisions: D-59, T-61.

- **Branch Manager** (the voucher role): menu **Leads** and **Lead Dashboard**; the leads whose branch is their branch — list (with the Agent column and filter), lead pages with the timeline, dashboard — read-only, phones shown as `063 ••• 3456`. Branch Staff: no lead access.
- **Marketing Manager** (new role, given on the user form): every lead nationwide with full phone numbers, the lead pages and the Lead Dashboard; read-only; starts on the Lead Dashboard. Downloads come with the L4 report.
- **Lead Dashboard** (`/leads/dashboard`): Month / Year (All months = the year), City (nationwide viewers), Branch, Agent, Service; tiles Total Leads, Hot, Potential, Cold, Converted, Conversion % (converted ÷ registered), Overdue Follow-ups, No Activity; **Lead Classification** and **Service Demand** rings; **Leads per Day / per Month** bars; **Agent Performance**, **Branch Performance**, **City Performance** (leads, Hot, converted, Conversion %, overdue); **Follow-up** (open, due today, overdue, No activity, Lost and why). Team Leader: their team · Branch Manager: their branch · Marketing / Super Admin: all.
- **Menu groups** (owner request at the L3 browser check, "Agree, build it"): the sidebar gets its own **LEADS** group (Leads, Lead Dashboard) and **VOUCHERS** group (Vouchers, My Vouchers, Design & Print, Verify Voucher, Redemptions) after SALES; Follow-up (existing customers, BRD 6.7) stays in SALES. Menu only — same pages, links and permissions; a group shows only when the person holds one of its items.
- **Not in L3:** the Leads report with Excel / CSV / PDF downloads (L4).
- **Changed:**
  - Database: `supabase/migrations/20261227090000_lead_dashboard.sql` (+ `supabase/sql-editor/20261227090000_lead_dashboard.sql`, `supabase/fresh-project/all_changes_in_order.sql`).
  - App: new `src/app/(app)/leads/dashboard/` (page, filters); `leads/page.tsx` (Branch Manager view); `src/app/(app)/page.tsx` (Marketing Manager start page); `src/components/dashboard/overview.tsx` (`MonthBars` wording options); `src/lib/navigation.ts` (Lead Dashboard item; LEADS and VOUCHERS groups); `src/server/leads/queries.ts`; `messages/en.json`.
  - Tests: new `tests/db/lead-dashboard.test.ts` (6); `tests/db/access.test.ts` expects the Marketing Manager role; `tests/db/leads.test.ts` checks only its own three permissions.
  - Docs: `DECISIONS.md` (T-61, L3 answers in D-59).

**Commands run (13 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run` lead-dashboard, leads, lead-follow-ups, access | 1 failed: the L1 permission test listed every `leads.*` grant (now incl. L3's); narrowed to its three permissions; then **all passed** |
| `npm run typecheck` · `npm run lint` | clean · clean |
| `npm run db:sql-editor` | paste file written: `supabase/sql-editor/20261227090000_lead_dashboard.sql` |
| `npm run check` | **55 files / 796 tests passed**, build OK |
| `npm run check` (after the menu groups) | **55 files / 796 tests passed**, build OK |

**Browser check (13 Dec 2026, training site rebuilt after the paste, signed in as Super Admin):** the menu shows **Lead Dashboard** under Leads. `/leads/dashboard` opens on December 2026 with the six filter pills; with the one practice lead it shows Total Leads 1, Hot 1, Conversion % 0%, the Lead Classification and Service Demand rings (Hot / FTTA 100%), Leads per Day, and Agent / Branch / City Performance rows (Andi Cige · Guuled, Hargeisa · Hargeisa) and the Follow-up panel (Open 1). `?period=2026&service=other` switches to the whole year ("Leads registered in 2026", Leads per Month Jan–Dec), shows Clear filters and the empty states ("No leads in this period", Conversion % —). The Leads list and the lead page (LD-000001, timeline) still load after the functions were redefined, with the full phone for Super Admin. Roles & Permissions lists **Marketing Manager**, "View the Lead Dashboard" and "View the leads of their own branch (read-only, phones masked)". Not tried in the browser: the Branch Manager (masked phones, own branch only) and Marketing Manager views — they need those sign-ins (owner only); covered by `tests/db/lead-dashboard.test.ts`. After the menu groups (training rebuilt): the sidebar shows SALES ending at Follow-up, then **LEADS** (Leads, Lead Dashboard) and **VOUCHERS** (Vouchers, Design & Print, Verify Voucher, Redemptions), then STOCK.

**Owner steps (done):** paste `supabase/sql-editor/20261227090000_lead_dashboard.sql` into the SQL Editor of **Outdoor** and of **Outdoor Training**.

## Lead Management L4 — the Leads report — 13 Dec 2026

**Status:** Built and checked locally; the SQL was pasted on Outdoor and Outdoor Training ("Pasted on both"); browser-checked on the training site as Super Admin. ✅ **Accepted by owner 13 Dec 2026** ("Accept L4"). **PASSED** — CI green on fe0b503 (checks, supabase-db, secret-scan, migrate-staging). Lead Management (L1–L4) is complete. Owner: "Agree, build L4" to the L4 plan with the recommended answers (Branch Manager gets the report for their branch with masked phones; an Excel Follow-ups sheet; notes in the downloads; a Download button on the Lead Dashboard). Decisions: D-59, T-62.

- **Reports → Leads** (`/reports/leads`): leads registered in the period (Week … Year or Custom, East Africa Time); filters City, Branch, Agent, Service (incl. Other) and Outcome (Open, Converted, Lost); Group by Agent (default), Team, Branch, City, Service, Day or Month.
- **Totals** (one row per group and a Total row): Leads, Hot, Potential, Cold, Open, Converted, Lost, Conversion % (converted ÷ registered), Due today, Overdue, No activity. **Every Lead Behind the Totals:** lead no., registered, customer, business name, phone, customer type, existing customer, service, status, outcome, Lost reason / date, converted at, sold by, product sold, next follow-up, overdue, last activity, No activity, follow-ups, agent, team, branch, city, district, area, notes.
- **Downloads** (all in the Export Log): Excel with three sheets — Totals, Leads, **Follow-ups** (every follow-up: when, how, reached, what the customer said, status before / after, next date, Lost reason, recorded by); CSV (the lead rows); PDF (totals + the main lead columns).
- **Who:** Marketing Manager and Super Admin — every lead, full phones; Team Leader — their team, full phones; Branch Manager — their branch, phones masked. The Marketing and Branch Managers now see **Reports** in the menu with only the Leads card. Sales Agents and Branch Staff: refused.
- **Lead Dashboard:** a **Download Report** button opens Reports → Leads with the same month / year, city, branch, agent and service.
- **Changed:**
  - Database: `supabase/migrations/20261228090000_lead_report.sql` (+ `supabase/sql-editor/20261228090000_lead_report.sql`, `supabase/fresh-project/all_changes_in_order.sql`).
  - App: new `src/server/reports/leads.ts`; `src/lib/reports.ts` (Leads report, groups, Outcome and Service filters); `src/server/reports/data.ts` (multi-sheet / PDF columns, lead agents as filter choices); `src/server/reports/files.ts` (`xlsxWorkbook`); `src/app/api/reports/[report]/route.ts`; `src/app/(app)/reports/` (page icon, report page, filters); `src/app/(app)/leads/dashboard/page.tsx`; `messages/en.json`.
  - Tests: new `tests/db/lead-report.test.ts` (10); `tests/db/reports.test.ts` (Super Admin and Team Leader lists include Leads); `tests/db/lead-dashboard.test.ts` (its permission check reads only lead permissions).
  - Docs: `DECISIONS.md` (T-62, L4 answers in D-59).

**Commands run (13 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run` lead-report, lead-dashboard | **16 passed** |
| `npm run db:sql-editor` | paste file written: `supabase/sql-editor/20261228090000_lead_report.sql` |
| `npx vitest run` reports, voucher-reports, survey-report, leave, access, sql-editor, unit | 1 failed as expected: the Super Admin's report list now includes Leads; updated (Team Leader too); then passed |
| `npm run check` | first run: a type error in the new test (signed-out call); fixed; then **56 files / 806 tests passed**, build OK |
| `npm run check` (after the browser-check fix) | **56 files / 806 tests passed**, build OK |

**Browser check (13 Dec 2026, training site rebuilt after the paste, signed in as Super Admin):** Reports shows the **Leads** card; `/reports/leads` has the Period, Month / Year, City, Branch, Agent, Service, Outcome and Group by pills, the Totals (Agent + Team, Total row) and Every Lead Behind the Totals with all 27 columns. Found and fixed: the phone showed as `+252…` and the next follow-up as `2026-12-16` — now `063 987 456` and `16/12/2026` as on the lead pages (training rebuilt, re-checked). Downloads: Excel, CSV and PDF all answer 200 with the right file names; the CSV has the header, filters and the lead row; the Excel workbook has the sheets **Totals**, **Leads** and **Follow-ups**; the PDF opens as a PDF. The Export Log lists the three Leads downloads. The Lead Dashboard's **Download Report** goes to `/reports/leads?period=month&at=2026-12`, and from the year view with Service Other to `?period=year&at=2026-01&service=other`, where the report keeps Year 2026, All months and Service Other. Not tried in the browser: the Marketing Manager, Branch Manager (masked phones) and Team Leader views — they need those sign-ins (owner only); covered by `tests/db/lead-report.test.ts`.

**Owner steps (done):** paste `supabase/sql-editor/20261228090000_lead_report.sql` into the SQL Editor of **Outdoor** and of **Outdoor Training**.

## WhatsApp W1 — the foundation — 14 Dec 2026

**Status:** Built and checked locally; the SQL was pasted on Outdoor and Outdoor Training ("Pasted on both" — Outdoor first needed the L4 file `20261228090000_lead_report`, which had not been applied there; the paste file's order check stopped it safely); browser-checked on the training site as Super Admin. ✅ **Accepted by owner 14 Dec 2026** ("Accept W1"). **PASSED** — CI green on 942af33 (checks, supabase-db, secret-scan, migrate-staging). Owner: "Agree, build W1" to the W1 plan with the recommended answers (Off on the training site; Off / Test / Live switch; Follow-up Team adds opt-outs, Marketing / Super Admin remove; the latest consent answer counts and an opt-out always wins; R1–R12 style). Decisions: D-60, T-63.

- **Settings → WhatsApp** (Super Admin): **Connection** — Connected / Keys missing / Not checked / Last check failed (Off on the training site), the number, display name and its approval, quality rating, daily limit, last check, which keys are set (never their values) and **Test Connection**; **Sending** — mode **Off / Test / Live** (Live asks for a confirmation), up to 10 test numbers, the support contact for `{{support_contact}}`; **Test Message** — Meta's "hello_world" to a saved test number (mode Test or Live), with a confirmation; **Call Log** — the last 20 calls to Meta (no keys, no message text).
- **WHATSAPP → Opt-outs**: the opted-out numbers with reason, note, who and when; search by number; "Show removed too"; **Add Opt-out** (Follow-up Team, Marketing, Super Admin) and **Remove** with a reason (Marketing, Super Admin) — short pop-ups with a summary. Nothing is deleted; an opt-out always wins.
- **Consent**: "Customer agreed to receive WhatsApp messages from SOGASHO" on **New Sale**, **New Lead / Edit Lead** and **Give Voucher** (unticked, never required); shown as Agreed / Did not agree / Not asked on the sale page, the lead page and My Vouchers. Sales, leads and vouchers otherwise unchanged.
- **Not in W1:** templates (W2), audiences (W3), campaigns and approval (W4), sending and statuses (W5), Inbox and STOP (W6), history and report (W7).
- **Changed:**
  - Database: `supabase/migrations/20261229090000_whatsapp_foundation.sql` (+ `supabase/sql-editor/20261229090000_whatsapp_foundation.sql`, `supabase/fresh-project/all_changes_in_order.sql`).
  - App: new `src/lib/whatsapp.ts`, `src/server/whatsapp/` (meta, queries, actions, consent), `src/components/whatsapp-consent.tsx`, `src/app/(app)/settings/whatsapp/`, `src/app/(app)/whatsapp/opt-outs/`; edited `settings-shell.tsx` (WhatsApp tab), `src/lib/navigation.ts` (WHATSAPP group → Opt-outs), New Sale (`sales/new/sale-form.tsx`, `server/sales/actions.ts`), the sale page, New / Edit Lead (`leads/lead-form.tsx`, `leads/[id]/edit/page.tsx`, `server/leads/actions.ts`), the lead page, Give Voucher (`vouchers/give/give-form.tsx`, `server/vouchers/actions.ts`), My Vouchers; `messages/en.json`; `.env.example` (key names only).
  - Tests: new `tests/db/whatsapp.test.ts` (11).
  - Docs: `DECISIONS.md` (D-60, T-63).

**Commands run (14 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run tests/db/whatsapp.test.ts` | **11 passed**; after adding the batch consent read, the migration failed to load (a script turned `$$` into `$`); fixed; **11 passed** |
| `npm run db:sql-editor` | paste file written: `supabase/sql-editor/20261229090000_whatsapp_foundation.sql` |
| `npm run check` | **57 files / 817 tests passed**, build OK; 1 lint warning (unused variable) fixed afterwards, lint and typecheck clean |

**Browser check (14 Dec 2026, training site rebuilt after the paste, signed in as Super Admin):** the sidebar has the **WHATSAPP** group with **Opt-outs**; Settings has the **WhatsApp** tab. Connection shows "Off on the training site" with its note; Sending shows the Off / Test / Live cards; saving **Test** with no numbers is refused ("Add 1 to 10 test numbers…"); saving Test with `063 400 0001` typed twice and a support contact saves one number; choosing **Live** opens the "Switch to Live?" pop-up with the summary (cancelled); set back to **Off** and saved (checked after reload: Off, one test number, the support contact). Test Message is blocked ("keys are not set"); Call Log "No calls to Meta yet." Opt-outs: empty list; **Add Opt-out** pop-up with summary added a practice number (shown as `063 499 9001`, Customer asked, the note, who and when, "Opted out"); **Remove** pop-up with a reason removed it; "Show removed too" shows it with "By … on …" and the reason. Consent: the lead page and a sale page show "WhatsApp messages: Not asked"; Edit Lead shows the unticked box "Customer agreed to receive WhatsApp messages from SOGASHO". Not tried in the browser: ticking the box on New Sale / New Lead / Give Voucher and saving (needs an agent sign-in; covered by `tests/db/whatsapp.test.ts`), and the real Meta connection and test message (no keys yet; the training site never talks to Meta).

**Owner steps (done):** paste `supabase/sql-editor/20261229090000_whatsapp_foundation.sql` into the SQL Editor of **Outdoor** and of **Outdoor Training**. The Meta keys are not needed for W1's gate; when you have them, put them in `.env.local` yourself (names in `.env.example`), never in chat.

## WhatsApp W2 — message templates — 14 Dec 2026

**Status:** Built and checked locally; the SQL was pasted on Outdoor and Outdoor Training ("Pasted on both"); browser-checked on the training site as Super Admin. ✅ **Accepted by owner 14 Dec 2026** ("Accept W2"). **PASSED** — CI green on 2aba908 (checks, supabase-db, secret-scan, migrate-staging). Owner: "Agree, build W2" to the W2 plan with the recommended answers (templates written in the system; Somali text under English; STOP footer on Marketing; submitted templates locked, Duplicate for a new version; text only; one audience group each; Marketing Manager and Super Admin). Decisions: D-60, T-64.

- **WHATSAPP → Templates**: every template with its group (and city or survey), type, Meta status (Draft, Waiting for Meta, Approved, Rejected, Paused / Disabled by Meta) and whether it is in use; filters Group, Status and a name search; **New Template**.
- **New / Edit Template** (full page like New Sale): Basics — name for staff, who it is for (Expired customers, Survey respondents, Leads, Vouchers, All groups) as option cards, city or survey, language (English — also for Somali text — or Arabic), type (Marketing / Utility); Message — title line, message text with **variable buttons** for that group only, footer (Marketing starts with "Reply STOP to stop these messages"); the right-hand card shows a **live WhatsApp-style preview** with sample values and **Save Draft**. Problems (wrong variable, a variable at the start or end, missing STOP, lengths) show while typing and are checked again by the database.
- **The template's page**: a strip for its state (draft, waiting, rejected with Meta's reason in plain words, paused), the preview, details (Meta name and type, version, sent and checked times, link to the earlier version) and the history; buttons **Edit** and **Submit to Meta** (Draft / Rejected; a summary pop-up first), **Refresh from Meta**, **Switch On / Off** (Approved only; a new version switched on switches the old one off), **Duplicate**.
- **Meta**: submitting sends the template with an example for every variable; statuses are re-checked when the list or a template is opened; every call is in the WhatsApp call log. Never on the training site (writing and previewing still work there).
- **Not in W2:** audiences (W3), campaigns (W4), sending and Meta's automatic status messages (W5), Inbox (W6), history and report (W7).
- **Changed:**
  - Database: `supabase/migrations/20261230090000_whatsapp_templates.sql` (+ `supabase/sql-editor/20261230090000_whatsapp_templates.sql`, `supabase/fresh-project/all_changes_in_order.sql`).
  - App: new `src/lib/whatsapp-templates.ts`, `src/server/whatsapp/templates.ts`, `src/server/whatsapp/template-actions.ts`, `src/components/whatsapp-preview.tsx`, `src/app/(app)/whatsapp/templates/` (list, filters, form, new, [id], [id]/edit, actions, labels); edited `src/server/whatsapp/meta.ts` (submit and status), `src/lib/whatsapp.ts` (template errors), `src/lib/navigation.ts` (Templates), `messages/en.json`.
  - Tests: new `tests/db/whatsapp-templates.test.ts` (8), `tests/unit/whatsapp-templates.test.ts` (6); `tests/db/whatsapp.test.ts` checks only its own three permissions.
  - Docs: `DECISIONS.md` (T-64, W2 answers in D-60).

**Commands run (14 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run` whatsapp-templates, whatsapp | first: 4 failed — the W1 permission list now saw W2's permission (narrowed) and Postgres refused the name pattern `{1,512}` (repeat counts stop at 255; now a length check); then **19 passed** |
| `npx vitest run tests/unit/whatsapp-templates.test.ts` | **6 passed** |
| `npm run db:sql-editor` | paste file written: `supabase/sql-editor/20261230090000_whatsapp_templates.sql` |
| `npm run check` | **59 files / 831 tests passed**, build OK |

**Browser check (14 Dec 2026, training site rebuilt after the paste, signed in as Super Admin):** WHATSAPP shows **Templates** above Opt-outs; the list starts empty with the intro, **New Template** and the Group / Status / search pills. New Template: name, **Vouchers** chosen (its eight variable buttons only), title "SOGASHO", the Marketing footer filled with "Reply STOP to stop these messages"; typing "Salaan, koodhkaaga waa " and pressing **Voucher code** inserted `{{voucher_code}}` at the cursor and the warning "Meta does not accept a message that starts or ends with a variable…" showed; finishing the sentence with **Voucher expiry date** and a full stop removed it; the preview card showed the bubble with SG-7KQ4M-X2PHD and 31/12/2026. **Save Draft** opened the template's page with "Template saved.", Draft, the draft strip, the preview, details and history ("Created … Sakariye Qalib"); Submit to Meta is off with "Sending to Meta needs the WhatsApp keys on this server (never on the training site)." Edit Template loads the saved values. The list filtered by Vouchers shows the template (Draft, Marketing, English). Found and fixed: the Group filter listed "All groups" twice (the no-filter choice and the audience) — the audience is now "Any group" (training rebuilt, re-checked). The practice draft "Voucher reminder December" stays on the training site. Not tried in the browser: Submit to Meta, Refresh, Switch On/Off and Duplicate on a submitted template — they need the Meta keys (owner's computer, not the training site); the database side is covered by `tests/db/whatsapp-templates.test.ts`.

**Owner steps (done):** paste `supabase/sql-editor/20261230090000_whatsapp_templates.sql` into the SQL Editor of **Outdoor** and of **Outdoor Training**.

## WhatsApp W3 — audiences — 14 Dec 2026

**Status:** Built and checked locally; the SQL was pasted on Outdoor and Outdoor Training ("Pasted on both"); the browser check on the training site as Super Admin found survey questions named with capitals refused — fixed in a second file, pasted on both ("Pasted fix on both") and rechecked. ✅ **Accepted by owner 14 Dec 2026** ("Accept W3"). **PASSED** — CI green on 2d87410 (checks, supabase-db, secret-scan, migrate-staging). Owner: "Agree, build W3" to the W3 plan with the recommended answers (strict consent with the Follow-up Team recording consent; an Audiences page; simple filters; pending sales left out; Open leads by default; unused vouchers of running campaigns; campaign-history filters later). Decisions: D-60, T-65.

- **WHATSAPP → Audiences**: saved audiences with their group, a few words about their filters, **how many can be messaged today**, and In use / Switched off; **New Audience**.
- **The builder** (full page): choose **Expired customers, Survey respondents, Leads or Voucher holders**, then that group's filters (e.g. city, branch, product, days since expiry; survey, dates, the Follow-up Team's check, has internet / old SOGASHO customer / provider when the survey asks them; agent, district, service, status, Lost, overdue; campaign, given by, expires within). The card on the right counts **as you change filters**: can be messaged, out of how many, **left out** — did not agree / not asked, opted out, no valid WhatsApp number, same number twice — and the first people who would be messaged; then a name and **Save Audience** (or Save Changes and Switch Off / On).
- **Rules**: an audience is always worked out fresh (nobody is copied); only people who **agreed** and did not opt out are counted; the same number gets one message; Converted leads, pending sales, used / revoked / expired vouchers never; survey data is only read.
- **Consent from calls**: the Follow-up record pop-up has "Customer agreed to receive WhatsApp messages from SOGASHO", kept for the customer's current phone.
- **Not in W3:** campaigns and approval (W4), sending (W5), Inbox (W6), history and report (W7); filters on earlier campaigns (W5/W7).
- **Changed:**
  - Database: `supabase/migrations/20261231090000_whatsapp_audiences.sql` (+ `supabase/sql-editor/20261231090000_whatsapp_audiences.sql`, `supabase/fresh-project/all_changes_in_order.sql`).
  - App: new `src/lib/whatsapp-audiences.ts`, `src/server/whatsapp/audiences.ts`, `src/server/whatsapp/audience-actions.ts`, `src/app/(app)/whatsapp/audiences/` (list, builder, summary, new, [id]); edited the Follow-up pop-up, table, both lists and action (`src/app/(app)/follow-up/`, `src/server/follow-up/actions.ts`), `src/server/whatsapp/consent.ts`, `queries.ts`, `src/lib/whatsapp.ts` (audience errors), `src/lib/navigation.ts` (Audiences), `messages/en.json`.
  - Tests: new `tests/db/whatsapp-audiences.test.ts` (7, then 8 with the fix).
  - Fix after the browser check: `supabase/migrations/20261231100000_whatsapp_audience_field_case.sql` (+ its `supabase/sql-editor/` file) — survey phone / name questions in any letter case.
  - Docs: `DECISIONS.md` (T-65, W3 answers in D-60).

**Commands run (14 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run tests/db/whatsapp-audiences.test.ts` | first: 3 failed — the test set up a Lost lead and a revoked voucher without their required details, and "Bad" is a valid 3-letter name; fixed the tests (real `voucher_revoke`); **7 passed**, then with the W1 tests **18 passed** |
| `npx eslint` (audiences) | 2 errors — state set directly inside effects; restructured; clean |
| `npm run db:sql-editor` | paste file written: `supabase/sql-editor/20261231090000_whatsapp_audiences.sql` |
| `npm run check` | **60 files / 838 tests passed**, build OK |

**Browser check (14 Dec 2026, training site :3001, Super Admin)** — after the owner pasted the W3 file on both:
| Check | Result |
|---|---|
| WHATSAPP → Audiences | menu item, page and "No saved audiences yet" ✔ |
| New Audience — Expired customers | 3 found, 0 can be messaged, 3 did not agree ✔ |
| Leads | 1 found, left out as no valid WhatsApp number — the practice lead's phone 063 987 456 is one digit short (correct) ✔ |
| Vouchers | campaign / given by / city / expires within; 0 found (no handed-out cards on training) ✔ |
| Survey respondents (Hargeisa) | **failed** — "This survey has no phone-number question": the question is `group_…/Contact_Number` and the database check matched lower case only. **Fixed** in a new migration (`20261231100000_whatsapp_audience_field_case`); has internet / old customer / provider filters shown ✔ |
| Follow-up record pop-up | consent tick box shown; ticked and saved for practice customer ayaanle ducaale ✔ |
| Expired customers after that | **1 can be messaged** (ayaanle ducaale, FTTA, Follow-up Expire), 2 did not agree ✔ |
| Save Audience "Practice expired customers" → Switch Off | saved (Audience saved.), list shows it Switched off ✔ |
| Survey respondents (Hargeisa), after the owner pasted the fix on both | **2 found** — both left out as no valid WhatsApp number (the dashboard also flags 2 phone numbers that do not look right); Has internet = Yes → **1 found** (as the dashboard's 1 of 2) ✔ |

**Commands run (fix)**
| Command | Result |
|---|---|
| `npx vitest run tests/db/whatsapp-audiences.test.ts` | **8 passed** |
| `npm run db:sql-editor` | paste file written: `supabase/sql-editor/20261231100000_whatsapp_audience_field_case.sql` |
| `npm run check` | exit 0 — **60 files / 839 tests passed**, build OK |

**Owner steps:** paste `supabase/sql-editor/20261231090000_whatsapp_audiences.sql` and then `supabase/sql-editor/20261231100000_whatsapp_audience_field_case.sql` into the SQL Editor of **Outdoor** and of **Outdoor Training** — both done (owner: "Pasted fix on both"). In KoboToolbox, consider adding a question "May SOGASHO send you WhatsApp messages?" to the surveys (new answers only; the sync is not changed).

## WhatsApp W4 — campaigns — 14 Dec 2026

**Status:** Built and checked locally; the SQL was pasted on Outdoor and Outdoor Training ("Pasted on both"); browser-checked on the training site as Super Admin (Approve / Reject by database tests only — no second approver on training). ✅ **Accepted by owner 14 Dec 2026** ("Accept W4"). **PASSED** — CI green on da1fdee (checks, supabase-db, secret-scan, migrate-staging). Owner: "Agree, build W4" to the W4 plan with the recommended answers (templates still waiting for Meta may be used, sent only once approved; the list fixed at approval and checked again before each message; 7-day rest between campaigns; sending 08:00–20:00 East Africa Time; people with a blank in their message left out; in-app notifications). Decisions: D-60, T-66.

- **WHATSAPP → Campaigns** (first in the group): every campaign with its group, template, people, when to send and status; filters by status and group; a strip "N campaigns are waiting for your approval"; **New Campaign**.
- **New / Edit Campaign** (full page): name; a saved audience in use; the templates of its group as cards with their Meta status (a note when Meta has not approved it yet); **when to send** — as soon as approved, or a date and time (08:00–20:00 East Africa Time); the **message preview with real people** (arrows to the next person); the card on the right counts live — can be messaged, out of how many, left out (did not agree, opted out, no valid number, **messaged recently**, **missing details**, same number twice) and about how many days at 250 a day; **Submit for Approval** or **Save Draft**.
- **The campaign page**: state strip (Draft, Waiting for Approval, Approved, Rejected with the reason, Cancelled); buttons **Approve**, **Reject** (reason), **Edit**, **Submit for Approval**, **Duplicate**, **Cancel Campaign** (reason), each with a summary pop-up; the message; the counts (today's, or fixed once approved); once approved the **fixed list** — Will be messaged / Left out; details and history.
- **Rules**: Marketing Manager and Super Admin only; nobody approves or rejects a campaign they prepared or submitted; once submitted it is locked (change = Reject → fix, or Duplicate); approval fixes the list of people; a sending time that passed while waiting must be fixed first; approvers are notified on submit, the creator on approve / reject (bell and Notifications page).
- **Not in W4:** sending, pause / resume, delivered / read (W5); Inbox (W6); history and report (W7).
- **Changed:**
  - Database: `supabase/migrations/20270101090000_whatsapp_campaigns.sql` (+ `supabase/sql-editor/20270101090000_whatsapp_campaigns.sql`, `supabase/fresh-project/all_changes_in_order.sql`).
  - App: new `src/lib/whatsapp-campaigns.ts`, `src/server/whatsapp/campaigns.ts`, `src/server/whatsapp/campaign-actions.ts`, `src/app/(app)/whatsapp/campaigns/` (list, filters, labels, form, new, [id], [id]/edit, [id]/campaign-actions); edited `src/lib/whatsapp.ts` (campaign errors), `src/lib/navigation.ts` (Campaigns), `src/lib/notifications.ts` (three campaign notifications), `messages/en.json`.
  - Tests: new `tests/db/whatsapp-campaigns.test.ts` (7), `tests/unit/whatsapp-campaigns.test.ts` (4).
  - Docs: `DECISIONS.md` (T-66, W4 answers in D-60).

**Commands run (14 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run tests/db/whatsapp-campaigns.test.ts` | first: the migration failed ("syntax error at end of input") — a CASE … THEN inside an IF condition ends the condition early in PL/pgSQL; moved it to a variable. Then the test leads were Hot without a follow-up date (LEAD_FOLLOW_UP_REQUIRED); made them Cold. **7 passed** |
| `npx tsc --noEmit`, `npx eslint` (campaign files) | clean |
| `npm run check` | first: the SQL Editor paste files were out of date (expected); after `npm run db:sql-editor`: exit 0 — **62 files / 850 tests passed**, build OK |

**Browser check (14 Dec 2026, training site :3001, Super Admin)** — after the owner pasted the W4 file on both ("Pasted on both"):
| Check | Result |
|---|---|
| WHATSAPP → Campaigns | first in the group; list, status / group filters, "No campaigns yet" ✔ |
| Practice set-up | switched "Practice expired customers" back on; wrote a Draft template "Practice expired offer" (Expired customers) ✔ |
| New Campaign | audience list, the group's template as a card with its Draft badge and the "Meta has not approved" note; live count **1 can be messaged out of 3**, 2 did not agree, about 1 day at 250 a day; preview with the real person: "Hello ayaanle ducaale, your SOGASHO FTTA service ended on 25/11/2026. Visit Adna to renew this week." ✔ |
| Sending time | 21:00 refused in the form (hint turns red, buttons off); 09:00 tomorrow accepted ✔ |
| Submit for Approval | saved and submitted → "Waiting for Approval"; **no Approve / Reject buttons on my own campaign**, strip "you cannot approve your own campaign"; history ✔ |
| Duplicate → Edit → Save Draft | copy opens in the form, saved as Draft ✔ |
| Cancel Campaign | pop-up with summary, button off until a reason is typed; "Cancelled by Sakariye Qalib: Practice copy, not needed." ✔ |
| Fixed after the check | "Submitted for approval (1 people)" → "(1 person)"; "The template is Draft at Meta" → "Meta has not approved the template yet (it is Draft)"; a cancelled campaign that was never approved no longer shows "People Today" — rebuilt and rechecked ✔ |
| Approve / Reject | **not clicked in the browser**: the training site has only one Super Admin and no Marketing Manager, so there is nobody else to approve. Covered by the database tests (approve fixes the list, reject with reason, self-approval refused, time passed, notifications) |

**Commands run (after the fixes)**
| Command | Result |
|---|---|
| `npm run check` | exit 0 — **62 files / 850 tests passed**, build OK |

**Owner steps:** paste `supabase/sql-editor/20270101090000_whatsapp_campaigns.sql` into the SQL Editor of **Outdoor** and of **Outdoor Training** — done on both ("Pasted on both").

## WhatsApp W5 — sending and statuses — 14 Dec 2026

**Status:** Built and checked locally; the SQL was pasted on Outdoor and Outdoor Training ("Pasted on both"); browser-checked on the training site as Super Admin (the approved-campaign screens only by tests — no second approver on training, and training never sends); the owner also prepared and submitted "DECEMBER OFFER" there. ✅ **Accepted by owner 14 Dec 2026** ("Accept W5"). **PASSED** — CI green on ff8bb13 (checks, supabase-db, secret-scan, migrate-staging). Owner: "Agree, build W5" to the W5 plan with the recommended answers (Send a Test to the test numbers, real sending only in Live; daily limit setting, default 250; 3 retries; pause / resume / cancel the rest without a new approval; a stopped template pauses the campaign; STOP / JOOJI opt out at once; notifications on complete / self-pause). Decisions: D-60, T-67 (also CLAUDE.md: the secret-key rule now lists the WhatsApp sender and webhook).

- **The sender** (server only, never the browser): every minute (timer while the app runs where the Meta keys are set, or the host's scheduler calling `/api/cron/whatsapp-send` with `CRON_SECRET`), straight after an approval or a resume, and **Send Now**. It sends only in **Live** mode, **08:00–20:00** East Africa Time, when the campaign's time has come, when **Meta approved the template**, and within the **daily limit**. Each person is **claimed first** (never sent twice) and **checked again** just before their message (opted out, no longer agreed, messaged by another campaign in 7 days, renewed, voucher used / revoked / expired, lead converted or lost, survey answer deleted → skipped with the reason).
- **Results:** Meta accepted → Sent; temporary problems retried after about 5, 30 and 120 minutes, then Failed; permanent problems (e.g. not a WhatsApp number) Failed at once with the reason; a set-up problem (keys) waits; a template problem pauses the campaign itself. Every attempt is in the Meta call log. A campaign with nobody waiting becomes **Completed** and its creator is told.
- **Meta's updates** (`/api/whatsapp/webhook`, Meta's signature checked on every call): Sent → Delivered → Read, never backwards; Failed after Sent. A reply that is just **STOP** or **JOOJI** opts the number out at once. Other replies are only counted (the Inbox keeps them from W6). Only message ids and statuses are logged — never text or numbers. **Works only once the system has a public address.**
- **Campaign page:** a **Progress** card (waiting, sent, delivered, read, failed, skipped, a bar) and what happens next in plain words (e.g. "WhatsApp is not Live", "Outside sending hours — continues at 08:00", "The daily limit is reached — continues from about …"); buttons **Send Now**, **Pause**, **Resume**, **Send a Test**, **Cancel the Rest**; the people list in tabs (Everyone, Waiting, Sent, Failed / Skipped, Left out) with each person's status, time and reason. Campaigns list: Sending / Paused / Completed and "sent / people".
- **Settings → WhatsApp:** the **daily limit**; a **Campaign Sender** panel — Ready / Not Live / Outside hours / Daily limit reached, messaged in the last 24 hours, can still be messaged, campaigns sending, last update from Meta, the address to give Meta, and whether `WHATSAPP_VERIFY_TOKEN` and `WHATSAPP_APP_SECRET` are set (never their values).
- **Not in W5:** the Inbox and replies (W6); message history on customer / lead / voucher pages and the report (W7).
- **Changed:**
  - Database: `supabase/migrations/20270102090000_whatsapp_sending.sql` (+ `supabase/sql-editor/20270102090000_whatsapp_sending.sql`, `supabase/fresh-project/all_changes_in_order.sql`).
  - App: new `src/lib/whatsapp-send.ts`, `src/server/whatsapp/sender.ts`, `src/server/whatsapp/scheduler.ts`, `src/app/api/cron/whatsapp-send/route.ts`, `src/app/api/whatsapp/webhook/route.ts`, `src/app/(app)/whatsapp/campaigns/[id]/campaign-progress.tsx`; edited `src/instrumentation.ts`, `src/proxy.ts` (webhook needs no sign-in), `src/lib/supabase/admin.ts` (allowed uses), `src/server/whatsapp/meta.ts` (sendTemplate, key names), `campaign-actions.ts` (pause, resume, Send Now, Send a Test), `campaigns.ts`, `queries.ts`, `actions.ts` (daily limit), `src/lib/whatsapp-campaigns.ts`, `src/lib/whatsapp.ts`, `src/lib/notifications.ts`, the campaign list / page / buttons / labels, Settings → WhatsApp, `messages/en.json`, `.env.example` (names only).
  - Tests: new `tests/db/whatsapp-sending.test.ts` (11), `tests/unit/whatsapp-sending.test.ts` (7).
  - Docs: `DECISIONS.md` (T-67, W5 answers in D-60), `CLAUDE.md` (secret-key rule), `docs/06-operations/pilot-readiness.md` (cron and Meta webhook set-up at go-live).

**Commands run (14 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run tests/db/whatsapp-sending.test.ts` | first: 8 failed — the test switched a template in use to "waiting for Meta" (not allowed: in use means approved), and the campaign it left behind used the later tests' daily limit; fixed the test. **11 passed**; all WhatsApp database tests **45 passed** |
| `npx vitest run tests/unit/whatsapp-sending.test.ts` | first: 1 failed (the test set the wrong variable for the training site); fixed — **7 passed** |
| `npx tsc --noEmit`, `npx eslint` | clean |
| `npm run check` | exit 0 — **64 files / 868 tests passed**, build OK |

**Browser check (14 Dec 2026, training site :3001, Super Admin)** — after the owner pasted the W5 file on both ("Pasted on both"):
| Check | Result |
|---|---|
| Settings → WhatsApp | daily limit field (250); **Campaign Sender** panel: Not Live, 0 / 250 messaged, 250 can still be messaged, 0 campaigns sending, no update from Meta, the training note (no webhook here) ✔ |
| Daily limit | 0 refused ("whole number from 1 to 100,000"); 300 saved and shown (0 / 300); set back to 250 ✔ |
| Campaign page (Waiting for Approval) | **Send a Test** shown but off, with "Sending needs the Meta keys on this server (never on the training site)"; no Send Now / Pause before approval ✔ |
| `/api/whatsapp/webhook` | reachable without signing in (not sent to the sign-in page); Meta's check refused (403) and updates refused on the training site (404) ✔ |
| `/api/cron/whatsapp-send` | 401 without the secret ✔ |
| Progress card, Pause / Resume / Send Now, people tabs | **not seen in the browser**: they appear once a campaign is approved, and the training site has no second approver (see W4) and never sends. Covered by the database tests (sending, retries, statuses, STOP, pause / resume / cancel) and the build |

**Owner steps:** paste `supabase/sql-editor/20270102090000_whatsapp_sending.sql` into the SQL Editor of **Outdoor** and of **Outdoor Training** — done on both ("Pasted on both"). Nothing else now: the two new keys and Meta's webhook set-up wait for hosting (written in pilot-readiness.md).

## WhatsApp W6 — the Inbox — 15 Dec 2026

**Status:** Built and checked locally; the SQL was pasted on Outdoor and Outdoor Training ("Pasted on both"); browser-checked on the training site as Super Admin (the empty Inbox only — conversations need the public address; covered by tests). ✅ **Accepted by owner 15 Dec 2026** ("Accept W6"). **PASSED** — CI green on 66a6d92 (checks, supabase-db, secret-scan, migrate-staging). Owner: "Agree, build W6" to the W6 plan with the recommended answers (the team sees New and their own and may Take It; New → Open → Waiting for Customer → Resolved; reply box closes after 24 hours; media opened from Meta, not copied; text replies; blue ticks; notifications once per batch; Customer Asked to Stop). Decisions: D-60, T-68 (also CLAUDE.md: the webhook may call `whatsapp_inbound_message`).

- **WHATSAPP → Inbox** (first in the WhatsApp menu; the Follow-up Team sees it too): the conversation list with tabs **Mine** (unread count), **New** (count) and **All** (managers), a status filter and name / number search; each row shows the name (our customer, lead or voucher holder — else the WhatsApp name), last message, time, status, who has it and an unread count.
- **The conversation:** the customer's messages and our replies (Sent / Delivered / Read / Not sent), **our campaign messages** to the number in place, **internal notes** (never sent; who and when) and the history (taken, assigned, status, reopened, opted out). Buttons **Take It** / **Take Over**, **Assign** (managers; or back to New), **Waiting for Customer**, **Resolve**, **Reopen**, **Internal Note**, **Customer Asked to Stop**. The **reply box** shows how long free replies remain ("You can reply freely for 5 more hours"); after 24 hours it closes with an explanation; only the person handling it can reply.
- **Customer Details:** customer, product, branch, sold, paid until (estimated), last follow-up; leads, vouchers and earlier campaigns for the number; opted out.
- **Photos / voice notes / documents** open from Meta when clicked (never stored here). The page checks for new messages every 20 seconds. On a phone the list and the conversation open one at a time.
- **Behind it:** each customer message is kept once (Meta may send it again); a new message reopens a Waiting / Resolved conversation and tells the person handling it once (not again until they open it); opening it clears unread and gives the customer blue ticks; replies are checked in the database (permission, handler, 24 hours), sent to Meta, and Meta's answer is recorded.
- **Needs the public address** (as W5): on the training site the Inbox stays empty.
- **Not in W6:** sending a template from a conversation (later if wanted); message history on customer / lead / voucher pages and the report (W7).
- **Changed:**
  - Database: `supabase/migrations/20270103090000_whatsapp_inbox.sql` (+ `supabase/sql-editor/20270103090000_whatsapp_inbox.sql`, `supabase/fresh-project/all_changes_in_order.sql`).
  - App: new `src/lib/whatsapp-inbox.ts`, `src/server/whatsapp/inbox.ts`, `src/server/whatsapp/inbox-actions.ts`, `src/app/api/whatsapp/media/[id]/route.ts`, `src/app/(app)/whatsapp/inbox/` (page, conversation, customer details, filters, auto refresh); edited `src/lib/whatsapp-send.ts` (customer messages from the webhook), `src/app/api/whatsapp/webhook/route.ts`, `src/server/whatsapp/meta.ts` (sendText, markRead, fetchMedia), `src/lib/whatsapp.ts` (errors), `src/lib/navigation.ts` (Inbox), `src/lib/notifications.ts`, `src/lib/supabase/admin.ts` (allowed uses), `messages/en.json`, `CLAUDE.md`.
  - Tests: new `tests/db/whatsapp-inbox.test.ts` (6), `tests/unit/whatsapp-inbox.test.ts` (2); `tests/unit/whatsapp-sending.test.ts` (webhook) extended.
  - Docs: `DECISIONS.md` (T-68, W6 answers in D-60), `CLAUDE.md`.

**Commands run (15 Dec 2026, local)**
| Command | Result |
|---|---|
| `npx vitest run tests/db/whatsapp-inbox.test.ts` | first: all failed — the shared "updated" trigger needs an `updated_by` column on conversations (added); then 1 failed — the history read treated a status name as a person's id (fixed: names only for assignments); the name test made to use a customer record. **6 passed**; all WhatsApp database tests **51 passed** |
| `npx vitest run tests/unit/whatsapp-sending.test.ts tests/unit/whatsapp-inbox.test.ts` | **7 + 2 passed** |
| `npx tsc --noEmit`, `npx eslint` | clean |
| `npm run check` | exit 0 — **66 files / 876 tests passed**, build OK |

**Browser check (15 Dec 2026, training site :3001, Super Admin)** — after the owner pasted the W6 file on both ("Pasted on both"):
| Check | Result |
|---|---|
| WHATSAPP menu | **Inbox** first, then Campaigns, Audiences, Templates, Opt-outs ✔ |
| Inbox (manager) | opens on **New**: "No new conversations", tabs Mine · New · All, status filter, search, "Choose a conversation on the left" ✔ |
| All + Resolved filter | "No conversations match these filters." ✔ |
| Mine | "No conversations are assigned to you." ✔ |
| A conversation address that does not exist / is not yours | "This conversation is not available to you…" ✔ |
| `/api/whatsapp/media/<id>` for a message that does not exist | 404 ✔ |
| Taking, assigning, replying, notes, Customer Details | **not seen in the browser**: no customer messages can reach the training site (no public address, WhatsApp Off). Covered by the database tests and the build |

**Owner steps:** paste `supabase/sql-editor/20270103090000_whatsapp_inbox.sql` into the SQL Editor of **Outdoor** and of **Outdoor Training** — done on both ("Pasted on both").

## Follow-up report — Every Customer (customer lifetime) — 16 Dec 2026

**Status:** Built and checked locally; the SQL was pasted on Outdoor and Outdoor Training ("Pasted on both"); browser-checked (below). ✅ **Accepted by owner 16 Dec 2026** ("accept"). **PASSED** — CI green on 7e51999 (checks, supabase-db, secret-scan, migrate-staging). The first run on 3497d1c failed in an unrelated, timing-dependent test (`tests/db/change-log.test.ts`: insert and update in the same clock tick); fixed in 7e51999 by starting `updated_at` a minute back. Owner request (16 Dec 2026) and "Agree with all" to the recommendation. Decisions: D-61, T-70.

- **Reports → Follow-up outcome** now has two boxes: **Monthly Totals** (unchanged) and **Every Customer** — one row per customer due in the period: Customer, Index Number (masked as in other reports), Branch, City, Agent, First sale, Latest sale, Approved sales, Months with us, Times expired, Months expired, **Which months** (e.g. "Mar 2027, Apr 2027"), Status now (Active / Still expired / Unknown). Most-expired customers first.
- **Rule:** expired from the month the Follow-up Team recorded **Expire** until the month before the customer's next approved sale; still expired up to this month if they have not come back; Not Reached and Not Reviewed are never counted as expired; refunded sales do not count as coming back. The report's "basis" line explains this.
- **Downloads:** Excel has two sheets (Monthly Totals, Every Customer); CSV has the customers; PDF the totals and 10 customer columns.
- **Duplicates (owner question):** confirmed already blocked for every agent, the same agent included; no rule changed. A new test proves the same agent is blocked (phone, Index, both, and while the first sale is still waiting).
- **Changed:**
  - Database: `supabase/migrations/20270104090000_follow_up_customer_lifetime.sql` (+ `supabase/sql-editor/20270104090000_follow_up_customer_lifetime.sql`, `supabase/fresh-project/all_changes_in_order.sql`).
  - App: `src/server/reports/data.ts`, `src/lib/reports.ts` (`monthList`), `src/app/(app)/reports/[report]/page.tsx`, `src/app/api/reports/[report]/route.ts`, `messages/en.json`.
  - Tests: new `tests/db/follow-up-lifetime.test.ts` (6); `tests/unit/reports.test.ts` (+1).
  - Docs: `DECISIONS.md` (D-61, T-70).
- **Commands:** `npm run db:sql-editor`; `npm run check` — lint, typecheck, 69 files / 887 tests passed, build passed.

**Owner steps:** paste `supabase/sql-editor/20270104090000_follow_up_customer_lifetime.sql` into the SQL Editor of **Outdoor** and of **Outdoor Training** — done on both ("Pasted on both").

**Browser check (16 Dec 2026):**

| Check | Result |
|---|---|
| Outdoor (localhost:3000), Follow-up outcome, Year | Monthly Totals and Every Customer boxes and the new basis line shown; no follow-ups there yet ("Nothing in this period") ✔ |
| Training copy with the new code (localhost:3001), Year 2026 | Monthly Totals: November 2026, 3 due, 3 Expire ✔; Every Customer: 3 rows — first and latest sale October 2026, 1 approved sale, 3 months with us, expired once, 2 months "Nov 2026, Dec 2026", Still expired ✔ |
| Downloads on the training copy | CSV (customer columns and rows, months in quotes), Excel (2 sheets) and PDF all 200 ✔ |

## Phase 20 — P20-1 Security review — 16 Dec 2026

**Status:** Built and checked locally; the SQL was pasted on Outdoor Training and Outdoor ("Pasted on both"). ✅ **Accepted by owner 16 Dec 2026** ("Accept P20-1"), including the written acceptance of F-5 and F-6. **PASSED** — CI green on b4fcdea, as seen by the owner on GitHub Actions ("Green — accept"; my own status check was blocked by GitHub's hourly limit for unsigned requests). Security headers confirmed live on outdoor-training.vercel.app (CSP, X-Frame-Options, nosniff, referrer and permissions policy, HSTS). Owner: "Agree, build P20-1". Phase 20 answers (16 Dec 2026): retention 7 years including leave documents (built in P20-2); all four cities go live at once; WhatsApp W7 waits until Meta approves the payment method; production = the current "Outdoor" Supabase project and Vercel "outdoor"; "Outdoor Training" only for training employees. Decision: T-71. Report: `docs/04-quality/security-review.md`.

- **Checked across the whole database (new permanent tests):** no rights for anonymous visitors on any table, view, counter or the `app` schema; anonymous visitors may call only the two sign-in lockout functions; signed-in users cannot write any table directly; every table and storage rule reaches the active-user check; the 15 server-only functions are closed to signed-in users; every function with extra rights has a safe search path; both file buckets private with size and type limits.
- **Checked live:** every API route on outdoor-training.vercel.app sends signed-out callers to sign in; the cron route answers 401 without the secret.
- **Fixed:** security headers on every response (F-1); counters closed to anon / authenticated (F-2); semver advisory and a CI package audit (F-3); downloads limited to 30 per person per 10 minutes (F-4).
- **Clean:** Git history (no secrets), logs (no phone numbers, codes or tokens), secret-key use (as CLAUDE.md), no HTML injection.
- **Open:** **H-1** replace the keys shown in screenshots (owner; blocks go-live); **F-5** sign-in lockout callable before sign-in and **F-6** inline scripts in the CSP — need the owner's acceptance; go-live items G-1 (stop automatic migrations to Outdoor), G-2 (paid plan + restore drill), G-3 (Vercel preview protection), G-4 (Supabase Security Advisor).
- **Changed:**
  - Database: `supabase/migrations/20270105090000_security_review.sql` (+ `supabase/sql-editor/20270105090000_security_review.sql`, `supabase/fresh-project/all_changes_in_order.sql`).
  - App: new `src/lib/security-headers.ts`, `src/server/exports/rate.ts`; edited `next.config.ts`, `src/app/api/reports/[report]/route.ts`, `src/app/api/surveys/[key]/export/route.ts`, `src/app/api/payroll/[month]/route.ts`.
  - CI: `.github/workflows/ci.yml` (package audit); `package-lock.json` (semver).
  - Tests: new `tests/db/security-review.test.ts` (9), `tests/unit/security-headers.test.ts` (3).
  - Docs: new `docs/04-quality/security-review.md`; `DECISIONS.md` (T-71).
- **Commands:** `npm audit` (1 moderate → `npm audit fix` → 0); `npm run db:sql-editor`; `npm run check` — lint, typecheck, 71 files / 899 tests passed, build passed.

**Browser check (training copy with the new code, localhost:3001):** headers present (CSP, X-Frame-Options DENY, nosniff, referrer policy, permissions policy, COOP; no HSTS on plain http as intended) ✔; dashboard and 12 main pages load ✔; report filters work ✔; voucher print preview (PDF in the page) shows ✔; no blocked-content messages in the console ✔.

**Owner steps:** paste `supabase/sql-editor/20270105090000_security_review.sql` into the SQL Editor of **Outdoor Training** and **Outdoor** — done on both ("Pasted on both"); a report download on the training copy afterwards: 200 ✔.

## Phase 20 — P20-2 Data retention — 16 Dec 2026

**Status:** Built and checked locally; the SQL was pasted on Outdoor Training and Outdoor ("Pasted on both"); browser-checked (below). ✅ **Accepted by owner 17 Dec 2026** ("Accept P20-2"). **PASSED** — CI green on 8f816a6 (checks, supabase-db, secret-scan, migrate-staging; owner's GitHub Actions screenshot); both Vercel sites deployed. The first run on ba684c1 failed at the new package audit: a critical `vite` advisory published that day (test tool only) — fixed in 8f816a6 (vite 8.4.4, security report F-8). Owner: "Agree, build P20-2" (Q1 Super Admin review for 7-year data · Q2 daily run on the first page opened · Q3 WhatsApp words cleared, record kept · Q4 new SMS code after 90 days · Q5 notifications and emails 1 year). Decisions: D-28 (closed), T-72.

- **Rules** in the database: 7 years for business records (sales, customers, leads, vouchers, approvals, switches, refunds, stock, payroll, targets, rankings, audit and history); leave 7 years after the person leaves; sign-in records 90 days; notifications and alert emails 1 year; WhatsApp words 2 years; WhatsApp consent for ever; surveys as KoboToolbox keeps them.
- **Daily clean-up** (first page opened each day): removes sign-in codes, sessions and lockouts older than 90 days, notifications and emails older than a year, and clears WhatsApp words older than 2 years — keeping who, when and status. Counts only are recorded (Data Retention page and activity log). The change history now stores WhatsApp words as `***`.
- **Settings → Data Retention** (Super Admin): each kind of data, how long it is kept, what happens after, the oldest record, how many are due now, and the last 10 clean-ups.
- **7-year records:** nothing can be due before October 2033; never removed automatically. The review / archive / removal procedure is written in `docs/06-operations/retention.md` (removal will be a reviewed database change prepared then — not a button today).
- **Changed:**
  - Database: `supabase/migrations/20270106090000_data_retention.sql` (+ `supabase/sql-editor/20270106090000_data_retention.sql`, `supabase/fresh-project/all_changes_in_order.sql`).
  - App: new `src/server/retention/queries.ts`, `src/app/(app)/settings/retention/page.tsx`; edited `src/components/layout/notification-bell.tsx`, `src/app/(app)/settings/settings-shell.tsx`, `messages/en.json`.
  - Tests: new `tests/db/data-retention.test.ts` (6).
  - Docs: new `docs/06-operations/retention.md`; `DECISIONS.md` (D-28 closed, T-72).
- **Commands:** `npm run db:sql-editor`; `npm run check` — lint, typecheck, 72 files / 905 tests passed, build passed.

**Owner steps:** paste `supabase/sql-editor/20270106090000_data_retention.sql` into the SQL Editor of **Outdoor Training** first, then **Outdoor**. — done on both ("Pasted on both").

**Browser check (17 Dec 2026, training copy with the new code, localhost:3001):** Settings shows the new **Data Retention** tab ✔; the 10 kinds of data with their periods and what happens after ✔; oldest records (sales 24/10/2026, stock 23/10/2026, payroll 06/12/2026, history 23/10/2026, leave 07/12/2026, sign-in 23/10/2026, notifications 25/10/2026, WhatsApp words none yet, consent 14/12/2026, surveys 08/12/2026) and 0 due everywhere ✔; the first daily clean-up ran when the first page opened (17/12/2026 10:44, "Nothing was due") ✔.

## Phase 20 — P20-3 Accessibility — 17 Dec 2026

**Status:** Built and checked on the training copy (Super Admin, then a practice agent / Team Leader). ✅ **Accepted by owner 17 Dec 2026** ("Accept P20-3"). **PASSED** — CI green on ba5d22e (checks, supabase-db, secret-scan, migrate-staging; checked here and by the owner); both Vercel sites deployed. No database change. Owner: "Agree, build P20-3" (WCAG 2.1 AA; practice agent sign-in for agent screens; no CI accessibility test). Decision: T-73. Report: `docs/04-quality/accessibility-review.md`.

- **Checked:** 45 screens with axe (WCAG 2.1 A + AA) — all pass after the fixes; every screen file with the jsx-a11y strict rules; 20 screens at phone width (375 px) — none scrolls sideways; keyboard (Tab order, focus ring, skip link, sidebar); sign-in, SMS code and change password by hand (labels, autofill hints, number keypad, errors announced).
- **Fixed (9):** chart columns (role), figure tiles (spoken name = visible text), leave file field (name, out of Tab order), wide tables reachable by keyboard, New Audience summary list, Give Voucher placeholder contrast, sidebar headings (hidden from Tab when folded, white focus ring when open), **Skip to main content** link on every page, payroll sort buttons and survey chart links at least 24 px (payroll columns announce the sort order).
- **Accepted:** the cursor starts in the SMS-code and voucher-code boxes; small inline text links; no automatic accessibility test in CI (re-run steps in the report).
- **Changed:**
  - App: `src/app/(app)/layout.tsx` (skip link, main area id), `src/components/layout/sidebar-nav.tsx`, `src/components/ui/table.tsx`, `src/components/dashboard/overview.tsx`, `src/components/dashboard/parts.tsx`, `src/app/(app)/leave/leave-ui.tsx`, `src/app/(app)/payroll/payroll-ui.tsx`, `src/app/(app)/surveys/survey-parts.tsx`, `src/app/(app)/vouchers/give/give-form.tsx`, `src/app/(app)/whatsapp/audiences/audience-builder.tsx`, `src/app/(app)/settings/retention/page.tsx` (one table frame), `messages/en.json`.
  - Docs: new `docs/04-quality/accessibility-review.md`; `DECISIONS.md` (T-73).
- **Commands:** `npm run check` — lint, typecheck, 72 files / 905 tests passed, build passed.

## Phase 20 — P20-5 Load test — 17 Dec 2026

**Status:** Built and checked; the two speed-only SQL files were pasted on Outdoor Training and Outdoor ("pasted both", after the order check refused 08 before 07). ✅ **Accepted by owner 17 Dec 2026** ("Accept P20-5"). **PASSED** — on main as 08d28e0; CI green (checks, supabase-db, secret-scan, migrate-staging, load-test); both Vercel sites deployed. Owner: "proceed" to the plan and to both speed fixes after they were explained. P20-4 (full UAT) skipped by the owner ("focus on this alone no need for the rest"). Decision: T-74. Report: `docs/04-quality/load-test.md`.

- **Test:** throw-away Supabase database on GitHub (never Outdoor or Outdoor Training) with 3× fake data — 140 agents, 15 teams, 64,780 sales over 2 years, 62,533 follow-ups; nine real actions run as the real roles (pgbench): alone, at a busy month-end pace (≈ 1 sale a second, ≈ 8× the expected peak), and under stress.
- **First run:** far too slow under load (Sales report 10 min, Every Customer 7 min, Sales Overview 42 s, even submitting a sale 15 s); rules held (no duplicates, no negative stock).
- **Fix 1 (`20270107090000_load_speed`):** who may see what worked out once per screen instead of once per row.
- **Fix 2 (`20270108090000_load_speed_2`):** filters read once instead of 8 times per row, phone / Index joined in one go, fresh query plans for the big screens.
- **Result:** at a busy month-end every action p95 ≤ 0.66 s (Sales Overview 0.32 s, Sales report 0.66 s, Every Customer 0.38 s, submit 0.51 s); payroll for 140 agents 0.13 s; stress throughput 0.5 → 11.5 actions a second; duplicates 0, negative stock 0, failed sessions 0. Live training pages 0.7–1.8 s.
- **Kept:** the load test runs on GitHub on every database change.
- **Recommendation (owner, optional):** Vercel function region near the Supabase region (now Washington, iad1).
- **Changed:**
  - Database: `supabase/migrations/20270107090000_load_speed.sql`, `supabase/migrations/20270108090000_load_speed_2.sql` (+ `supabase/sql-editor/…`, `supabase/fresh-project/all_changes_in_order.sql`).
  - Load test: new `.github/workflows/load-test.yml`, `supabase/load/seed.sql`, `supabase/load/run.sh`, `supabase/load/bench/01…09`.
  - Docs: new `docs/04-quality/load-test.md`; `DECISIONS.md` (T-74).
- **Commands:** `npm run db:sql-editor`; `npm run check` — lint, typecheck, 72 files / 905 tests passed, build passed; load-test runs on GitHub (5 runs; final on 51c600f green).

**Owner steps:** paste `supabase/sql-editor/20270107090000_load_speed.sql` then `20270108090000_load_speed_2.sql` on **Outdoor Training** and **Outdoor** — done on both.
