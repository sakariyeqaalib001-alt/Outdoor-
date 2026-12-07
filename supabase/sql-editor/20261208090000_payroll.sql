-- =====================================================================================
-- Sogasho Outdoor — database change 20261208090000_payroll
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261208090000_payroll.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261208090000') then
    raise exception 'Already applied: 20261208090000_payroll. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261207090000') then
    raise exception 'Apply 20261207090000_reports_pdf first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Phase 16 — Payroll and incentives (BRD §6.9 FR-PAY-01…15, §8.1; SDD §15; Roadmap Phase 16; D-46, T-33).
--
-- D-46 (owner, from the November 2026 payroll sheet) replaces D-05, D-07 and D-08: four pay rules chosen from each
-- person's payroll profile —
--   permanent : salary not on this payroll (paid by the company), incentive MAX(0, units − 15) × $5
--   hargeisa  : $100, incentive units × $5 once units ≥ 15 (else 0)
--   regional  : $100, incentive units × $5 from the first sale
--   fttb      : $200, incentive units × $5 once units ≥ 8 (else 0)
-- Part month: full month = full salary; otherwise salary ÷ 26 × days worked (from the start date / to the end date,
-- Fridays and public holidays excluded), never more than the full salary. Counting month: approved by the last day of
-- the month (payroll_cutoff_day = 0). Bands per rule (Hargeisa 20/15, regional 12/10, FTTB 12/8).
--
-- pay_rules        : the four rules, versioned by effective month (Settings, Super Admin).
-- payroll_groups   : the sheet's Region column and its order.
-- payroll_profiles : per person and effective month: rule, group, optional salary override, ZAAD number, sort_position.
-- payroll_runs / payroll_lines / payroll_adjustments : one run per month (draft → under_review → finalized). Lines are a
--                    snapshot (rule values, units, revenue, salary, days, incentive, adjustments, gross, ZAAD, sale ids).
--                    Finalized runs and their lines never change.
-- monthly_rankings : written once when a month is finalized (rank, units, revenue, band, best agent, streak; titles in
--                    Phase 19).
-- Finalized-month lock (D-30): a sale paid in a finalized run cannot change (refund reversal still allowed); its items
-- cannot change. Corrections go through adjustments in the next run (refunds, Confirmed-issue cases).

