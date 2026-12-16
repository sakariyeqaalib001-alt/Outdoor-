# Traceability matrix

Requirement groups from BRD v1.5 Appendix C, with build and test status. Update at every phase gate.

Status: **Not started** · **In progress** · **Built** (code done, tests pass) · **Accepted** (owner approved at gate) · **Retired**

| Requirement group | SDD section | Roadmap phase | UAT | Status |
|---|---|---|---|---|
| FR-AUTH-01…09 | 6 | 3 (deactivation: 4) | 01, 02, 14, 33 | Accepted (Phase 3) — UAT-01, 02, 33 passed; FR-AUTH-06 deactivation and D-32 SMS code for staff accepted in Phase 4 (UAT-14, UAT-02 re-test passed) |
| FR-USER-01…10 | 7, 9 | 4 (branches, districts: 5) | 14, 16 | Accepted (Phase 4); FR-USER-04, -09 maintenance and -10 accepted in Phase 5 |
| FR-CONF-01, 03, 05 | 9 | 5 (snapshot on sale: 7) | 18 | Accepted (Phase 5) — products, plans and plan prices (D-34), `plan_price`; FR-CONF-03 snapshot stored by sales in Phase 7 |
| FR-CONF-02, 04, 06, 07 | 14 | 14 (band settings: 5) | 26, 38 | Built (Phase 14, T-31) — targets per person or team, KPI eligible units / revenue / Retention units, whole months (≤ 12), no overlaps, 0 = no target set, Super Admin only; progress from eligible sales; bands 14/15/19/20 from Settings; agent, Team Leader and dashboard views; personal monthly targets feed the dashboard (D-42). Accepted 5 Dec 2026 |
| FR-SALE-01…06, 08…22 | 10, 22.4 | 7 (FR-SALE-21 lock: 16) | 03–05, 08, 09, 19–22, 30, 32, 37, 42–46 | Accepted (Phase 7) — FR-SALE-21 lock in Phase 16; FR-SALE-03 tightened in Phase 10 (nobody sells outside own city, D-42) |
| FR-SALE-07 | 10.3 | 8 | 05, 06, 36 | Accepted (Phase 8) — approval with one device by product (D-39); Team Leaders approve own sales (D-40) |
| FR-REF-01…08 | 10.5 | 12 (adjustment use: 16) | 07, 17, 23 | Built (Phase 12, T-28) — request from the sale (agent own, Team Leader team), five reasons with Other note, amount ≤ collected, Super Admin decision only, approval reverses the sale and removes it from eligible sales, finalized-month approvals write a pending payroll adjustment (consumed in Phase 16, UAT-23), devices returned by the Stock Officer linked to the refund; HIGH_REFUND_RATE rule (off) |
| FR-AUD-01…03 | 11 | 7 (event log), 9 | 03, 04 | Built (Phase 9) — events grouped into cases, rule explained, Super Admin alerted in-app + email (email sending waits for the account, R-5) — Accepted (Phase 9) |
| FR-AUD-04…08 | 11 | 9 (hold effect: 16) | 31 | Built (Phase 9, D-41) — case states, Super Admin / assigned Auditor only, notes, no edit/delete; hold and ineligible flags exposed (`app.agent_audit_hold`, `app.sale_audit_state`); payroll use in Phase 16 — Accepted (Phase 9); Confirmed issue excluded from eligible sales and on-hold flagged on the dashboard (Phase 10) |
| FR-FUP-01…07 | 13 | 13 | 13, 24 | Built (Phase 13, T-30) — one item per customer per due month (unique, safe to re-run), created when the screens open; due list with name, Index, phone, branch, city, type only; Active / Expire / Not Reached with who/when and note; changes logged; Not Reviewed derived and on the overdue list; counts on Operations; FOLLOWUP_SKEW (off); All months and Sold in (D-44). Accepted 4 Dec 2026. Follow-up report Every Customer — months with us, times and months expired (D-61, T-70, 16 Dec 2026) |
| FR-LEAVE-01…08 | 16 | 17 | 25 | Accepted (Phase 17, D-48, D-49, T-34) — own requests (Annual / Sick / Maternity), working days without weekend days and public holidays, annual entitlement with override reason, sick leave ≤ 15 days a year with a medical certificate above 3 days attached by Super Admin (D-48, D-49), Sick / Maternity on-off switches, Super Admin approve / reject / cancel, signed form in a private bucket with 5-minute links, Leave report; leave never changes payroll |
| FR-PAY-01…15 | 15 | 16 | 10, 11, 23, 31, 40, 41 | Accepted (Phase 16, D-46, D-47, T-33) — four pay rules per payroll profile (replacing FR-PAY-06/07/11 per D-46), part-month salary ÷ 26, cutoff 0; runs draft → under review → finalized with snapshot; holds, mismatches, missing profiles / ZAAD block finalization; adjustments for refunds and Confirmed issues after finalization; finalized-month lock; monthly rankings; November-layout sheet, Excel, PDF and payslips (logged). November 2026 sheet reproduced exactly in tests. Owner test and parallel run pending |
| FR-SW-01…06 | 10.4 | 8 | 12, 34 | Accepted (Phase 8, D-38, D-39, D-40) |
| FR-FREE-01…04 | 10.2 | 7 | 19 | Accepted (Phase 7, D-36) |
| FR-STK-01, 02, 04…10 | 12 | 6 | 08, 09, 22 | Accepted (Phase 6) — quantities, stock issued to Outdoor Supervisors with acceptance (D-35) |
| FR-STK-03 | 12 | 8 | 08, 22, 35 | Accepted (Phase 8) — equipment deducted from the team stock at approval |
| FR-PERF-01…04 | 14.4 | 19 | 27, 39 | PASSED — accepted 10 Dec 2026 (4bba486, D-56, D-57, T-53); UAT-39 streak fixture and tie/scope tests in tests/db/performance.test.ts; owner UAT in Phase 20 |
| FR-REP-01…05 | 14 | 10 (dashboard), 15 | 18, 28 | Built (Phase 15, T-32) — Reports: sales performance, customer classification, agent performance, free-month sales, refunds, follow-up outcome, stock reconciliation, audit and duplicates, export log; filters city, branch, product, plan (price), agent, status, rule; week / month / quarter / six months / year / custom (EAT, week start from Settings); totals equal the dashboard (tested); drill-down rows; CSV, XLSX and PDF (D-45, ≤ 2,000 rows) with generated-at and filters, logged in `export_log`; phone / Index masked by role. Payroll and leave reports with Phases 16–17. Accepted 7 Dec 2026 |
| FR-KOB-01…05 | 17.2 | 18 | 15 | Accepted (Phases 18a, 18b and 18c accepted 8 Dec 2026, D-51…D-54, T-35…T-37) — five surveys with their own sync (every 5 minutes + Sync now), no duplicates, edits and deletions followed, versioned form designs, errors and retries, Integration page and field lists; Super Admin only. Live sync working on staging and training. 18b: a dashboard per survey from its own questions, submissions list with search / filters / detail / test marks / export, management overview, leads (offer Yes + Thinking; SME prospects and unhappy), map with Google Maps links, data-quality warnings, KPI cards (ISP market share, SOGASHO status and service). 18c: CRM verification columns on the submissions page (Super Admin and Follow-up Team, D-54, T-37) |
| FR-NOT-01, 03, 05 | 18 | 9 (alerts), 8 (approvals) | 03 | In progress — in-app notifications built (Phase 8); duplicate/case alerts and email in Phase 9 |
| FR-NOT-02, 04 | 17.1 | 3 | 01, 33 | Accepted (Phase 3) — real Telesom SMS confirmed |
| FR-MIG-01…05 | — | Retired (D-21) | — | Retired |

