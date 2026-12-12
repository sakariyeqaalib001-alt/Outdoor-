-- =====================================================================================
-- Sogasho Outdoor — database change 20261224090000_voucher_reports
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261224090000_voucher_reports.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261224090000') then
    raise exception 'Already applied: 20261224090000_voucher_reports. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261223090000') then
    raise exception 'Apply 20261223090000_voucher_redemption first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Voucher Management V5 — dashboards and reports (owner "Agree, build V5", 12 Dec 2026; D-58, T-58).
--  * Campaign dashboard: printed cards, cards handed to customers, and the sales registered from redeemed vouchers,
--    plus breakdowns by city and by print batch (the agent and branch panels already exist).
--  * Branch dashboard: vouchers checked, valid, rejected (with the reason) and redeemed, by campaign. A refused
--    redemption (for example a wrong phone) is now recorded too: the app redeems through voucher_redeem_attempt,
--    which keeps a record of the refusal; voucher_redeem itself is no longer callable directly.
--  * Branch redemption download (Branch Manager: their branch · Super Admin: all), written to the Export Log.
--  * Reports → "Vouchers": totals by campaign, agent, city, branch or print batch, and one row per card
--    (Excel / CSV / PDF). Super Admin: every card · Team Leader: their team's cards. Nothing here changes a voucher,
--    a sale, payroll, targets or rankings.
--  Issued (generated), printed, handed out and redeemed stay separate counts (spec §10).

