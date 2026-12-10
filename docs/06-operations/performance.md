# Agent performance and recognition (Phase 19)

BRD §6.13 (FR-PERF-01…04); SDD §14.4; D-19; owner decisions D-56, D-57; technical choices T-53.

## Who sees what (D-56 — today's permissions, unchanged)

| Who | Sees on **Agent performance** |
|---|---|
| Sales Agents | Their own place, units, band and titles; the Best Agent tile only when it is them |
| Team Leaders | Their team's Sales Agents |
| Auditor, Super Admin | Everyone, with a City filter |

The database enforces this: the leaderboard functions and the frozen `monthly_rankings` table return only rows in the caller's *View agent performance and recognition* scope.

## How the ranking works

- **Who is ranked (D-57):** Sales Agents only — people with the Sales Agent role who are not Team Leaders. A Team Leader's own sales still count for payroll, team figures and the top product / branch.
- **Order:** eligible units (the same eligible-sale rule as payroll, D-06), then higher eligible revenue, then the earlier approval time of the agent's last counted unit. One agent per place.
- **Left out:** an agent with a **Confirmed Issue** audit case that month — a case linked to one of their sales of that month, or linked to them and opened that month (T-53).
- **Titles (D-19):** Best Agent = #1 of the month; Hall of Fame = #1 three months in a row; Champion = #1 four or more months in a row (replaces Hall of Fame). A month not at #1 resets the streak. Streaks count from the first frozen month.

## When a month becomes final

- While a month's payroll is not finalized, its leaderboard is **provisional** (live, "Best Agent · provisional").
- **Payroll → Finalize** freezes the month's ranking, streaks and titles in the same step (`app.freeze_rankings`). Frozen rows can never change; later refunds or cases are handled in the next payroll as before.
- Months finalized before Phase 19 keep the ranking stored then (which also listed Team Leaders and used only units and revenue for ties); their titles are read from their stored streak.

## The page

- **Month and Year** (with All months) and **City** filters. All months shows each finalized month's Best Agent for the year, and the year's top product and branch.
- Tiles: Best Agent (or **Your Place** for agents), Agents Ranked, Top Product, Top Branch.
- **Leaderboard** with place, agent, eligible units, revenue, band and title; **Recognition History** with the Best Agent of each of the last 12 finalized months.

## Checking in the SQL Editor (read only)

```sql
select month, rank, eligible_units, streak_months, title from public.monthly_rankings order by month desc, rank limit 20;
```
