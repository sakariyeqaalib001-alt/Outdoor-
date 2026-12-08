# Sogasho Outdoor Field Sales & Audit System

Outdoor field sales, performance analytics and audit control for Sogasho ISP (Hargeisa, Burco, Berbera, Borama).

- Requirements: [`docs/01-business`](docs/01-business) · Design: [`docs/02-design`](docs/02-design) · Roadmap and logs: [`docs/03-implementation`](docs/03-implementation)
- Brand kit: [`brand/`](brand)

## Run it locally

Requirements: Node.js 20.9 or newer (24 recommended) and npm.

```bash
npm install
cp .env.example .env.local   # then fill in values yourself — never commit them
npm run dev
```

Open http://localhost:3000. The brand check page is at http://localhost:3000/design-system.

## Checks

```bash
npm run check   # lint + type-check + unit tests + production build
```

The same checks run on GitHub Actions for every push and pull request.

## Status

Phases 1–2 accepted 19 Oct 2026; Phase 3 (sign-in with Telesom OTP) accepted 20 Oct 2026. Phase 4 (users, roles, permissions, teams; SMS code for every user, D-32) accepted 21 Oct 2026: [`docs/06-operations/users.md`](docs/06-operations/users.md). Phase 5 (settings, products, plans and prices) accepted 22 Oct 2026: [`docs/06-operations/settings.md`](docs/06-operations/settings.md). Phase 6 (stock by quantity, issued to Outdoor Supervisors, D-35) accepted 22 Oct 2026: [`docs/06-operations/stock.md`](docs/06-operations/stock.md). Training site (T-24): [`docs/06-operations/training-site.md`](docs/06-operations/training-site.md). Phase 7 (sales registration; every sale waits for approval, D-36/D-37) accepted 25 Oct 2026: [`docs/06-operations/sales.md`](docs/06-operations/sales.md). Phase 8 (approvals with equipment, product switch, notifications, D-38…D-40) accepted 25 Oct 2026: [`docs/06-operations/approvals.md`](docs/06-operations/approvals.md). Phase 9 (duplicate detection, audit cases and alerts, D-41) accepted 28 Oct 2026: [`docs/06-operations/audit.md`](docs/06-operations/audit.md). Phase 10 (eligible-sale rule and dashboard, D-42) accepted 4 Nov 2026: [`docs/06-operations/dashboard.md`](docs/06-operations/dashboard.md). Phase 12 (refunds, T-28) accepted 14 Nov 2026: [`docs/06-operations/refunds.md`](docs/06-operations/refunds.md). Phase 13 (customer follow-up, T-30, D-44) accepted 4 Dec 2026: [`docs/06-operations/follow-up.md`](docs/06-operations/follow-up.md). Phase 14 (targets and performance bands, T-31) accepted 5 Dec 2026: [`docs/06-operations/targets.md`](docs/06-operations/targets.md). Phase 15 (reports and exports, T-32, D-45) accepted 7 Dec 2026: [`docs/06-operations/reports.md`](docs/06-operations/reports.md). Phase 16 (payroll, D-46, D-47, T-33) accepted 7 Dec 2026: [`docs/06-operations/payroll.md`](docs/06-operations/payroll.md). Phase 17 (leave, D-48, D-49, T-34) accepted 7 Dec 2026: [`docs/06-operations/leave.md`](docs/06-operations/leave.md). Phase 18a (KoboToolbox connection and sync, D-51, T-35) accepted 8 Dec 2026; Phase 18b (survey dashboards, overview, leads, KPI cards, D-52, D-53, T-36) accepted 8 Dec 2026; Phase 18c (CRM verification columns, D-54, T-37) built 8 Dec 2026, owner test pending: [`docs/06-operations/surveys.md`](docs/06-operations/surveys.md). Phase 11 (pilot readiness, D-43) built 4 Nov 2026 — production waits for hosting and database choices: [`docs/06-operations/pilot-readiness.md`](docs/06-operations/pilot-readiness.md), [`incident-runbook.md`](docs/06-operations/incident-runbook.md), guides in [`docs/07-training/`](docs/07-training/). Sign-in setup: [`docs/06-operations/auth.md`](docs/06-operations/auth.md). Database workflow: [`docs/06-operations/database.md`](docs/06-operations/database.md). See [`docs/03-implementation/PHASE_LOG.md`](docs/03-implementation/PHASE_LOG.md).