-- ---------------------------------------------------------------------------
-- Settings (D-46): sales count only when approved by the last day of the month
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_setting(p_key text, p_value jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_days constant text[] := array['saturday', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday'];
  v_old jsonb;
  v_ok boolean;
begin
  if not app.has_permission('settings.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select value into v_old from public.app_settings where key = p_key;
  if not found then raise exception 'UNKNOWN_SETTING'; end if;

  v_ok := case p_key
    when 'payroll_cutoff_day' then app.is_whole_number(p_value, 0, 28)
    when 'incentive_threshold' then app.is_whole_number(p_value, 0, 1000)
    when 'incentive_rate' then app.is_amount(p_value, 0, 1000)
    when 'temp_base_salary' then app.is_amount(p_value, 0, 100000)
    when 'performance_target_units' then app.is_whole_number(p_value, 1, 1000)
    when 'performance_baseline_units' then app.is_whole_number(p_value, 0, 1000)
    when 'free_month_amount' then app.is_amount(p_value, 0, 10000)
    when 'allowed_phone_prefixes' then jsonb_typeof(p_value) = 'array'
      and jsonb_array_length(p_value) <= 20
      and not exists (select 1 from jsonb_array_elements(p_value) e where jsonb_typeof(e) <> 'string' or not (e #>> '{}') ~ '^[1-9][0-9]$')
      and (select count(distinct e) from jsonb_array_elements(p_value) e) = jsonb_array_length(p_value)
    when 'week_start_day' then jsonb_typeof(p_value) = 'string' and (p_value #>> '{}') = any (v_days)
    when 'weekend_days' then jsonb_typeof(p_value) = 'array'
      and jsonb_array_length(p_value) <= 3
      and not exists (select 1 from jsonb_array_elements(p_value) e where jsonb_typeof(e) <> 'string' or not ((e #>> '{}') = any (v_days)))
      and (select count(distinct e) from jsonb_array_elements(p_value) e) = jsonb_array_length(p_value)
    when 'otp_enabled' then jsonb_typeof(p_value) = 'boolean'
    else false
  end;
  if not coalesce(v_ok, false) then raise exception 'INVALID_SETTING'; end if;

  if p_key = 'performance_target_units'
     and (select (value::text)::int from public.app_settings where key = 'performance_baseline_units') >= (p_value::text)::int then
    raise exception 'BAND_ORDER';
  end if;
  if p_key = 'performance_baseline_units'
     and (p_value::text)::int >= (select (value::text)::int from public.app_settings where key = 'performance_target_units') then
    raise exception 'BAND_ORDER';
  end if;

  update public.app_settings set value = p_value where key = p_key;
  perform app.log_activity('settings.update', 'app_settings', null,
    jsonb_build_object('key', p_key, 'before', v_old, 'after', p_value));
end;
$$;

update public.app_settings set value = '0'::jsonb,
  description = 'Days into the next month a sale may still be approved and count in its own month (0 = only sales approved by the last day of the month, D-46)'
 where key = 'payroll_cutoff_day';

-- ---------------------------------------------------------------------------
-- Pay rules, groups and profiles
-- ---------------------------------------------------------------------------
create table public.pay_rules (
  id              uuid primary key default gen_random_uuid(),
  code            text not null check (code in ('permanent', 'hargeisa', 'regional', 'fttb')),
  effective_month date not null check (effective_month = date_trunc('month', effective_month)::date),
  pays_salary     boolean not null,
  base_salary     numeric(10, 2) not null check (base_salary >= 0 and base_salary <= 100000),
  incentive_mode  text not null check (incentive_mode in ('above', 'all_at_threshold', 'all')),
  threshold       int not null check (threshold between 0 and 1000),
  rate            numeric(10, 2) not null check (rate >= 0 and rate <= 1000),
  band_target     int not null check (band_target between 1 and 1000),
  band_baseline   int not null check (band_baseline >= 0),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  updated_by      uuid,
  constraint pay_rules_version unique (code, effective_month),
  constraint pay_rules_band_order check (band_baseline < band_target)
);
create trigger pay_rules_touch before update on public.pay_rules for each row execute function app.touch_updated();
comment on table public.pay_rules is 'The four pay rules of D-46, versioned by effective month. A month uses the latest version on or before it.';

insert into public.pay_rules (code, effective_month, pays_salary, base_salary, incentive_mode, threshold, rate, band_target, band_baseline) values
  ('permanent', '2026-01-01', false, 0,   'above',            15, 5, 20, 15),
  ('hargeisa',  '2026-01-01', true,  100, 'all_at_threshold', 15, 5, 20, 15),
  ('regional',  '2026-01-01', true,  100, 'all',              0,  5, 12, 10),
  ('fttb',      '2026-01-01', true,  200, 'all_at_threshold', 8,  5, 12, 8);

create table public.payroll_groups (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique check (length(btrim(name)) between 2 and 60),
  sort_order int not null default 0,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create trigger payroll_groups_touch before update on public.payroll_groups for each row execute function app.touch_updated();
insert into public.payroll_groups (name, sort_order) values
  ('OutdoorSalesHargeisa', 1), ('OutdoorSalesBorama', 2), ('OutdoorFTTBHargeisa', 3), ('OutdoorSalesBerbera', 4), ('OutdoorSalesBurco', 5);

create table public.payroll_profiles (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.user_profiles (id),
  effective_month date not null check (effective_month = date_trunc('month', effective_month)::date),
  pay_rule        text not null check (pay_rule in ('permanent', 'hargeisa', 'regional', 'fttb')),
  group_id        uuid not null references public.payroll_groups (id),
  base_salary     numeric(10, 2) check (base_salary is null or (base_salary >= 0 and base_salary <= 100000)), -- null = the rule's salary
  zaad_number     text check (zaad_number is null or zaad_number ~ '^063[0-9]{7}$'),
  sort_position        int check (sort_position is null or sort_position between 1 and 9999),
  note            text check (note is null or length(note) <= 300),
  created_at      timestamptz not null default now(),
  created_by      uuid,
  updated_at      timestamptz not null default now(),
  updated_by      uuid,
  constraint payroll_profiles_version unique (user_id, effective_month)
);
create trigger payroll_profiles_touch before update on public.payroll_profiles for each row execute function app.touch_updated();
comment on table public.payroll_profiles is 'Payroll profile per person, versioned by effective month (D-46). Written only by public.save_payroll_profile (Super Admin).';

-- The profile and rule a month uses: the latest version on or before it.
create or replace function app.profile_for(p_user uuid, p_month date)
returns public.payroll_profiles
language sql
stable
security definer
set search_path = ''
as $$
  select * from public.payroll_profiles
  where user_id = p_user and effective_month <= date_trunc('month', p_month)::date
  order by effective_month desc limit 1
$$;

create or replace function app.rule_for(p_code text, p_month date)
returns public.pay_rules
language sql
stable
security definer
set search_path = ''
as $$
  select * from public.pay_rules
  where code = p_code and effective_month <= date_trunc('month', p_month)::date
  order by effective_month desc limit 1
$$;

-- Incentive (D-46): above = only units above the threshold; all_at_threshold = every unit once the threshold is
-- reached; all = every unit.
create or replace function app.pay_incentive(p_mode text, p_threshold int, p_rate numeric, p_units int)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select round(case p_mode
    when 'above' then greatest(0, p_units - p_threshold) * p_rate
    when 'all_at_threshold' then case when p_units >= p_threshold then p_units * p_rate else 0 end
    when 'all' then greatest(0, p_units) * p_rate
    else 0 end, 2)
$$;

-- Working days between two dates (inclusive): Fridays and public holidays excluded (D-46).
create or replace function app.working_days(p_from date, p_to date)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int
  from generate_series(p_from, p_to, interval '1 day') d
  where p_from <= p_to
    and extract(dow from d) <> 5
    and not exists (select 1 from public.public_holidays h where h.holiday_date = d::date)
$$;

-- Salary for the month: full when the person was there the whole month; otherwise full ÷ 26 × working days,
-- never more than full. Days = null for a full month.
create or replace function app.salary_for_month(p_full numeric, p_start date, p_end date, p_month date, out days int, out amount numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_m0 date := date_trunc('month', p_month)::date;
  v_m1 date := (date_trunc('month', p_month) + interval '1 month' - interval '1 day')::date;
  v_s date := greatest(p_start, v_m0);
  v_e date := least(coalesce(p_end, v_m1), v_m1);
begin
  if v_s > v_e then
    days := 0;
    amount := 0;
  elsif p_start <= v_m0 and (p_end is null or p_end >= v_m1) then
    days := null;
    amount := p_full;
  else
    days := app.working_days(v_s, v_e);
    amount := least(p_full, round(p_full / 26 * days, 2));
  end if;
end;
$$;

-- Performance band per person (D-46): the band values of their pay rule for that month, else Settings.
create or replace function app.person_band_limits(p_user uuid, p_month date, out target int, out baseline int)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rule public.pay_rules;
  v_profile public.payroll_profiles;
begin
  v_profile := app.profile_for(p_user, p_month);
  if v_profile.id is not null then v_rule := app.rule_for(v_profile.pay_rule, p_month); end if;
  target := coalesce(v_rule.band_target, (select (value #>> '{}')::int from public.app_settings where key = 'performance_target_units'), 20);
  baseline := coalesce(v_rule.band_baseline, (select (value #>> '{}')::int from public.app_settings where key = 'performance_baseline_units'), 15);
end;
$$;

create or replace function app.person_band(p_user uuid, p_month date, p_units int)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_units >= l.target then 'target_met' when p_units >= l.baseline then 'baseline' else 'underperforming' end
  from app.person_band_limits(p_user, p_month) l
$$;

-- ---------------------------------------------------------------------------
-- Runs, lines, adjustments, rankings
-- ---------------------------------------------------------------------------
create table public.payroll_runs (
  id            uuid primary key default gen_random_uuid(),
  month         date not null unique check (month = date_trunc('month', month)::date),
  status        text not null default 'draft' check (status in ('draft', 'under_review', 'finalized')),
  settings      jsonb not null default '{}'::jsonb,       -- snapshot: cutoff day and the rule versions used
  calculated_at timestamptz,
  calculated_by uuid references public.user_profiles (id),
  reviewed_at   timestamptz,
  reviewed_by   uuid references public.user_profiles (id),
  finalized_at  timestamptz,
  finalized_by  uuid references public.user_profiles (id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  updated_by    uuid,
  constraint payroll_runs_final check ((status = 'finalized') = (finalized_at is not null))
);
create trigger payroll_runs_touch before update on public.payroll_runs for each row execute function app.touch_updated();

create or replace function app.payroll_run_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then raise exception 'payroll runs cannot be deleted'; end if;
  if old.status = 'finalized' then raise exception 'PAYROLL_FINALIZED'; end if;
  return new;
end;
$$;
create trigger payroll_runs_guard before update or delete on public.payroll_runs for each row execute function app.payroll_run_guard();

create table public.payroll_lines (
  id              uuid primary key default gen_random_uuid(),
  run_id          uuid not null references public.payroll_runs (id),
  user_id         uuid not null references public.user_profiles (id),
  line_no         int not null default 0,
  full_name       text not null,
  group_name      text,
  group_order     int not null default 999,
  pay_rule        text check (pay_rule in ('permanent', 'hargeisa', 'regional', 'fttb')),
  incentive_mode  text,
  threshold       int,
  rate            numeric(10, 2),
  pays_salary     boolean not null default false,
  base_full       numeric(10, 2),
  days_worked     int,
  base_salary     numeric(10, 2),                      -- null = not on this payroll (permanent)
  ftta            int not null default 0,
  fttb            int not null default 0,
  ftth            int not null default 0,
  lte             int not null default 0,
  grand_total     int not null default 0,
  new_units       int not null default 0,
  retention_units int not null default 0,
  revenue         numeric(12, 2) not null default 0,
  incentive       numeric(10, 2) not null default 0,
  adjustments     numeric(10, 2) not null default 0,
  gross           numeric(10, 2) not null default 0,
  zaad_number     text,
  sale_ids        uuid[] not null default '{}',
  on_hold         boolean not null default false,
  mismatch        boolean not null default false,
  missing_profile boolean not null default false,
  zaad_invalid    boolean not null default false,
  created_at      timestamptz not null default now(),
  constraint payroll_lines_one unique (run_id, user_id)
);
create index payroll_lines_sales_idx on public.payroll_lines using gin (sale_ids);
create index payroll_lines_user_idx on public.payroll_lines (user_id);

create table public.payroll_adjustments (
  id             uuid primary key default gen_random_uuid(),
  run_id         uuid not null references public.payroll_runs (id),
  pending_id     uuid not null unique references public.payroll_pending_adjustments (id),
  user_id        uuid not null references public.user_profiles (id),
  sale_id        uuid not null references public.sales (id),
  original_month date not null,
  units_delta    int not null,
  revenue_delta  numeric(10, 2) not null,
  amount         numeric(10, 2) not null,
  reason         text not null,
  created_at     timestamptz not null default now()
);

-- Lines and adjustments of a finalized run never change.
create or replace function app.payroll_line_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.payroll_runs r where r.id = case when tg_op = 'INSERT' then new.run_id else old.run_id end and r.status = 'finalized') then
    raise exception 'PAYROLL_FINALIZED';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
create trigger payroll_lines_guard before insert or update or delete on public.payroll_lines for each row execute function app.payroll_line_guard();
create trigger payroll_adjustments_guard before insert or update or delete on public.payroll_adjustments for each row execute function app.payroll_line_guard();
create trigger payroll_lines_no_truncate before truncate on public.payroll_lines for each statement execute function app.prevent_change();
create trigger payroll_adjustments_no_truncate before truncate on public.payroll_adjustments for each statement execute function app.prevent_change();

create table public.monthly_rankings (
  month            date not null,
  agent_id         uuid not null references public.user_profiles (id),
  run_id           uuid not null references public.payroll_runs (id),
  rank             int not null,
  eligible_units   int not null,
  eligible_revenue numeric(12, 2) not null,
  band             text not null check (band in ('target_met', 'baseline', 'underperforming')),
  is_best_agent    boolean not null default false,
  streak_months    int not null default 0,
  title            text check (title in ('best_agent', 'hall_of_fame', 'champion')),  -- Phase 19
  created_at       timestamptz not null default now(),
  primary key (month, agent_id)
);
create trigger monthly_rankings_append_only before update or delete on public.monthly_rankings for each row execute function app.prevent_change();
create trigger monthly_rankings_no_truncate before truncate on public.monthly_rankings for each statement execute function app.prevent_change();

-- Replaces Phase 12's stub: a month is finalized when its payroll run is.
create or replace function app.month_finalized(p_month date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.payroll_runs where month = date_trunc('month', p_month)::date and status = 'finalized')
$$;

-- Was this sale paid in a finalized run?
create or replace function app.sale_paid(p_sale uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.payroll_lines l join public.payroll_runs r on r.id = l.run_id
                 where r.status = 'finalized' and l.sale_ids @> array[p_sale])
$$;

-- ---------------------------------------------------------------------------
-- Finalized-month lock (D-30, FR-SALE-21): paid sales and their items do not change; a refund may still reverse one.
-- ---------------------------------------------------------------------------
create or replace function app.finalized_sale_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.sale_paid(old.id) then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op = 'UPDATE' and old.status = 'approved' and new.status = 'reversed'
     -- sale_month is generated, so it is not filled in yet inside a BEFORE trigger.
     and (to_jsonb(new) - 'status' - 'updated_at' - 'updated_by' - 'sale_month') = (to_jsonb(old) - 'status' - 'updated_at' - 'updated_by' - 'sale_month') then
    return new;
  end if;
  raise exception 'MONTH_FINALIZED';
end;
$$;
create trigger sales_finalized_lock before update or delete on public.sales for each row execute function app.finalized_sale_guard();

create or replace function app.finalized_item_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.sale_paid(case when tg_op = 'INSERT' then new.sale_id else old.sale_id end) then raise exception 'MONTH_FINALIZED'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
create trigger sale_items_finalized_lock before insert or update or delete on public.sale_items for each row execute function app.finalized_item_guard();

-- ---------------------------------------------------------------------------
-- Adjustments: Confirmed-issue cases on sales already paid (FR-PAY-13), alongside Phase 12's refunds
-- ---------------------------------------------------------------------------
alter table public.payroll_pending_adjustments drop constraint payroll_pending_adjustments_source_type_check;
alter table public.payroll_pending_adjustments add constraint payroll_pending_adjustments_source_type_check
  check (source_type in ('refund', 'audit_case'));
alter table public.payroll_pending_adjustments drop constraint payroll_pending_source_unique;
alter table public.payroll_pending_adjustments add constraint payroll_pending_source_unique unique (source_type, source_id, sale_id);

create or replace function app.on_case_confirmed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'resolved' and new.outcome = 'confirmed_issue' and old.status <> 'resolved' then
    insert into public.payroll_pending_adjustments (source_type, source_id, sale_id, agent_id, original_month, units_delta, revenue_delta, reason)
    select 'audit_case', new.id, s.id, s.agent_id, r.month, -1, -s.amount_collected,
           'Confirmed issue (case ' || new.case_no || ') on a sale paid in ' || to_char(r.month, 'FMMonth YYYY')
    from public.audit_case_links l
    join public.sales s on s.id = l.entity_id
    join public.payroll_lines pl on pl.sale_ids @> array[s.id]
    join public.payroll_runs r on r.id = pl.run_id and r.status = 'finalized'
    where l.case_id = new.id and l.entity_type = 'sales' and s.status = 'approved'
    on conflict do nothing;
  end if;
  return null;
end;
$$;
create trigger audit_cases_payroll_adjustment after update on public.audit_cases for each row execute function app.on_case_confirmed();

-- ---------------------------------------------------------------------------
-- Calculation (FR-PAY-01…13)
-- ---------------------------------------------------------------------------
-- Rebuild the lines and adjustments of a run that is not finalized. Returns a fingerprint of the result.
create or replace function app.payroll_build(p_run uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.payroll_runs;
  v_m0 date;
  v_m1 date;
  a record;
  v_before int;
  v_line public.payroll_lines;
  v_amount numeric;
begin
  select * into v_run from public.payroll_runs where id = p_run for update;
  if v_run.status = 'finalized' then raise exception 'PAYROLL_FINALIZED'; end if;
  v_m0 := v_run.month;
  v_m1 := (v_m0 + interval '1 month' - interval '1 day')::date;

  delete from public.payroll_adjustments where run_id = p_run;
  delete from public.payroll_lines where run_id = p_run;

  insert into public.payroll_lines (
    run_id, user_id, full_name, group_name, group_order, pay_rule, incentive_mode, threshold, rate, pays_salary, base_full, days_worked,
    base_salary, ftta, fttb, ftth, lte, grand_total, new_units, retention_units, revenue, incentive, adjustments, gross, zaad_number,
    sale_ids, on_hold, mismatch, missing_profile, zaad_invalid)
  with facts as (
    select e.*, pr.code from app.eligible_sales(v_m0) e join public.products pr on pr.id = e.product_id
  ),
  agg as (
    select f.agent_id,
           (count(*) filter (where f.code = 'FTTA'))::int as c_ftta, (count(*) filter (where f.code = 'FTTB'))::int as c_fttb,
           (count(*) filter (where f.code = 'FTTH'))::int as c_ftth, (count(*) filter (where f.code = 'LTE'))::int as c_lte,
           count(*)::int as total,
           (count(*) filter (where f.customer_type = 'new'))::int as nu,
           (count(*) filter (where f.customer_type = 'retention'))::int as ru,
           coalesce(sum(f.amount), 0) as rev, array_agg(f.sale_id order by f.sale_id) as ids, bool_or(f.on_hold) as held
    from facts f group by f.agent_id
  ),
  pending as (
    select distinct p.agent_id from public.payroll_pending_adjustments p
    where p.original_month < v_m0 and not exists (select 1 from public.payroll_adjustments x where x.pending_id = p.id)
  ),
  people as (
    select u.id from public.user_profiles u
    where u.start_date <= v_m1 and (u.end_date is null or u.end_date >= v_m0)
      and exists (select 1 from public.payroll_profiles pp where pp.user_id = u.id and pp.effective_month <= v_m0)
    union select agg.agent_id from agg
    union select pending.agent_id from pending
  ),
  x as (
    select u.id, u.full_name, u.start_date, u.end_date, pf.pay_rule as rule_code, pf.base_salary as salary_override, pf.zaad_number as zaad,
           pf.sort_position, g.name as gname, g.sort_order as gorder, rl.pays_salary as pays, rl.base_salary as rule_salary,
           rl.incentive_mode as mode, rl.threshold as thr, rl.rate as rt, pf.id is null as no_profile,
           coalesce(agg.c_ftta, 0) as c_ftta, coalesce(agg.c_fttb, 0) as c_fttb, coalesce(agg.c_ftth, 0) as c_ftth, coalesce(agg.c_lte, 0) as c_lte,
           coalesce(agg.total, 0) as total, coalesce(agg.nu, 0) as nu, coalesce(agg.ru, 0) as ru, coalesce(agg.rev, 0) as rev,
           coalesce(agg.ids, '{}'::uuid[]) as ids, coalesce(agg.held, false) as held
    from people p
    join public.user_profiles u on u.id = p.id
    left join lateral (select * from app.profile_for(u.id, v_m0)) pf on pf.id is not null
    left join public.payroll_groups g on g.id = pf.group_id
    left join lateral (select * from app.rule_for(pf.pay_rule, v_m0)) rl on rl.id is not null
    left join agg on agg.agent_id = u.id
  )
  select p_run, x.id, x.full_name, x.gname, coalesce(x.gorder, 999), x.rule_code, x.mode, x.thr, x.rt, coalesce(x.pays, false),
         case when x.pays then coalesce(x.salary_override, x.rule_salary) end,
         case when x.pays then (app.salary_for_month(coalesce(x.salary_override, x.rule_salary), x.start_date, x.end_date, v_m0)).days end,
         case when x.pays then (app.salary_for_month(coalesce(x.salary_override, x.rule_salary), x.start_date, x.end_date, v_m0)).amount end,
         x.c_ftta, x.c_fttb, x.c_ftth, x.c_lte, x.c_ftta + x.c_fttb + x.c_ftth + x.c_lte, x.nu, x.ru, x.rev,
         case when x.mode is null then 0 else app.pay_incentive(x.mode, x.thr, x.rt, x.total) end,
         0, 0, x.zaad, x.ids, x.held, (x.nu + x.ru) <> (x.c_ftta + x.c_fttb + x.c_ftth + x.c_lte) or x.total <> (x.c_ftta + x.c_fttb + x.c_ftth + x.c_lte),
         x.no_profile, false
  from x;

  -- Adjustments from earlier finalized months (refunds and Confirmed issues on paid sales), oldest first.
  for a in
    select p.* from public.payroll_pending_adjustments p
    where p.original_month < v_m0 and not exists (select 1 from public.payroll_adjustments x where x.pending_id = p.id)
    order by p.created_at, p.id
  loop
    select l.* into v_line from public.payroll_lines l join public.payroll_runs r on r.id = l.run_id
     where r.month = a.original_month and r.status = 'finalized' and l.user_id = a.agent_id;
    v_amount := 0;
    if v_line.id is not null and v_line.incentive_mode is not null then
      select v_line.grand_total + coalesce(sum(x.units_delta), 0) into v_before
      from public.payroll_adjustments x join public.payroll_runs r on r.id = x.run_id
      where (r.status = 'finalized' or r.id = p_run) and x.user_id = a.agent_id and x.original_month = a.original_month;
      v_amount := app.pay_incentive(v_line.incentive_mode, v_line.threshold, v_line.rate, v_before + a.units_delta)
                - app.pay_incentive(v_line.incentive_mode, v_line.threshold, v_line.rate, v_before);
    end if;
    insert into public.payroll_adjustments (run_id, pending_id, user_id, sale_id, original_month, units_delta, revenue_delta, amount, reason)
    values (p_run, a.id, a.agent_id, a.sale_id, a.original_month, a.units_delta, a.revenue_delta, v_amount, a.reason);
  end loop;

  update public.payroll_lines l
     set adjustments = coalesce((select sum(x.amount) from public.payroll_adjustments x where x.run_id = p_run and x.user_id = l.user_id), 0)
   where l.run_id = p_run;
  update public.payroll_lines l
     set gross = coalesce(l.base_salary, 0) + l.incentive + l.adjustments,
         zaad_invalid = (coalesce(l.base_salary, 0) + l.incentive + l.adjustments) > 0 and l.zaad_number is null
   where l.run_id = p_run;
  update public.payroll_lines l
     set line_no = n.rn
    from (select l2.id, row_number() over (
            order by l2.group_order, (select pf.sort_position from app.profile_for(l2.user_id, v_m0) pf) nulls last, l2.full_name, l2.user_id) as rn
          from public.payroll_lines l2 where l2.run_id = p_run) n
   where l.id = n.id;

  update public.payroll_runs
     set settings = jsonb_build_object(
           'cutoff_day', coalesce((select (value #>> '{}')::int from public.app_settings where key = 'payroll_cutoff_day'), 0),
           'rules', (select jsonb_object_agg(c, to_jsonb(app.rule_for(c, v_m0)) - 'id' - 'created_at' - 'updated_at' - 'updated_by')
                     from unnest(array['permanent', 'hargeisa', 'regional', 'fttb']) c))
   where id = p_run;

  return (select md5(coalesce(string_agg(l.user_id::text || ':' || l.gross::text || ':' || l.grand_total::text || ':' || coalesce(l.zaad_number, '') || ':' || coalesce(l.pay_rule, '') || ':' || array_to_string(l.sale_ids, ','), '|' order by l.user_id), '')
                     || coalesce((select string_agg(x.pending_id::text || ':' || x.amount::text, '|' order by x.pending_id) from public.payroll_adjustments x where x.run_id = p_run), ''))
          from public.payroll_lines l where l.run_id = p_run);
end;
$$;

create or replace function app.require_payroll(p_permission text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if app.permission_scope(p_permission) is distinct from 'all' then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

-- Calculate (or recalculate) a month: the run goes back to draft.
create or replace function public.payroll_calculate(p_month date)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_run public.payroll_runs;
begin
  perform app.require_payroll('payroll.calculate');
  if p_month is null or v_month > app.business_month(now()) then raise exception 'PAYROLL_MONTH'; end if;
  perform pg_advisory_xact_lock(hashtext('payroll:' || v_month::text));
  select * into v_run from public.payroll_runs where month = v_month for update;
  if found and v_run.status = 'finalized' then raise exception 'PAYROLL_FINALIZED'; end if;
  if not found then
    insert into public.payroll_runs (month) values (v_month) returning * into v_run;
  end if;
  perform app.payroll_build(v_run.id);
  update public.payroll_runs set status = 'draft', calculated_at = now(), calculated_by = auth.uid(), reviewed_at = null, reviewed_by = null
   where id = v_run.id;
  perform app.log_activity('payroll.calculate', 'payroll_runs', v_run.id, jsonb_build_object('month', v_month));
  return v_run.id;
end;
$$;

-- Send for review (or back to draft).
create or replace function public.payroll_set_review(p_month date, p_review boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.payroll_runs;
begin
  perform app.require_payroll('payroll.calculate');
  select * into v_run from public.payroll_runs where month = date_trunc('month', p_month)::date for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_run.status = 'finalized' then raise exception 'PAYROLL_FINALIZED'; end if;
  update public.payroll_runs
     set status = case when p_review then 'under_review' else 'draft' end,
         reviewed_at = case when p_review then now() end, reviewed_by = case when p_review then auth.uid() end
   where id = v_run.id;
  perform app.log_activity(case when p_review then 'payroll.review' else 'payroll.back_to_draft' end, 'payroll_runs', v_run.id,
    jsonb_build_object('month', v_run.month));
end;
$$;

-- Finalize (FR-PAY-10, 12): under review, nothing changed since the last calculation, no blocking line.
create or replace function public.payroll_finalize(p_month date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.payroll_runs;
  v_before text;
  v_after text;
begin
  perform app.require_payroll('payroll.finalize');
  perform pg_advisory_xact_lock(hashtext('payroll:' || date_trunc('month', p_month)::date::text));
  select * into v_run from public.payroll_runs where month = date_trunc('month', p_month)::date for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_run.status = 'finalized' then raise exception 'PAYROLL_FINALIZED'; end if;
  if v_run.status <> 'under_review' then raise exception 'PAYROLL_NOT_REVIEWED'; end if;
  if v_run.month >= app.business_month(now()) then raise exception 'PAYROLL_MONTH_OPEN'; end if;

  select md5(coalesce(string_agg(l.user_id::text || ':' || l.gross::text || ':' || l.grand_total::text || ':' || coalesce(l.zaad_number, '') || ':' || coalesce(l.pay_rule, '') || ':' || array_to_string(l.sale_ids, ','), '|' order by l.user_id), '')
             || coalesce((select string_agg(x.pending_id::text || ':' || x.amount::text, '|' order by x.pending_id) from public.payroll_adjustments x where x.run_id = v_run.id), ''))
    into v_before from public.payroll_lines l where l.run_id = v_run.id;
  v_after := app.payroll_build(v_run.id);
  if v_before is distinct from v_after then raise exception 'PAYROLL_CHANGED'; end if;
  if exists (select 1 from public.payroll_lines l where l.run_id = v_run.id and (l.on_hold or l.mismatch or l.missing_profile or l.zaad_invalid)) then
    raise exception 'PAYROLL_BLOCKED';
  end if;

  insert into public.monthly_rankings (month, agent_id, run_id, rank, eligible_units, eligible_revenue, band, is_best_agent, streak_months)
  select v_run.month, r.user_id, v_run.id, r.rk, r.grand_total, r.revenue, app.person_band(r.user_id, v_run.month, r.grand_total), r.rk = 1,
         case when r.rk = 1 then coalesce((select m.streak_months from public.monthly_rankings m
                                            where m.agent_id = r.user_id and m.month = (v_run.month - interval '1 month')::date and m.is_best_agent), 0) + 1
              else 0 end
  from (select l.user_id, l.grand_total, l.revenue, rank() over (order by l.grand_total desc, l.revenue desc)::int as rk
        from public.payroll_lines l where l.run_id = v_run.id and l.grand_total > 0) r;

  update public.payroll_runs set status = 'finalized', finalized_at = now(), finalized_by = auth.uid() where id = v_run.id;
  perform app.log_activity('payroll.finalize', 'payroll_runs', v_run.id,
    jsonb_build_object('month', v_run.month, 'gross', (select sum(gross) from public.payroll_lines where run_id = v_run.id)));
end;
$$;

-- ---------------------------------------------------------------------------
-- Rules, groups and profiles (Super Admin: settings.manage)
-- ---------------------------------------------------------------------------
create or replace function app.normalize_zaad(p_value text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := regexp_replace(coalesce(p_value, ''), '[^0-9]', '', 'g');
begin
  if v = '' then return null; end if;
  if v ~ '^063[0-9]{7}$' then return v; end if;
  if v ~ '^63[0-9]{7}$' then return '0' || v; end if;
  if v ~ '^[0-9]{7}$' then return '063' || v; end if;
  raise exception 'ZAAD_INVALID';
end;
$$;

create or replace function public.save_pay_rule(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := p ->> 'code';
  v_month date;
  v_mode text;
begin
  if not app.has_permission('settings.manage') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if v_code not in ('permanent', 'hargeisa', 'regional', 'fttb') then raise exception 'RULE_INVALID'; end if;
  v_mode := case v_code when 'permanent' then 'above' when 'regional' then 'all' else 'all_at_threshold' end;
  begin
    v_month := date_trunc('month', (p ->> 'effective_month')::date)::date;
    insert into public.pay_rules (code, effective_month, pays_salary, base_salary, incentive_mode, threshold, rate, band_target, band_baseline, updated_by)
    values (v_code, v_month, v_code <> 'permanent', case when v_code = 'permanent' then 0 else (p ->> 'base_salary')::numeric end, v_mode,
            case when v_code = 'regional' then 0 else (p ->> 'threshold')::int end, (p ->> 'rate')::numeric,
            (p ->> 'band_target')::int, (p ->> 'band_baseline')::int, auth.uid())
    on conflict (code, effective_month) do update
      set base_salary = excluded.base_salary, threshold = excluded.threshold, rate = excluded.rate,
          band_target = excluded.band_target, band_baseline = excluded.band_baseline, updated_by = auth.uid();
  exception
    when check_violation or invalid_text_representation or numeric_value_out_of_range or not_null_violation then
      raise exception 'RULE_INVALID';
  end;
  if v_month is null then raise exception 'RULE_INVALID'; end if;
  perform app.log_activity('payroll.rule_save', 'pay_rules', null, jsonb_build_object('rule', p));
end;
$$;

create or replace function public.save_payroll_group(p_id uuid, p_name text, p_order int, p_active boolean default true)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.has_permission('settings.manage') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_name is null or length(btrim(p_name)) not between 2 and 60 then raise exception 'GROUP_INVALID'; end if;
  if p_id is null then
    insert into public.payroll_groups (name, sort_order, is_active, updated_by) values (btrim(p_name), coalesce(p_order, 0), coalesce(p_active, true), auth.uid())
    returning id into v_id;
  else
    update public.payroll_groups set name = btrim(p_name), sort_order = coalesce(p_order, 0), is_active = coalesce(p_active, true), updated_by = auth.uid()
     where id = p_id returning id into v_id;
    if v_id is null then raise exception 'NOT_FOUND'; end if;
  end if;
  perform app.log_activity('payroll.group_save', 'payroll_groups', v_id, jsonb_build_object('name', p_name, 'order', p_order));
  return v_id;
exception when unique_violation then
  raise exception 'GROUP_EXISTS';
end;
$$;

-- p: { user_id, effective_month, pay_rule, group_id, base_salary?, zaad_number?, sort_position?, note? }
create or replace function public.save_payroll_profile(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_user uuid;
  v_month date;
  v_zaad text;
begin
  if not app.has_permission('settings.manage') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  v_zaad := app.normalize_zaad(p ->> 'zaad_number');
  begin
    v_user := (p ->> 'user_id')::uuid;
    v_month := date_trunc('month', (p ->> 'effective_month')::date)::date;
  exception when others then
    raise exception 'PROFILE_INVALID';
  end;
  if v_user is null or v_month is null
     or not exists (select 1 from public.user_roles r where r.user_id = v_user and r.role_key in ('agent', 'team_leader')) then
    raise exception 'PROFILE_INVALID';
  end if;
  begin
    insert into public.payroll_profiles (user_id, effective_month, pay_rule, group_id, base_salary, zaad_number, sort_position, note, created_by, updated_by)
    values (v_user, v_month, p ->> 'pay_rule', nullif(p ->> 'group_id', '')::uuid, nullif(p ->> 'base_salary', '')::numeric, v_zaad,
            nullif(p ->> 'sort_position', '')::int, nullif(btrim(coalesce(p ->> 'note', '')), ''), auth.uid(), auth.uid())
    on conflict (user_id, effective_month) do update
      set pay_rule = excluded.pay_rule, group_id = excluded.group_id, base_salary = excluded.base_salary, zaad_number = excluded.zaad_number,
          sort_position = excluded.sort_position, note = excluded.note, updated_by = auth.uid()
    returning id into v_id;
  exception
    when check_violation or invalid_text_representation or numeric_value_out_of_range or not_null_violation or foreign_key_violation then
      raise exception 'PROFILE_INVALID';
  end;
  perform app.log_activity('payroll.profile_save', 'payroll_profiles', v_id,
    jsonb_build_object('user_id', v_user, 'effective_month', v_month, 'pay_rule', p ->> 'pay_rule', 'base_salary', p ->> 'base_salary'));
  return v_id;
end;
$$;

-- People who can be on the payroll, with the profile a month uses (Super Admin; Finance reads).
create or replace function public.payroll_people(p_month date)
returns table (
  user_id uuid, full_name text, employment_type text, is_active boolean, start_date date, end_date date, roles text[],
  profile_id uuid, effective_month date, pay_rule text, group_id uuid, group_name text, base_salary numeric, zaad_number text, sort_position int, note text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (app.has_permission('settings.manage') or app.permission_scope('payroll.read') = 'all') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select u.id, u.full_name, u.employment_type, u.is_active, u.start_date, u.end_date,
           array(select r.role_key from public.user_roles r where r.user_id = u.id order by r.role_key),
           pf.id, pf.effective_month, pf.pay_rule, pf.group_id, g.name, pf.base_salary, pf.zaad_number, pf.sort_position, pf.note
    from public.user_profiles u
    left join lateral (select * from app.profile_for(u.id, p_month)) pf on pf.id is not null
    left join public.payroll_groups g on g.id = pf.group_id
    where exists (select 1 from public.user_roles r where r.user_id = u.id and r.role_key in ('agent', 'team_leader'))
    order by g.sort_order nulls last, pf.sort_position nulls last, u.full_name;
end;
$$;

-- Per-person band values for the dashboard (D-46): the person's rule for the month.
create or replace function public.dashboard_person_bands(p_month date)
returns table (user_id uuid, band_target int, band_baseline int)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_permission('dashboard.read');
  return query
    select su.user_id, l.target, l.baseline
    from app.scope_users('dashboard.read') su, lateral app.person_band_limits(su.user_id, p_month) l;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS, grants, change history
-- ---------------------------------------------------------------------------
alter table public.pay_rules enable row level security;
alter table public.payroll_groups enable row level security;
alter table public.payroll_profiles enable row level security;
alter table public.payroll_runs enable row level security;
alter table public.payroll_lines enable row level security;
alter table public.payroll_adjustments enable row level security;
alter table public.monthly_rankings enable row level security;
revoke all on public.pay_rules, public.payroll_groups, public.payroll_profiles, public.payroll_runs, public.payroll_lines,
  public.payroll_adjustments, public.monthly_rankings from anon, authenticated;
grant select on public.pay_rules, public.payroll_groups, public.payroll_profiles, public.payroll_runs, public.payroll_lines,
  public.payroll_adjustments, public.monthly_rankings to authenticated;

create policy pay_rules_read on public.pay_rules for select to authenticated
  using (app.is_active_user() and (app.has_permission('payroll.read') or app.has_permission('settings.manage')));
create policy payroll_groups_read on public.payroll_groups for select to authenticated
  using (app.is_active_user() and (app.has_permission('payroll.read') or app.has_permission('settings.manage')));
create policy payroll_profiles_read on public.payroll_profiles for select to authenticated
  using (app.is_active_user() and (app.has_permission('settings.manage') or app.permission_scope('payroll.read') = 'all'
                                   or (user_id = auth.uid() and app.has_permission('payroll.read'))));
create policy payroll_runs_read on public.payroll_runs for select to authenticated
  using (app.is_active_user() and app.has_permission('payroll.read'));
-- Agents (payroll.read own) see only their own line, and only once the month is finalized.
create policy payroll_lines_read on public.payroll_lines for select to authenticated
  using (app.is_active_user() and (app.permission_scope('payroll.read') = 'all'
         or (user_id = auth.uid() and app.has_permission('payroll.read')
             and exists (select 1 from public.payroll_runs r where r.id = run_id and r.status = 'finalized'))));
create policy payroll_adjustments_read on public.payroll_adjustments for select to authenticated
  using (app.is_active_user() and (app.permission_scope('payroll.read') = 'all'
         or (user_id = auth.uid() and app.has_permission('payroll.read')
             and exists (select 1 from public.payroll_runs r where r.id = run_id and r.status = 'finalized'))));
create policy monthly_rankings_read on public.monthly_rankings for select to authenticated
  using (app.is_active_user() and (app.permission_scope('payroll.read') = 'all' or app.has_permission('performance.read')));

select app.enable_change_log('public.pay_rules');
select app.enable_change_log('public.payroll_groups');
select app.enable_change_log('public.payroll_profiles');
select app.enable_change_log('public.payroll_runs');
select app.enable_change_log('public.payroll_lines');
select app.enable_change_log('public.payroll_adjustments');
select app.enable_change_log('public.monthly_rankings', 'agent_id');

revoke execute on function app.profile_for(uuid, date), app.rule_for(text, date), app.pay_incentive(text, int, numeric, int),
  app.working_days(date, date), app.salary_for_month(numeric, date, date, date), app.person_band_limits(uuid, date),
  app.person_band(uuid, date, int), app.payroll_run_guard(), app.payroll_line_guard(), app.sale_paid(uuid), app.finalized_sale_guard(),
  app.finalized_item_guard(), app.on_case_confirmed(), app.payroll_build(uuid), app.require_payroll(text), app.normalize_zaad(text) from public;

revoke execute on function public.payroll_calculate(date), public.payroll_set_review(date, boolean), public.payroll_finalize(date),
  public.save_pay_rule(jsonb), public.save_payroll_group(uuid, text, int, boolean), public.save_payroll_profile(jsonb),
  public.payroll_people(date), public.dashboard_person_bands(date) from public, anon, authenticated, service_role;
grant execute on function public.payroll_calculate(date), public.payroll_set_review(date, boolean), public.payroll_finalize(date),
  public.save_pay_rule(jsonb), public.save_payroll_group(uuid, text, int, boolean), public.save_payroll_profile(jsonb),
  public.payroll_people(date), public.dashboard_person_bands(date) to authenticated;


-- ---------------------------------------------------------------------------
-- Bands per person (D-46): Targets & KPIs and the Agent performance report use the person's pay-rule band values
-- ---------------------------------------------------------------------------
create or replace function public.agent_month_bands(p_month date)
returns table (
  agent_id uuid, full_name text, team_name text, is_active boolean, units int, revenue numeric, new_units int,
  retention_units int, on_hold_units int, band text, units_target numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
begin
  if not (app.has_permission('targets.read') or app.has_permission('targets.manage')) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    with f as (
      select e.agent_id, count(*)::int as n, sum(e.amount) as rev,
             (count(*) filter (where e.customer_type = 'new'))::int as nu,
             (count(*) filter (where e.customer_type = 'retention'))::int as ru,
             (count(*) filter (where e.on_hold))::int as hu
      from app.eligible_sales(v_month) e
      group by e.agent_id
    ),
    people as (
      select u.id, u.full_name, u.is_active from public.user_profiles u
      where (u.is_active and exists (select 1 from public.user_roles r where r.user_id = u.id and r.role_key in ('agent', 'team_leader')))
         or u.id in (select f.agent_id from f)
    )
    select p.id, p.full_name,
           coalesce((select t.name from public.teams t where t.team_leader_id = p.id and t.is_active order by t.name limit 1),
                    (select t.name from public.team_members m join public.teams t on t.id = m.team_id where m.user_id = p.id limit 1)),
           p.is_active, coalesce(f.n, 0), coalesce(f.rev, 0)::numeric, coalesce(f.nu, 0), coalesce(f.ru, 0), coalesce(f.hu, 0),
           app.person_band(p.id, v_month, coalesce(f.n, 0)),
           (select t.target_value from public.targets t
             where t.agent_id = p.id and t.kpi = 'units' and t.period_start = v_month
               and t.period_end = (v_month + interval '1 month' - interval '1 day')::date)
    from people p
    left join f on f.agent_id = p.id
    where (app.permission_scope('targets.read') = 'all' or app.has_permission('targets.manage') or app.in_scope('targets.read', p.id))
    order by coalesce(f.n, 0) desc, p.full_name;
end;
$$;

create or replace function public.report_agents(p jsonb)
returns table (
  agent_id uuid, full_name text, team text, is_active boolean, units int, revenue numeric, new_units int, retention_units int,
  ftta int, ftth int, fttb int, lte int, units_target numeric, band text, rank int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
begin
  perform app.require_report('agents');
  select * into r from app.report_period(p);
  return query
    with f as (
      select x.agent_id as a, count(*)::int as n, coalesce(sum(x.amount), 0)::numeric as rev,
             (count(*) filter (where x.customer_type = 'new'))::int as nu,
             (count(*) filter (where x.customer_type = 'retention'))::int as ru,
             (count(*) filter (where pr.code = 'FTTA'))::int as c1, (count(*) filter (where pr.code = 'FTTH'))::int as c2,
             (count(*) filter (where pr.code = 'FTTB'))::int as c3, (count(*) filter (where pr.code = 'LTE'))::int as c4
      from app.report_sales_facts(p) x join public.products pr on pr.id = x.product_id
      group by x.agent_id
    ),
    people as (
      select u.id, u.full_name, u.is_active from public.user_profiles u
      where u.id in (select ru.user_id from app.report_users() ru)
        and ((u.is_active and exists (select 1 from public.user_roles q where q.user_id = u.id and q.role_key in ('agent', 'team_leader')))
             or u.id in (select f.a from f))
        and (app.dashboard_filter(p, 'agent_id') is null or u.id = app.dashboard_filter(p, 'agent_id'))
        and (app.dashboard_filter(p, 'city_id') is null or u.city_id = app.dashboard_filter(p, 'city_id') or u.id in (select f.a from f))
    )
    select pe.id, pe.full_name,
           coalesce((select t.name from public.teams t where t.team_leader_id = pe.id and t.is_active order by t.name limit 1),
                    (select t.name from public.team_members m join public.teams t on t.id = m.team_id where m.user_id = pe.id limit 1)),
           pe.is_active, coalesce(f.n, 0), coalesce(f.rev, 0)::numeric, coalesce(f.nu, 0), coalesce(f.ru, 0),
           coalesce(f.c1, 0), coalesce(f.c2, 0), coalesce(f.c3, 0), coalesce(f.c4, 0),
           -- Units target: one-month units targets of the months in the period (month-based periods only).
           case when r.basis = 'month' then (
             select sum(t.target_value) from public.targets t
             where t.agent_id = pe.id and t.kpi = 'units' and t.period_start between r.from_month and r.to_month
               and t.period_end = (t.period_start + interval '1 month' - interval '1 day')::date) end,
           -- Band only for a single month (FR-CONF-07 is monthly).
           case when r.basis = 'month' and r.from_month = r.to_month then app.person_band(pe.id, r.from_month, coalesce(f.n, 0)) end,
           (rank() over (order by coalesce(f.n, 0) desc, coalesce(f.rev, 0) desc))::int
    from people pe
    left join f on f.a = pe.id
    order by 15, pe.full_name;
end;
$$;

-- ---------------------------------------------------------------------------
-- Payroll downloads are logged with the other exports (FR-REP-04): the sheet (Excel / PDF) for payroll.read 'all';
-- a payslip for those, or for the person themself once their month is finalized.
-- ---------------------------------------------------------------------------
alter table public.export_log drop constraint export_log_report_check;
alter table public.export_log add constraint export_log_report_check check (report in (
  'sales', 'classification', 'agents', 'audit', 'refunds', 'stock', 'follow_up', 'free_month', 'export_log', 'payroll', 'payslip'));

create or replace function public.log_payroll_export(p_month date, p_format text, p_user uuid, p_rows int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_active_user() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_format not in ('xlsx', 'pdf') or p_rows is null or p_rows < 0 then raise exception 'EXPORT_INVALID'; end if;
  if p_user is null then
    if app.permission_scope('payroll.read') is distinct from 'all' then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  elsif not (app.permission_scope('payroll.read') = 'all'
             or (p_user = auth.uid() and app.has_permission('payroll.read') and app.month_finalized(p_month))) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  insert into public.export_log (user_id, report, format, filters, row_count)
  values (auth.uid(), case when p_user is null then 'payroll' else 'payslip' end, p_format,
          jsonb_strip_nulls(jsonb_build_object('month', date_trunc('month', p_month)::date, 'user_id', p_user)), p_rows);
end;
$$;
revoke execute on function public.log_payroll_export(date, text, uuid, int) from public, anon, authenticated, service_role;
grant execute on function public.log_payroll_export(date, text, uuid, int) to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261208090000', 'payroll');

commit;

select 'Applied 20261208090000_payroll successfully' as result;
