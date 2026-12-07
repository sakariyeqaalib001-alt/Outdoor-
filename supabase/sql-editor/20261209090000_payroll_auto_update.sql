-- =====================================================================================
-- Sogasho Outdoor — database change 20261209090000_payroll_auto_update
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261209090000_payroll_auto_update.sql — do not edit; run "npm run db:sql-editor".
-- =====================================================================================
begin;

create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (
  version text not null primary key,
  statements text[],
  name text
);
-- Bookkeeping table only; not exposed by the API. RLS on, no policies: API roles see nothing,
-- the Supabase CLI (table owner) is unaffected. Also avoids the SQL Editor RLS warning.
alter table supabase_migrations.schema_migrations enable row level security;

do $sogasho_guard$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261209090000') then
    raise exception 'Already applied: 20261209090000_payroll_auto_update. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261208090000') then
    raise exception 'Apply 20261208090000_payroll first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Phase 16 follow-up (D-47): open payroll months update themselves.
--
-- When a sale stops counting (refund reversal, rejection, Confirmed issue), starts counting (approval), goes on or off
-- hold (audit case), or a correction from a finalized month is queued, every payroll run that is not finalized is
-- rebuilt at once — nobody has to press Calculate. A run that was under review and changes goes back to draft, so what
-- is finalized is always what was reviewed. Finalized months never change (their corrections go to the next open run).
-- The rebuild is skipped when the result would be identical, so the change history only records real changes.

-- Everything a run shows: every line and adjustment (without ids and timestamps), flags such as on hold included.
create or replace function app.payroll_state(p_run uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select md5(coalesce((select string_agg((to_jsonb(l) - 'id' - 'created_at')::text, '|' order by l.user_id)
                       from public.payroll_lines l where l.run_id = p_run), '')
             || coalesce((select string_agg((to_jsonb(x) - 'id' - 'created_at')::text, '|' order by x.pending_id)
                          from public.payroll_adjustments x where x.run_id = p_run), ''))
$$;

-- Rebuild every open run whose result changed. Never blocks the sale / audit action that triggered it: if a rebuild
-- fails, the run is left as it was and payroll_finalize still refuses it until it is recalculated (PAYROLL_CHANGED).
create or replace function app.payroll_refresh_open()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_new text;
begin
  for r in select id, month, status from public.payroll_runs where status <> 'finalized' order by month loop
    perform pg_advisory_xact_lock(hashtext('payroll:' || r.month::text));
    v_new := null;
    -- Dry run: build, keep the fingerprint, roll the build back.
    begin
      perform app.payroll_build(r.id);
      v_new := app.payroll_state(r.id);
      raise exception 'PAYROLL_PROBE';
    exception when others then
      null;
    end;
    continue when v_new is null or v_new = app.payroll_state(r.id);
    begin
      perform app.payroll_build(r.id);
      update public.payroll_runs
         set status = 'draft', calculated_at = now(), reviewed_at = null, reviewed_by = null
       where id = r.id;
      if app.is_active_user() then
        perform app.log_activity('payroll.auto_update', 'payroll_runs', r.id,
          jsonb_build_object('month', r.month, 'was', r.status));
      end if;
    exception when others then
      null;
    end;
  end loop;
end;
$$;

create or replace function app.payroll_refresh_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.payroll_refresh_open();
  return null;
end;
$$;

revoke all on function app.payroll_state(uuid), app.payroll_refresh_open(), app.payroll_refresh_trigger() from public;

-- Sales: approval, rejection, reversal (refund) or a change of approval time.
create trigger sales_payroll_refresh_upd after update on public.sales for each row
  when (old.status is distinct from new.status or old.approved_at is distinct from new.approved_at)
  execute function app.payroll_refresh_trigger();
create trigger sales_payroll_refresh_ins after insert on public.sales for each row
  when (new.status = 'approved')
  execute function app.payroll_refresh_trigger();

-- Audit cases: a case opening, closing or confirming an issue puts sales on hold, releases them or removes them.
create trigger audit_cases_payroll_refresh after insert or update of status, outcome on public.audit_cases
  for each statement execute function app.payroll_refresh_trigger();
create trigger audit_case_links_payroll_refresh after insert or delete on public.audit_case_links
  for each statement execute function app.payroll_refresh_trigger();

-- Corrections from finalized months (refunds and Confirmed issues on paid sales) go into the next open run.
create trigger payroll_pending_payroll_refresh after insert on public.payroll_pending_adjustments
  for each statement execute function app.payroll_refresh_trigger();
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261209090000', 'payroll_auto_update');

commit;

select 'Applied 20261209090000_payroll_auto_update successfully' as result;