## Non-functional and foundation items

| Item | Source | Phase | Evidence | Status |
|---|---|---|---|---|
| Brand: colours only from brand kit, Signika only, lowercase titles, logo rules | BRD §11 Branding, SDD §22 | 1 | `tests/unit/brand.test.ts`; `/design-system` page | Accepted |
| Accessibility: WCAG 2.1 AA contrast for text and UI components | BRD §11 Usability, SDD §22.2 | 1 (then every phase) | `tests/unit/brand.test.ts` contrast checks | Accepted |
| Localization: EAT time zone, USD, DD/MM/YYYY, translation-ready text | D-24 | 1 | `tests/unit/format.test.ts`; `messages/en.json` | Accepted |
| Installable PWA (manifest, icons, shell-only service worker) | D-25 | 1 | `/manifest.webmanifest`; `public/sw.js` | Accepted |
| CI: lint, type-check, tests, build on every push | Roadmap Phase 1 | 1 | `.github/workflows/ci.yml` | Accepted |
| Staging deployment | Roadmap Phase 1 | 1 → deferred | — | Deferred (T-02) |
| Database foundation: migrations, RLS on every table, deny-by-default helpers | SDD §7.3, §8.1 | 2 | `tests/db/foundation.test.ts`, `supabase/tests/database` | Accepted |
| Insert-only activity log (FR-USER-06, FR-AUTH-07 storage) and audit events (FR-AUD-02 durable event) | SDD §8.1, §11.1, §20 | 2 | `tests/db/foundation.test.ts` | Accepted |
| Automatic before/after change history on every table (FR-SALE-09 change history, BRD §7 tamper-evident trail) | T-13 | 2 | `tests/db/change-log.test.ts` | Accepted |
| Business month in EAT for sale month (D-30) | SDD §8.1 | 2 | `app.business_month` tests | Accepted |