-- ---------------------------------------------------------------------------
-- Refused redemptions are recorded
-- ---------------------------------------------------------------------------
-- The reason key shown on the branch dashboard for an error code of voucher_redeem.
create or replace function app.voucher_refusal_reason(p_code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_code
    when 'VOUCHER_PHONE_MISMATCH' then 'phone_mismatch'
    when 'INVALID_PHONE' then 'phone_invalid'
    when 'PHONE_PREFIX' then 'phone_invalid'
    when 'VOUCHER_SELF' then 'own_card'
    when 'VOUCHER_NO_BRANCH' then 'no_branch'
    when 'VOUCHER_REVOKED' then 'revoked'
    when 'VOUCHER_ALREADY_REDEEMED' then 'redeemed'
    when 'VOUCHER_NOT_GIVEN' then 'not_given'
    when 'VOUCHER_NOT_STARTED' then 'not_started'
    when 'VOUCHER_CAMPAIGN_ENDED' then 'ended'
    when 'VOUCHER_WRONG_BRANCH' then 'wrong_branch'
    when 'VOUCHER_CUSTOMER_TYPE' then 'customer_type'
    when 'VOUCHER_INVALID' then 'not_found'
    else 'other' end
$$;
revoke all on function app.voucher_refusal_reason(text) from public, anon;

-- Redeem, or record why not. Same checks as voucher_redeem (it runs it); a refusal is kept in the activity log
-- (reason + branch) and returned as {"error": "<CODE>"} instead of an exception, so the record is not rolled back.
create or replace function public.voucher_redeem_attempt(p_voucher uuid, p_phone text, p_branch uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state text;
  v_code text;
  v_branch uuid;
begin
  perform app.require_vouchers_redeem();
  begin
    return public.voucher_redeem(p_voucher, p_phone, p_branch);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_code = message_text;
    -- Not a business refusal (no permission, a database fault): raise it as before, nothing recorded.
    if v_state <> 'P0001' or v_code !~ '^[A-Z][A-Z_]{2,60}$' then
      raise;
    end if;
    v_branch := case when coalesce(app.permission_scope('vouchers.redeem') = 'all', false)
                     then coalesce(p_branch, app.my_branch()) else app.my_branch() end;
    perform app.log_activity('voucher.redeem_refused', 'vouchers', (select v.id from public.vouchers v where v.id = p_voucher),
      jsonb_build_object('reason', app.voucher_refusal_reason(v_code), 'branch', v_branch));
    return jsonb_build_object('error', v_code);
  end;
end;
$$;

revoke execute on function public.voucher_redeem(uuid, text, uuid) from public, anon, authenticated, service_role;
revoke execute on function public.voucher_redeem_attempt(uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.voucher_redeem_attempt(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Campaign dashboard
-- ---------------------------------------------------------------------------
create or replace function app.require_voucher_campaign_view()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_active_user() or not (app.has_permission('vouchers.manage') or app.has_permission('vouchers.allocate')) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

-- Cards of a campaign the caller may count per person (as the branch panel, V4): managers and Super Admin every card,
-- a Team Leader their team's.
create or replace function app.voucher_campaign_card_ok(p_agent uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.has_permission('vouchers.manage') or coalesce(app.permission_scope('vouchers.allocate') = 'all', false)
      or (p_agent is not null and app.in_scope('vouchers.allocate', p_agent))
$$;
revoke all on function app.require_voucher_campaign_view(), app.voucher_campaign_card_ok(uuid) from public, anon;

-- Per campaign (all campaigns when null): printed cards (in a batch marked Printed; a reprint does not count twice),
-- cards handed to customers (with customer or redeemed) and the state of the sales from redeemed vouchers.
create or replace function public.voucher_campaign_dashboard(p_campaign uuid default null)
returns table (campaign_id uuid, printed int, handed_out int, sales_pending int, sales_approved int, sales_open int, sales_missed int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_month date := app.business_month(now());
begin
  perform app.require_voucher_campaign_view();
  return query
    select c.id,
           (count(v.id) filter (where exists (
              select 1 from public.voucher_print_items i join public.voucher_print_batches b on b.id = i.batch_id
              where i.voucher_id = v.id and b.status = 'printed')))::int,
           (count(v.id) filter (where v.status in ('distributed', 'redeemed')))::int,
           (count(v.id) filter (where ls.status = 'pending_approval'))::int,
           (count(v.id) filter (where ls.status = 'approved'))::int,
           (count(v.id) filter (where v.status = 'redeemed' and ls.status is null and app.business_month(v.redeemed_at) >= v_month))::int,
           (count(v.id) filter (where v.status = 'redeemed' and ls.status is null and app.business_month(v.redeemed_at) < v_month))::int
    from public.voucher_campaigns c
    left join public.vouchers v on v.campaign_id = c.id
    left join lateral (
      select s.status from public.voucher_sales vs join public.sales s on s.id = vs.sale_id
      where v.status = 'redeemed' and vs.voucher_id = v.id and s.status in ('pending_approval', 'approved')
      order by s.submitted_at desc limit 1) ls on true
    where p_campaign is null or c.id = p_campaign
    group by c.id;
end;
$$;

-- Cards handed out and redeemed by the customer's city.
create or replace function public.voucher_campaign_cities(p_campaign uuid)
returns table (city text, handed_out int, redeemed int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_voucher_campaign_view();
  return query
    select ci.name, count(*)::int, (count(*) filter (where v.status = 'redeemed'))::int
    from public.vouchers v join public.cities ci on ci.id = v.customer_city_id
    where v.campaign_id = p_campaign and v.status in ('distributed', 'redeemed') and app.voucher_campaign_card_ok(v.agent_id)
    group by ci.name
    order by count(*) desc, ci.name;
end;
$$;

-- Print batches of a campaign with how many of their cards were handed out and redeemed.
create or replace function public.voucher_campaign_batches(p_campaign uuid)
returns table (batch_no int, kind text, status text, card_count int, printed_quantity int, created_at timestamptz,
               handed_out int, redeemed int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_voucher_campaign_view();
  return query
    select b.batch_no, b.kind, b.status, b.card_count, b.printed_quantity, b.created_at,
           (count(v.id) filter (where v.status in ('distributed', 'redeemed') and app.voucher_campaign_card_ok(v.agent_id)))::int,
           (count(v.id) filter (where v.status = 'redeemed' and app.voucher_campaign_card_ok(v.agent_id)))::int
    from public.voucher_print_batches b
    left join public.voucher_print_items i on i.batch_id = b.id
    left join public.vouchers v on v.id = i.voucher_id
    where b.campaign_id = p_campaign
    group by b.id
    order by b.batch_no;
end;
$$;

-- Sales registered from each agent's redeemed vouchers (waiting or approved), for the Agents panel.
create or replace function public.voucher_campaign_agent_sales(p_campaign uuid)
returns table (agent_id uuid, sales int, sales_approved int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.is_active_user() or not app.has_permission('vouchers.allocate') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select v.agent_id, count(*)::int, (count(*) filter (where s.status = 'approved'))::int
    from public.vouchers v
    join public.voucher_sales vs on vs.voucher_id = v.id
    join public.sales s on s.id = vs.sale_id and s.status in ('pending_approval', 'approved')
    where v.campaign_id = p_campaign and v.status = 'redeemed' and app.in_scope('vouchers.allocate', v.agent_id)
    group by v.agent_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Branch dashboard: checks, refusals and redemptions
-- ---------------------------------------------------------------------------
-- Super Admin: every branch (or one) · Branch Manager: their branch · Branch Staff: their own work. ≤ 400 days.
-- A check of a voucher by the person who has just redeemed it (the confirmation screen) is not counted.
create or replace function public.voucher_branch_dashboard(p_from date, p_to date, p_branch uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_all boolean := coalesce(app.permission_scope('vouchers.redeem') = 'all', false);
  v_manager boolean := app.has_permission('vouchers.reverse');
  v_branch uuid := app.my_branch();
  v_out jsonb;
begin
  perform app.require_vouchers_redeem();
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'VOUCHER_INVALID'; end if;
  if not v_all and p_branch is not null and p_branch is distinct from v_branch then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;

  with logs as (
    select a.action, a.entity_id, a.details, a.actor_id, a.occurred_at,
           coalesce(nullif(a.details ->> 'branch', '')::uuid, ub.branch_id) as branch_id
    from public.activity_log a
    left join public.user_branches ub on ub.user_id = a.actor_id
    where a.action in ('voucher.verify', 'voucher.redeem_refused')
      and (a.occurred_at at time zone 'Africa/Mogadishu')::date between p_from and p_to
  ),
  mine as (
    select l.*,
           case when l.action = 'voucher.redeem_refused' then coalesce(l.details ->> 'reason', 'other')
                when coalesce((l.details ->> 'found')::boolean, false) = false then 'not_found'
                else l.details ->> 'verdict' end as outcome,
           v.campaign_id
    from logs l
    left join public.vouchers v on v.id = l.entity_id
    where (case when v_all then p_branch is null or l.branch_id = p_branch
                when v_manager then l.branch_id = v_branch
                else l.actor_id = auth.uid() end)
      and not coalesce(l.action = 'voucher.verify' and l.details ->> 'verdict' = 'redeemed'
                       and v.redeemed_by = l.actor_id and l.occurred_at >= v.redeemed_at, false)
  ),
  red as (
    select v.id, v.campaign_id
    from public.vouchers v
    where v.status = 'redeemed'
      and (v.redeemed_at at time zone 'Africa/Mogadishu')::date between p_from and p_to
      and (case when v_all then p_branch is null or v.redeemed_branch_id = p_branch
                when v_manager then v.redeemed_branch_id = v_branch
                else v.redeemed_by = auth.uid() end)
  )
  select jsonb_build_object(
    'checked', (select count(*) from mine where action = 'voucher.verify'),
    'valid', (select count(*) from mine where action = 'voucher.verify' and outcome = 'valid'),
    'rejected', (select count(*) from mine where outcome <> 'valid'),
    'refused', (select count(*) from mine where action = 'voucher.redeem_refused'),
    'redeemed', (select count(*) from red),
    'reasons', coalesce((select jsonb_agg(jsonb_build_object('reason', x.outcome, 'n', x.n) order by x.n desc, x.outcome)
                         from (select outcome, count(*)::int as n from mine where outcome <> 'valid' group by outcome) x), '[]'::jsonb),
    'campaigns', coalesce((
      select jsonb_agg(jsonb_build_object('campaign', c.name, 'checked', coalesce(k.n, 0), 'redeemed', coalesce(r.n, 0))
                       order by coalesce(r.n, 0) desc, coalesce(k.n, 0) desc, c.name)
      from public.voucher_campaigns c
      left join (select campaign_id, count(*)::int as n from mine where action = 'voucher.verify' group by campaign_id) k on k.campaign_id = c.id
      left join (select campaign_id, count(*)::int as n from red group by campaign_id) r on r.campaign_id = c.id
      where k.n is not null or r.n is not null), '[]'::jsonb))
  into v_out;
  return v_out;
end;
$$;

-- The branch redemptions download (Branch Manager: their branch · Super Admin): written to the Export Log.
alter table public.export_log drop constraint export_log_report_check;
alter table public.export_log add constraint export_log_report_check check (report in (
  'sales', 'classification', 'agents', 'audit', 'refunds', 'stock', 'follow_up', 'free_month', 'export_log', 'payroll', 'payslip', 'leave',
  'survey_submissions', 'survey_leads', 'surveys', 'vouchers', 'voucher_redemptions'));

create or replace function public.voucher_redemptions_log_export(p_format text, p_filters jsonb, p_rows int)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform app.require_vouchers_redeem();
  if not (coalesce(app.permission_scope('vouchers.redeem') = 'all', false) or app.has_permission('vouchers.reverse')) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_format not in ('csv', 'xlsx') or p_rows is null or p_rows < 0 or jsonb_typeof(coalesce(p_filters, '{}'::jsonb)) <> 'object' then
    raise exception 'EXPORT_INVALID';
  end if;
  insert into public.export_log (user_id, report, format, filters, row_count)
  values (auth.uid(), 'voucher_redemptions', p_format, coalesce(p_filters, '{}'::jsonb), p_rows)
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reports → Vouchers
-- ---------------------------------------------------------------------------
create or replace function app.report_allowed(p_report text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_user() and app.has_permission('reports.read') and case p_report
    when 'sales' then app.has_permission('sales.read')
    when 'classification' then app.has_permission('sales.read')
    when 'agents' then app.has_permission('sales.read')
    when 'free_month' then app.has_permission('sales.read')
    when 'refunds' then app.has_permission('sales.read')
    when 'follow_up' then app.has_permission('sales.read')
    when 'audit' then app.has_permission('audit.read')
    when 'export_log' then app.has_permission('audit.read')
    when 'stock' then coalesce(app.permission_scope('stock.read'), 'own') <> 'own'
    when 'leave' then app.permission_scope('leave.review') is not distinct from 'all'
    when 'surveys' then app.has_permission('surveys.read')
    when 'vouchers' then coalesce(app.permission_scope('vouchers.read'), 'own') <> 'own'
    else false
  end
$$;

create or replace function public.report_catalogue()
returns table (report text, can_export boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select r, app.has_permission('reports.export') and (r <> 'surveys' or app.has_permission('surveys.export'))
  from unnest(array['sales', 'classification', 'agents', 'free_month', 'refunds', 'follow_up', 'stock', 'audit', 'leave', 'surveys', 'vouchers',
                    'export_log']) r
  where app.report_allowed(r)
$$;

-- One row per card the caller may report on. Filters: campaign (then the period is not used), otherwise campaigns
-- running at some time in the period; the customer's city, the redemption branch, the agent.
-- state: unallocated · allocated · distributed · redeemed · revoked · expired (campaign ended before use).
-- sale_state (redeemed cards): open · pending · approved · missed.
create or replace function app.voucher_report_facts(p jsonb)
returns table (voucher_id uuid, campaign_id uuid, seq int, state text, agent_id uuid, city_id uuid, branch_id uuid,
               handed_out boolean, printed boolean, batches text, sale_state text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_month date := app.business_month(now());
  v_all boolean := coalesce(app.permission_scope('vouchers.read') = 'all' and app.permission_scope('reports.read') = 'all', false);
  v_campaign uuid;
  v_city uuid;
  v_branch uuid;
  v_agent uuid;
  v_from date;
  v_to date;
begin
  perform app.require_report('vouchers');
  begin
    v_campaign := nullif(p ->> 'campaign', '')::uuid;
    v_city := nullif(p ->> 'city_id', '')::uuid;
    v_branch := nullif(p ->> 'branch_id', '')::uuid;
    v_agent := nullif(p ->> 'agent_id', '')::uuid;
  exception when others then
    raise exception 'PERIOD_INVALID';
  end;
  if v_campaign is null then
    select r.from_date, r.to_date into v_from, v_to from app.report_period(p) r;
  end if;
  return query
    select v.id, c.id, v.seq,
           case when v.status in ('unallocated', 'allocated', 'distributed') and c.expiry_date < v_today then 'expired' else v.status end,
           v.agent_id, v.customer_city_id, v.redeemed_branch_id,
           v.status in ('distributed', 'redeemed'),
           coalesce(pb.printed, false), pb.batches,
           case when v.status <> 'redeemed' then null
                when ls.status = 'approved' then 'approved'
                when ls.status = 'pending_approval' then 'pending'
                when app.business_month(v.redeemed_at) < v_month then 'missed'
                else 'open' end
    from public.vouchers v
    join public.voucher_campaigns c on c.id = v.campaign_id
    left join lateral (
      select bool_or(b.status = 'printed') as printed,
             string_agg('#' || b.batch_no, ', ' order by b.batch_no) as batches
      from public.voucher_print_items i join public.voucher_print_batches b on b.id = i.batch_id
      where i.voucher_id = v.id and b.status <> 'cancelled') pb on true
    left join lateral (
      select s.status from public.voucher_sales vs join public.sales s on s.id = vs.sale_id
      where v.status = 'redeemed' and vs.voucher_id = v.id and s.status in ('pending_approval', 'approved')
      order by s.submitted_at desc limit 1) ls on true
    where (case when v_campaign is not null then c.id = v_campaign else c.start_date <= v_to and c.expiry_date >= v_from end)
      and (v_city is null or v.customer_city_id = v_city)
      and (v_branch is null or v.redeemed_branch_id = v_branch)
      and (v_agent is null or v.agent_id = v_agent)
      and (v_all or (v.agent_id is not null and app.in_scope('vouchers.read', v.agent_id) and app.in_scope('reports.read', v.agent_id)));
end;
$$;

-- Totals by campaign · agent · city · branch · batch, or one 'total' row. A card in an original batch and a reprint
-- counts under both batches; cards in no batch (and, for agent / city / branch, cards without one) come under a
-- row with no label, last.
create or replace function public.report_vouchers(p jsonb, p_group text)
returns table (label text, detail text, kind text, cards int, printed int, in_stock int, with_agents int, handed_out int,
               redeemed int, active int, expired int, revoked int, sales int, sales_approved int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_report('vouchers');
  if p_group not in ('campaign', 'agent', 'city', 'branch', 'batch', 'total') then raise exception 'PERIOD_INVALID'; end if;
  return query
    with f as (select * from app.voucher_report_facts(p)),
    g as (
      select f.*, x.k
      from f
      cross join lateral (
        select case p_group when 'campaign' then f.campaign_id when 'agent' then f.agent_id when 'city' then f.city_id
                            when 'branch' then f.branch_id end as k
        where p_group <> 'batch'
        union all
        select i.batch_id from public.voucher_print_items i join public.voucher_print_batches b on b.id = i.batch_id
        where p_group = 'batch' and i.voucher_id = f.voucher_id and b.status <> 'cancelled'
        union all
        select null::uuid where p_group = 'batch' and f.batches is null) x
    ),
    a as (
      select g.k,
             count(*)::int as cards,
             (count(*) filter (where g.printed))::int as printed,
             (count(*) filter (where g.state = 'unallocated'))::int as in_stock,
             (count(*) filter (where g.state = 'allocated'))::int as with_agents,
             (count(*) filter (where g.handed_out))::int as handed_out,
             (count(*) filter (where g.state = 'redeemed'))::int as redeemed,
             (count(*) filter (where g.state = 'distributed'))::int as active,
             (count(*) filter (where g.state = 'expired'))::int as expired,
             (count(*) filter (where g.state = 'revoked'))::int as revoked,
             (count(*) filter (where g.sale_state in ('pending', 'approved')))::int as sales,
             (count(*) filter (where g.sale_state = 'approved'))::int as sales_approved
      from g group by g.k
    )
    select case p_group when 'campaign' then c.name when 'agent' then u.full_name when 'city' then ci.name
                        when 'branch' then br.name when 'batch' then '#' || pb.batch_no end,
           case p_group when 'campaign' then to_char(c.start_date, 'FMDD Mon YYYY') || ' – ' || to_char(c.expiry_date, 'FMDD Mon YYYY')
                        when 'agent' then tm.name when 'branch' then bc.name when 'batch' then pc.name end,
           case when p_group = 'batch' then pb.kind end,
           a.cards, a.printed, a.in_stock, a.with_agents, a.handed_out, a.redeemed, a.active, a.expired, a.revoked, a.sales, a.sales_approved
    from a
    left join public.voucher_campaigns c on p_group = 'campaign' and c.id = a.k
    left join public.user_profiles u on p_group = 'agent' and u.id = a.k
    left join lateral (select t.name from public.team_members m join public.teams t on t.id = m.team_id
                       where p_group = 'agent' and m.user_id = a.k order by t.name limit 1) tm on true
    left join public.cities ci on p_group = 'city' and ci.id = a.k
    left join public.branches br on p_group = 'branch' and br.id = a.k
    left join public.cities bc on bc.id = br.city_id
    left join public.voucher_print_batches pb on p_group = 'batch' and pb.id = a.k
    left join public.voucher_campaigns pc on pc.id = pb.campaign_id
    where p_group <> 'total' or a.k is null
    order by (a.k is null and p_group <> 'total'), c.start_date desc nulls last, pb.batch_no nulls last, 1;
end;
$$;

-- One row per card. Phone in full for a caller who may read every customer (or this one); otherwise 063 ••• 3456.
create or replace function public.report_voucher_cards(p jsonb)
returns table (code text, seq int, campaign text, offer text, state text, agent text, team text, customer_name text, phone text,
               city text, allocated_at timestamptz, distributed_at timestamptz, batches text, printed boolean, redeemed_at timestamptz,
               branch text, redeemed_by text, sale_state text, revoked_at timestamptz, revoke_reason text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_full boolean := coalesce(app.permission_scope('customers.read') = 'all', false);
begin
  perform app.require_report('vouchers');
  return query
    select v.code, v.seq, c.name, t.name, f.state, u.full_name, tm.name, v.customer_name,
           case when v.customer_phone is null then null
                when v_full or (v.customer_id is not null and app.can_read_customer(v.customer_id)) then v.customer_phone
                else app.voucher_phone_masked(v.customer_phone) end,
           ci.name, v.allocated_at, v.distributed_at, f.batches, f.printed, v.redeemed_at, br.name, rp.full_name, f.sale_state,
           v.revoked_at, v.revoke_reason
    from app.voucher_report_facts(p) f
    join public.vouchers v on v.id = f.voucher_id
    join public.voucher_campaigns c on c.id = v.campaign_id
    join public.voucher_types t on t.id = c.voucher_type_id
    left join public.user_profiles u on u.id = v.agent_id
    left join lateral (select tt.name from public.team_members m join public.teams tt on tt.id = m.team_id
                       where m.user_id = v.agent_id order by tt.name limit 1) tm on true
    left join public.cities ci on ci.id = v.customer_city_id
    left join public.branches br on br.id = v.redeemed_branch_id
    left join public.user_profiles rp on rp.id = v.redeemed_by
    order by c.start_date desc, c.name, v.seq;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on function app.voucher_report_facts(jsonb) from public, anon;
revoke execute on function public.voucher_campaign_dashboard(uuid), public.voucher_campaign_cities(uuid), public.voucher_campaign_batches(uuid),
  public.voucher_campaign_agent_sales(uuid), public.voucher_branch_dashboard(date, date, uuid),
  public.voucher_redemptions_log_export(text, jsonb, int), public.report_vouchers(jsonb, text), public.report_voucher_cards(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.voucher_campaign_dashboard(uuid), public.voucher_campaign_cities(uuid), public.voucher_campaign_batches(uuid),
  public.voucher_campaign_agent_sales(uuid), public.voucher_branch_dashboard(date, date, uuid),
  public.voucher_redemptions_log_export(text, jsonb, int), public.report_vouchers(jsonb, text), public.report_voucher_cards(jsonb)
  to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261224090000', 'voucher_reports');

commit;

select 'Applied 20261224090000_voucher_reports successfully' as result;
