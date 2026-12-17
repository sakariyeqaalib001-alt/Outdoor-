# Security review — Phase 20, step P20-1

**Date:** 16 Dec 2026 · **Scope:** the whole system as it stands after WhatsApp W6 and the Follow-up "Every Customer" report (D-61) · **Decision:** T-71 · **Sources:** SDD §23 (security and privacy), CLAUDE.md non-negotiable rules.

Production will use the current Supabase project **"Outdoor"** and the Vercel Pro project **"outdoor"** (owner, 16 Dec 2026); **"Outdoor Training"** is only for training employees.

## 1. Threat model (what we protect, from whom, how)

| What is protected | Who could misuse it | Main protections |
|---|---|---|
| Customer phone numbers, Index Numbers, names | Outsiders; staff outside their scope; a dismissed employee | Sign-in with password + SMS code; Row Level Security (RLS) on every table with the active-user check; scope (own / team / city / all); masked phone/Index in reports for roles without customer access; exports logged and rate-limited |
| Sales, approvals, stock, refunds, payroll | Staff changing records to gain pay or hide stock | No direct table writes — every change goes through a database function that checks permission, scope, no self-approval and the business rules; append-only history (change log, audit events, activity log); finalized months locked |
| Sign-in | Password guessing; SMS-code guessing | Lockout after 5 failures for 15 minutes; 3 SMS codes per 15 minutes; code valid 5 minutes, limited attempts; session bound to the verified code |
| Server keys (Supabase secret key, Telesom, Kobo, Meta, cron secret) | Anyone who sees them | Only in `.env.local` / Vercel settings; never in Git (secret scan in CI + history scan below); secret key used only in the server places CLAUDE.md lists |
| Scheduled jobs and the WhatsApp webhook (no user signs in) | Outsiders calling them | Cron: `CRON_SECRET` (≥ 32 characters, timing-safe compare); webhook: Meta's HMAC signature with the app secret; both refuse on the training site |
| The pages themselves | Cross-site scripting, click-jacking, mixed content | React escaping (no `dangerouslySetInnerHTML`); security headers (section 3); the browser talks only to our own site |
| Files (leave documents, voucher artwork) | People without the right | Private buckets, size and type limits, storage rules with the active-user check, short-lived signed links |

## 2. Checks made and results

| # | Check | How | Result |
|---|---|---|---|
| 1 | RLS on every table | test (existing, foundation) | ✔ all tables |
| 2 | Anonymous visitors: no table, view or sequence rights; no `app` schema | new test `tests/db/security-review.test.ts` | ✔ after fix **F-2** |
| 3 | Anonymous visitors can call only the sign-in lockout functions | new test | ✔ (`auth_lockout_until`, `auth_record_failure`) — see **F-5** |
| 4 | Signed-in users cannot write any table directly | new test | ✔ none |
| 5 | Every access rule (tables and storage) reaches the active-user check | new test (follows helpers and parent tables) | ✔ all of them |
| 6 | Server-only functions closed to signed-in users | new test (exact list of 15) | ✔ |
| 7 | Every SECURITY DEFINER function has `search_path = ''` | new test | ✔ all |
| 8 | Storage buckets private with limits | new test | ✔ both |
| 9 | API routes refuse signed-out callers | live probe of outdoor-training.vercel.app | ✔ every route → sign-in page (307); cron → 401; health → 200 (by design, no data) |
| 10 | Secret key used only in allowed places | code search | ✔ `admin.ts`, OTP, users, email, Kobo sync, WhatsApp sender/webhook — as CLAUDE.md |
| 11 | No HTML injection with user data | code search | ✔ no `dangerouslySetInnerHTML` |
| 12 | Logs never hold phone numbers, codes, tokens or passwords | review of every `console.*` | ✔ (codes, counts and error types only) — see **F-7** |
| 13 | Packages with known vulnerabilities | `npm audit` | 1 moderate (semver ReDoS) → fixed **F-3**; now 0; CI fails on high/critical |
| 14 | Secrets in Git history | scan of all commits for Supabase, JWT, Meta, private-key and `KEY=value` patterns | ✔ none; only `.env.example` (names) tracked |
| 15 | Security headers | unit test + browser check on the training copy | ✔ added **F-1** |
| 16 | Rate limits | review | sign-in ✔, SMS code ✔, Sync now ✔ (one run per survey at a time), downloads ✗ → fixed **F-4** |

## 3. Security headers now sent (F-1)

