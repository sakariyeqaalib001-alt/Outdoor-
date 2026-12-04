# Customer follow-up (Phase 13)

BRD §6.7 (FR-FUP-01…07), FR-REP-02, D-17; SDD §13; technical choices T-30.

## Who does what

| Step | Who | Where |
|---|---|---|
| Call customers due this month and record the outcome | **Follow-up Team** (and Super Admin) | **Follow-up** → Due list → **Record** |
| Work the customers nobody recorded in time | Follow-up Team | Follow-up → **Overdue (Not Reviewed)** |
| See the counts | Everyone with the dashboard (own / team / all, like the other figures) | Dashboard → **Operations** → customer follow-up |
| Switch on the skew alert | Super Admin | Audit → Rules → **Follow-up outcomes skewed** |

## Rules

- A customer whose sale was **approved** with a sale month of **M** is due for follow-up during **M+1** (New and Retention).
- **One item per customer per month**, guaranteed by the database. Creating the list again never makes a second item.
- The list is created automatically whenever the Follow-up page or the Operations dashboard opens, so a sale approved late (e.g. on the 2nd) still joins its list. There is no separate job to run.
- Outcomes: **Active** (still using the service), **Expire** (did not renew), **Not Reached** (could not be contacted). A note is optional (up to 500 characters).
- Each outcome stores **who** recorded it and **when**. An outcome may be changed later; the earlier one stays in the change history and the activity log.
- An item with no outcome when its month ends is **Not Reviewed**. It is listed on the overdue list and counted as Not Reviewed. It can still be recorded late; the activity log marks that as late.
- The Follow-up Team sees **only** the customer's name, Index Number, phone, branch, city, sale type and the month they were sold in (D-44), plus the outcome fields. They cannot read sales, customers or the follow-up table itself.
- A refunded or rejected sale does not create a follow-up item. If a sale is refunded after its item was created, the item stays (follow-up status is separate from sale status).

## Audit rule FOLLOWUP_SKEW

Off by default. When on, an agent whose customers' outcomes in one month are mostly the same (at least the set number recorded and one outcome reaching the set share) gets one audit event and case for that month. Defaults: 80 %, 10 outcomes. The case links the agent, so their sales are on hold while it is open — the same as the other agent rules.

## Optional: a nightly run in Supabase

Not needed (the screens create the items). If you want the list created even when nobody opens the screens, enable the **pg_cron** extension in the Supabase dashboard (Database → Extensions) and paste once in the SQL Editor:

```sql
select cron.schedule('follow-up-due-list', '5 21 * * *', 'select app.generate_due_follow_ups()');
```

(21:05 UTC = 00:05 East Africa Time, every night.)

## Checking in the SQL Editor (read only)

```sql
-- Items per month and outcome
select due_month, coalesce(outcome, case when due_month < date_trunc('month', now() at time zone 'Africa/Mogadishu') then 'not reviewed' else 'still to do' end) as state,
       count(*)
from public.follow_ups group by 1, 2 order by 1, 2;
```
