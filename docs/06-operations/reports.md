# Reports and exports (Phase 15)

BRD §6.14 (FR-REP-01…05), §9.2, D-24, D-26; SDD §14.3; technical choices T-32.

## The reports

| Report | What it shows | Who sees it (default matrix) |
|---|---|---|
| Sales performance | Units and revenue grouped by city, branch, product, plan (price), agent or month, with the sales behind them | Team Leaders (team), Finance, Auditor, Super Admin |
| Customer classification | New and Retention sales with follow-up Active / Expire / Not Reached / Not Reviewed | same |
| Agent performance | Units vs target, band (single month), product mix, New / Retention, revenue, rank | same |
| Free-month sales | Free-month sales by agent or branch, with the sales | same |
| Refunds | Requests in the period: amounts, reason, branch, product, who asked and decided | same |
| Follow-up outcome | Due, recorded, each outcome, Not Reviewed, still to do — per month and sale type | same |
| Stock reconciliation | Start, received, moved, given, returned, adjusted, end, in transit — by location and item | Stock Officer, Team Leaders (own team), Finance, Auditor, Super Admin |
| Audit and duplicates | Rule hits with what was tried, the case, investigator and outcome | Auditor, Super Admin |
| KoboToolbox surveys (T-50) | Per survey (all five or one): submissions, have internet, SOGASHO share, leads and the Follow-up Team's CRM checks (Verified – Active / Expired, Not Found, Pending, with Index Number, with branch); below, every submission with name, phone, area, provider, service, enumerator and the four verification columns. Test entries and entries deleted in Kobo are left out | People who may open Reports **and** see the survey pages (Super Admin at release); downloads also need *Export survey data* |
| Vouchers (V5, T-58) | Totals by campaign, agent, city (the customer's), branch (where redeemed) or print batch: cards, printed, in stock, with agents, handed out, redeemed, Redemption % (redeemed ÷ handed out), active, expired, revoked and the sales registered from redeemed vouchers; below, one row per card (code, card #, campaign, offer, status, agent, team, customer, phone, city, given to agent, handed out on, print batch, printed, redeemed on / at / by, sale, revoked). Campaigns running in the period, or every card of a chosen campaign. Each campaign page has the same per-card download | Team Leaders (their team's cards), Super Admin |
| Export log | Every download: who, report, format, filters, rows, when (also the branch redemptions download, "Voucher redemptions") | Auditor, Super Admin |

Payroll (Phase 16) and leave (Phase 17) reports come with their phases. Recognition titles (Phase 19) join Agent performance then.

## Rules

- Every sales figure is an **eligible** sale (approved, not refunded, not a Confirmed issue) — the same function the dashboard uses, so the same filters give the same totals.
- Periods: **This week** (start day from Settings), **Month**, **Quarter**, **Six months**, **Year** (around the chosen month) and **Custom dates** (at most a year). Month-based periods count sales by the month they count in (payroll cutoff applied); week and custom dates by the day the sale was submitted. All times are East Africa Time.
- Phone and Index are shown only to people who may read that customer (Team Leaders for their team, Auditor, Super Admin); everyone else sees them masked (•••• and the last 3 digits). Audit attempts are masked the same way.
- **Downloads** (Excel, CSV and PDF, D-45): only for people with *Export reports* (Team Leaders, Stock Officer, Finance, Auditor, Super Admin) and only for reports they can open. Each file starts with the report name, the time it was made and the filters, and each download is written to the export log, which nobody can change.
- The screen shows the first 200 rows; Excel and CSV include all rows (up to 100,000); a **PDF** holds the totals and at most **2,000 rows**, with a note when rows were left out.
- The Follow-up Team and Sales Agents have no reports (the BRD matrix gives them none); they keep their own screens.

## Checking in the SQL Editor (read only)

```sql
select x.created_at, u.full_name, x.report, x.format, x.row_count, x.filters
from public.export_log x join public.user_profiles u on u.id = x.user_id
order by x.created_at desc limit 50;
```