`Content-Security-Policy` (only our own site; no plugins; no embedding; forms only to our site), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera, microphone, location, payment, USB off), `Cross-Origin-Opener-Policy: same-origin`, and on Vercel (HTTPS) also `Strict-Transport-Security` (2 years) and `upgrade-insecure-requests`. Code: `src/lib/security-headers.ts`, `next.config.ts`.

## 4. Findings register

Severity: Critical · High · Medium · Low · Info. Status: Fixed · Open (owner) · Accepted (needs the owner's written acceptance).

| ID | Severity | Finding | Fix / decision | Status |
|---|---|---|---|---|
| **H-1** | **High** | The Supabase secret key (Outdoor), Telesom username / password / API key and the Kobo token were shown in screenshots during the Vercel set-up (16 Dec 2026). | Owner replaces them: Telesom (new password + API key), Supabase → Outdoor → new secret key (then disable the old one), Kobo → new API token; update `.env.local`, `.env.training.local` where used, and both Vercel projects; redeploy. | **Open (owner) — blocks go-live** |
| F-1 | Medium | No browser security headers (SDD §23.1 asks for CSP, HSTS, frame-ancestors, referrer policy). | Added (section 3). Checked: pages, filters, voucher PDF preview and downloads work; no blocked content. | Fixed |
| F-2 | Low | Three number counters (sequences) were usable by `anon` / `authenticated` through Supabase's default grants (not reachable through the website's API, but should not be granted). | Revoked, and the default for future counters changed. Test added. | Fixed |
| F-3 | Low | `semver` 6.x had a moderate ReDoS advisory (only used by build tools on fixed input). | `npm audit fix` (lock file only); CI now runs `npm audit --audit-level=high`. | Fixed |
| F-4 | Medium | No rate limit on downloads (SDD §23.1); a signed-in person could load the database with repeated large exports. | At most 30 downloads per person in 10 minutes (reports, survey exports, payroll sheets, payslips), checked before any work and enforced by a trigger on the export log; refused with "429". | Fixed |
| F-5 | Low | The sign-in lockout functions can be called without signing in (needed: the sign-in form runs before sign-in). Someone who knows a phone number or email could lock that account for 15 minutes — the same as typing a wrong password 5 times on the form. Supabase Auth also has its own limits. | Inherent to any lockout; no data is shown or changed. | **Accepted (owner, 16 Dec 2026, "Accept P20-1")** |
| F-6 | Low | The Content Security Policy allows inline scripts (`'unsafe-inline'`): Next.js needs them unless every page is made dynamic with nonces, which would switch off the fast static page shells. React escaping and no `dangerouslySetInnerHTML` remain the main XSS protection. | Keep; revisit if Next.js hash-based CSP leaves "experimental". | **Accepted (owner, 16 Dec 2026, "Accept P20-1")** |
| F-7 | Info | A Telesom refusal is logged with Telesom's short reply text (`msg`); it has never contained the phone number in tests, but it is outside our control. | Keep; reviewed again at P20-5. | Info |
| F-8 | Critical (test tool only) | 17 Dec 2026: a new advisory for `vite` 8.3.0–8.3.6 (dev server reachable over the network could run code), found by the new CI package audit on ba684c1. Vite is used only by the test tool (Vitest), never by the app or the hosted sites. | `npm audit fix` → vite 8.4.4 (lock file only); `npm run check` passed. | Fixed |
| G-1 | Go-live item | CI job "migrate-staging" would push every new migration to "Outdoor" automatically if its GitHub secrets were ever added. Today they are not set (the job skips). Once "Outdoor" is production, database changes must be released by the owner. | At P20-6: rename/remove the job; the owner pastes SQL on Outdoor Training first, then Outdoor. | P20-6 |
| G-2 | Go-live item | Production needs daily backups and a restore test (SDD §24). | Owner checks the Supabase plan of "Outdoor" (paid plan); restore drill at P20-6. | P20-6 |
| G-3 | Go-live item | Vercel preview (test) deployments of branches use the same keys. | Owner: Vercel → outdoor → Settings → Deployment Protection → **Vercel Authentication: Standard Protection** (previews need a Vercel sign-in). | Owner check |
| G-4 | Go-live item | Supabase's own **Security Advisor** (dashboard) checks settings outside the migrations (Auth, leaked-password protection, etc.). | Owner: Supabase → Outdoor → Advisors → Security Advisor; send me a screenshot of the list. | Owner check |

**Result:** no open Critical finding; one open High finding (**H-1**, owner action) that must be closed before go-live; F-5 and F-6 accepted by the owner on 16 Dec 2026 ("Accept P20-1").
