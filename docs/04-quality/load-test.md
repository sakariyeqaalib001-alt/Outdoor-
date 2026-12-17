# Load test — Phase 20, step P20-5

**Date:** 17 Dec 2026 · **Decision:** T-74 · **Target (SDD §24):** main pages p95 under 3 s at 3× the expected size (D-28: 46 agents → test with 140 agents, ≈ 150 sales a day, month-end burst).
**Where:** a throw-away Supabase database on the GitHub runner (`.github/workflows/load-test.yml`) — never Outdoor or Outdoor Training — plus page timings on the live training site. P20-4 (full UAT) was skipped by the owner ("focus on this alone").

## 1. What was tested

**Data (fake, `supabase/load/seed.sql`):** 140 agents in 15 teams, 15 Team Leaders, 2 years of history — 64,780 sales (55,000 customers, 20 % came back with a Retention sale), 62,533 follow-up items with outcomes, stock in every team.

**Actions (`supabase/load/bench/`, pgbench, as the real signed-in roles through the same database functions and row rules the app uses):** agent submits a New sale · Team Leader approves with a WiFi Router · Sales Overview figures · 12-month trend · team's sales list · Approvals list · Sales report for the year · follow-up due list · Every Customer for the year · payroll calculation for a month.

**Three measurements (`supabase/load/run.sh`):**
1. **Alone** — each action 8 times by one person: the true speed.
2. **Busy month-end** — 50 people at a steady pace of ≈ 1 sale a second (≈ 8× the expected month-end peak), Team Leaders approving, managers on dashboards and reports, for 3 minutes.
3. **Stress** — 50 people with no pause at all for 2 minutes (for information: the limit of a 4-core machine).

## 2. Results

p95 = 95 out of 100 times at or under this time.

| Action | Before (stress) | **Alone** p95 | **Busy month-end** p95 | Stress p95 (after) | Target |
|---|---|---|---|---|---|
| Agent submits a sale | 15.6 s | 0.40 s | **0.51 s** | 8.5 s | ✅ |
| Team Leader approves with a router | 0.8 s | 0.02 s | **0.02 s** | 0.3 s | ✅ |
| Sales Overview figures | 42 s | 0.24 s | **0.32 s** | 4.9 s | ✅ |
| 12-month trend | 20 s | 0.10 s | **0.15 s** | 2.0 s | ✅ |
| Team's sales list | 38 s | 0.01 s | **0.01 s** | 0.07 s | ✅ |
| Approvals list | 4.3 s | 0.01 s | **0.01 s** | 0.06 s | ✅ |
| Sales report (year) | 10 min | 0.53 s | **0.66 s** | 11.8 s | ✅ |
| Follow-up due list | 116 s | 0.17 s | **0.28 s** | 3.6 s | ✅ |
| Every Customer (year) | 7 min | 0.36 s | **0.38 s** | 8.3 s | ✅ |
| Payroll calculation (140 agents) | 0.25 s | 0.13 s | — | — | ✅ |

**Work done in the stress run:** 0.5 → **11.5 actions a second** (614 sales and 237 approvals in 2 minutes).
**Rules under pressure (every run):** duplicate phone / Index **0** · negative stock **0** · failed sessions **0**.

**Live pages (training site on Vercel, signed in, whole page including the internet, 3 tries each):** Sales Overview 1.4–1.8 s · Sales 1.1–1.2 s · Approvals 1.0–1.6 s · Follow-up 0.9–1.0 s · Sales report (year) 0.9–1.3 s · Every Customer 0.7–1.0 s · Leads 0.7–0.8 s · Stock 0.7 s.

## 3. What was slow and how it was fixed (speed only — same rules, results and permissions)

| # | Problem | Fix | Migration |
|---|---|---|---|
| S-1 | "May this person see this record?" was worked out again for **every row** (row rules on sales, follow-ups, customers and phone/Index; Sales report and Every Customer masking; follow-up lists) — tens of thousands of times per screen | The caller's scope is worked out **once** per screen (`app.scope_users`, as the dashboards already did) and rows are compared with that list; new `app.readable_customers` for the customer rule | `20270107090000_load_speed` |
| S-2 | The city / branch / agent / product filter helper ran **8 times per sale row**, each inside its own exception block (a sub-transaction) | The helper checks the value without an exception block (bad values still refused with `FILTER_INVALID`); the busiest functions read each filter once | `20270108090000_load_speed_2` |
| S-3 | The Sales report and Every Customer read each phone / Index one row at a time | Joined in one go (same values, same masking) | `20270108090000_load_speed_2` |
| S-4 | A reused "general" query plan made one Every Customer run take minutes | The big screens always make a fresh plan (`plan_cache_mode = force_custom_plan`) | `20270108090000_load_speed_2` |

All 905 automated tests (including every permission, masking and security test) pass with both changes.

## 4. Kept in place

The load test now runs automatically on GitHub whenever a database change (migration) is pushed, so a slow change is caught before release. Run by hand: GitHub → Actions → **Load test** → Run workflow.

## 5. Recommendation (owner, before go-live)

Vercel runs the site's code in **Washington (iad1)**. Choosing the Vercel function region closest to the Supabase project (Vercel → outdoor → Settings → Functions → Function Region; the Supabase region is on Supabase → Project Settings → General) would save a round trip on every database call. Optional: every page is already under 3 s.
