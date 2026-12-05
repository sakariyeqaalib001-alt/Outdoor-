# Targets, KPIs and performance bands (Phase 14)

BRD §6.3 (FR-CONF-02, 04, 06, 07), BR-14, BR-19; SDD §14.5; D-42; technical choices T-31.

## Who does what

| Step | Who | Where |
|---|---|---|
| Set, change or delete targets | **Super Admin only** | **Targets & KPIs** → Add target / edit / delete |
| Change the band values (target 20, baseline 15) | Super Admin | Settings → General |
| See own month, band and targets | Sales Agents, Team Leaders | Targets & KPIs |
| See the team's bands and targets | Team Leaders (own team), Auditor and Super Admin (everyone) | Targets & KPIs; Dashboard → Branch Performance |

## Rules

- A target is for **one person** (Sales Agent or Team Leader) or **one team**, for one KPI: **eligible units**, **eligible revenue** or **Retention units**, over whole months (one month up to 12).
- One target per person or team, KPI and month — the system refuses overlapping periods.
- **0 means "no target set".**
- Progress counts **eligible sales only** (approved, not refunded, not a Confirmed issue), by the month the sale counts in (payroll cutoff applied). Waiting and rejected sales never count. A team target counts the sales made by the team's members (the team on the sale).
- Each change is logged with the earlier value; deleted targets stay in the change history.
- No city targets (D-42): a city's monthly target on the dashboard is its people's monthly units targets added up — a person's own **one-month units target** where set, otherwise the target units in Settings.

## Performance bands

Each person's month: **Target met** at the Settings target (20) or more eligible units, **Baseline** from the baseline (15), **Underperforming** below it. Bands use the current Settings values for every month until payroll exists; from Phase 16 a finalized month keeps the band it had when it was finalized.

## Checking in the SQL Editor (read only)

```sql
select t.scope, coalesce(u.full_name, tm.name) as owner, t.kpi, t.period_start, t.period_end, t.target_value,
       app.target_achieved(t.agent_id, t.team_id, t.kpi, t.period_start, t.period_end) as achieved
from public.targets t
left join public.user_profiles u on u.id = t.agent_id
left join public.teams tm on tm.id = t.team_id
order by t.period_start desc;
```
