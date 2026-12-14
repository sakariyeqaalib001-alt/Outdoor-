-- =====================================================================================
-- Sogasho Outdoor — database change 20261231090000_whatsapp_audiences
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261231090000_whatsapp_audiences.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261231090000') then
    raise exception 'Already applied: 20261231090000_whatsapp_audiences. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261230090000') then
    raise exception 'Apply 20261230090000_whatsapp_templates first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- WhatsApp Customer Engagement W3 — audiences (owner "Agree, build W3", 14 Dec 2026; D-60, T-65).
--  * Four groups worked out fresh from the system's own data (nothing copied): Expired customers, Survey respondents
--    (one survey at a time; read only — the Kobo sync and raw answers are not touched), Leads, Voucher holders.
--  * Every audience shows who can be messaged and who is left out and why: no valid WhatsApp number · opted out ·
--    did not agree / not asked (the strict consent rule, answer a) · the same number twice (one message).
--  * Saved audiences (WHATSAPP → Audiences, answer b): a name, a group and simple "all of these" filters (answer c).
--    Never deleted; switched off instead. Marketing Manager and Super Admin.
--  * Consent from the Follow-up Team (answer a): "Agreed to receive WhatsApp messages" on the follow-up form, for the
--    customer's current phone.

-- ---------------------------------------------------------------------------
-- Permission
-- ---------------------------------------------------------------------------
insert into public.permissions (key, module, description, sort_order) values
  ('whatsapp.audiences', 'whatsapp', 'Build and save WhatsApp audiences (who a campaign goes to)', 194)
on conflict (key) do nothing;

insert into public.role_permissions (role_key, permission_key, scope) values
  ('super_admin',       'whatsapp.audiences', 'all'),
  ('marketing_manager', 'whatsapp.audiences', 'all')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Consent from follow-up calls
-- ---------------------------------------------------------------------------
alter table public.whatsapp_consents drop constraint whatsapp_consents_source_type_check;
alter table public.whatsapp_consents add constraint whatsapp_consents_source_type_check
  check (source_type in ('sale', 'lead', 'voucher', 'follow_up'));

create or replace function public.whatsapp_consent_record(p_source text, p_id uuid, p_agreed boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text;
  v_last boolean;
begin
  if not app.is_active_user() or p_agreed is null then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_source = 'sale' then
    select ci.value into v_phone
    from public.sales s join public.customer_identifiers ci on ci.customer_id = s.customer_id and ci.kind = 'phone' and ci.is_current
    where s.id = p_id and s.agent_id = auth.uid();
  elsif p_source = 'lead' then
    select l.phone into v_phone from public.leads l
    where l.id = p_id and app.has_permission('leads.update') and app.in_scope('leads.update', l.agent_id);
  elsif p_source = 'voucher' then
    select v.customer_phone into v_phone from public.vouchers v
    where v.id = p_id and v.agent_id = auth.uid() and v.status in ('distributed', 'redeemed');
  elsif p_source = 'follow_up' then
    select ci.value into v_phone
    from public.follow_ups f join public.customer_identifiers ci on ci.customer_id = f.customer_id and ci.kind = 'phone' and ci.is_current
    where f.id = p_id and app.has_permission('followup.update') and app.in_scope('followup.update', f.agent_id);
  end if;
  if v_phone is null then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;

  if p_source in ('sale', 'voucher') then
    if exists (select 1 from public.whatsapp_consents where source_type = p_source and source_id = p_id and phone = v_phone) then
      return false;
    end if;
  else
    -- Leads and follow-ups: a new row only when the answer changes (never a "no" for someone never asked).
    select c.agreed into v_last from public.whatsapp_consents c
    where c.source_type = p_source and c.source_id = p_id and c.phone = v_phone order by c.recorded_at desc limit 1;
    if v_last is not distinct from p_agreed then return false; end if;
    if v_last is null and not p_agreed then return false; end if;
  end if;
  insert into public.whatsapp_consents (phone, agreed, source_type, source_id, recorded_by)
  values (v_phone, p_agreed, p_source, p_id, auth.uid());
  return true;
end;
$$;

-- Who may see a record's answer (its page or list): the record's own read rules.
create or replace function app.whatsapp_consent_visible(p_source text, p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_user() and coalesce(case p_source
    when 'sale' then (select app.in_scope('sales.read', s.agent_id) from public.sales s where s.id = p_id)
    when 'lead' then (select app.lead_visible(l.agent_id, l.branch_id) from public.leads l where l.id = p_id)
    when 'voucher' then (select v.agent_id = auth.uid() or coalesce(app.permission_scope('vouchers.read'), 'own') <> 'own'
                         from public.vouchers v where v.id = p_id)
    when 'follow_up' then (select app.has_permission('followup.read') from public.follow_ups f where f.id = p_id)
  end, false)
$$;

create or replace function public.whatsapp_consent_get(p_source text, p_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out boolean;
begin
  if not app.is_active_user() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if not app.whatsapp_consent_visible(p_source, p_id) then return null; end if;
  select c.agreed into v_out from public.whatsapp_consents c
  where c.source_type = p_source and c.source_id = p_id order by c.recorded_at desc limit 1;
  return v_out;
end;
$$;

create or replace function public.whatsapp_consents_for(p_source text, p_ids uuid[])
returns table (source_id uuid, agreed boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct on (c.source_id) c.source_id, c.agreed
  from public.whatsapp_consents c
  where c.source_type = p_source and c.source_id = any (coalesce(p_ids, '{}')) and app.whatsapp_consent_visible(p_source, c.source_id)
  order by c.source_id, c.recorded_at desc
$$;

-- ---------------------------------------------------------------------------
-- Saved audiences
-- ---------------------------------------------------------------------------
create table public.whatsapp_audiences (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(btrim(name)) between 3 and 120),
  audience    text not null check (audience in ('expired', 'survey', 'lead', 'voucher')),
  filters     jsonb not null default '{}'::jsonb check (jsonb_typeof(filters) = 'object'),
  is_active   boolean not null default true,
  created_by  uuid not null references public.user_profiles (id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);
comment on table public.whatsapp_audiences is
  'Saved WhatsApp audiences (W3, D-60): a group and its filters — the people are worked out fresh each time, never copied. Never deleted.';
create trigger whatsapp_audiences_touch before update on public.whatsapp_audiences for each row execute function app.touch_updated();
create trigger whatsapp_audiences_no_delete before delete on public.whatsapp_audiences for each row execute function app.prevent_change();
alter table public.whatsapp_audiences enable row level security;
revoke all on public.whatsapp_audiences from public, anon, authenticated;
grant select on public.whatsapp_audiences to authenticated;
create policy whatsapp_audiences_read on public.whatsapp_audiences for select to authenticated
  using (app.is_active_user() and app.has_permission('whatsapp.audiences'));
select app.enable_change_log('public.whatsapp_audiences');

-- ---------------------------------------------------------------------------
-- The people of an audience
-- ---------------------------------------------------------------------------
-- Any written Somali mobile number → +2526XXXXXXXX (null when it is not one).
create or replace function app.whatsapp_e164(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when app.survey_phone(p) is not null then '+252' || substr(app.survey_phone(p), 2) end
$$;

create or replace function app.whatsapp_uuid(p jsonb, p_key text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  return nullif(p ->> p_key, '')::uuid;
exception when others then
  raise exception 'WA_AUDIENCE_FILTER';
end;
$$;

create or replace function app.whatsapp_int(p jsonb, p_key text)
returns int
language plpgsql
immutable
set search_path = ''
as $$
begin
  return nullif(p ->> p_key, '')::int;
exception when others then
  raise exception 'WA_AUDIENCE_FILTER';
end;
$$;

create or replace function app.whatsapp_date(p jsonb, p_key text)
returns date
language plpgsql
immutable
set search_path = ''
as $$
begin
  return nullif(p ->> p_key, '')::date;
exception when others then
  raise exception 'WA_AUDIENCE_FILTER';
end;
$$;

-- Everyone a group's filters pick, before any exclusion. vars: the template variables this person fills in (support
-- contact is added when sending). detail: one short line for the sample.
create or replace function app.whatsapp_audience_candidates(p_audience text, p jsonb)
returns table (source_type text, source_id uuid, phone text, full_name text, vars jsonb, detail text, sort_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_city uuid := app.whatsapp_uuid(p, 'city_id');
  v_branch uuid := app.whatsapp_uuid(p, 'branch_id');
  v_product uuid := app.whatsapp_uuid(p, 'product_id');
  v_agent uuid := app.whatsapp_uuid(p, 'agent_id');
  v_district uuid := app.whatsapp_uuid(p, 'district_id');
  v_campaign uuid := app.whatsapp_uuid(p, 'campaign_id');
  v_days_min int := app.whatsapp_int(p, 'days_min');
  v_days_max int := app.whatsapp_int(p, 'days_max');
  v_within int := app.whatsapp_int(p, 'expires_within');
  v_from date := app.whatsapp_date(p, 'from');
  v_to date := app.whatsapp_date(p, 'to');
  v_type text := nullif(p ->> 'customer_type', '');
  v_reason text := nullif(p ->> 'reason', '');
  v_status text := nullif(p ->> 'status', '');
  v_service text := nullif(p ->> 'service', '');
  v_crm text := nullif(p ->> 'crm', '');
  v_project text := nullif(p ->> 'project', '');
  v_phone_path text := nullif(p ->> 'phone_path', '');
  v_name_path text := nullif(p ->> 'name_path', '');
begin
  if v_type is not null and v_type not in ('new', 'retention') then raise exception 'WA_AUDIENCE_FILTER'; end if;
  if v_reason is not null and v_reason not in ('follow_up', 'estimated') then raise exception 'WA_AUDIENCE_FILTER'; end if;
  if v_status is not null and v_status not in ('hot', 'potential', 'cold') then raise exception 'WA_AUDIENCE_FILTER'; end if;
  if v_service is not null and v_service <> 'other' then perform app.whatsapp_uuid(p, 'service'); end if;
  if v_crm is not null and v_crm not in ('verified_active', 'verified_expired', 'not_found', 'pending') then raise exception 'WA_AUDIENCE_FILTER'; end if;

  if p_audience = 'expired' then
    return query
      with last_sale as (
        select distinct on (s.customer_id) s.* from public.sales s where s.status = 'approved' order by s.customer_id, s.approved_at desc
      ),
      facts as (
        select ls.*, ((ls.approved_at at time zone 'Africa/Mogadishu')::date + make_interval(months => ls.months_paid))::date as paid_until,
               coalesce((select f.outcome = 'expire' and f.sale_id = ls.id from public.follow_ups f
                         where f.customer_id = ls.customer_id and f.outcome is not null
                         order by f.due_month desc, f.completed_at desc limit 1), false) as fu_expire
        from last_sale ls
        where not exists (select 1 from public.sales q where q.customer_id = ls.customer_id and q.status = 'pending_approval')
      )
      select 'customer'::text, x.customer_id, app.whatsapp_e164(ci.value), c.full_name,
             jsonb_build_object('customer_name', c.full_name, 'city', ct.name, 'branch_name', br.name, 'product_name', pr.code,
                                'expiry_date', to_char(x.paid_until, 'DD/MM/YYYY')),
             pr.code || ' · ' || to_char(x.paid_until, 'DD/MM/YYYY') || case when x.fu_expire then ' · Follow-up Expire' else ' · estimated' end,
             x.approved_at
      from facts x
      join public.customers c on c.id = x.customer_id
      join public.cities ct on ct.id = x.city_id
      join public.branches br on br.id = x.branch_id
      join public.products pr on pr.id = x.product_id
      left join public.customer_identifiers ci on ci.customer_id = x.customer_id and ci.kind = 'phone' and ci.is_current
      where (x.fu_expire or x.paid_until < v_today)
        and (v_reason is null or (v_reason = 'follow_up' and x.fu_expire) or (v_reason = 'estimated' and not x.fu_expire and x.paid_until < v_today))
        and (v_city is null or x.city_id = v_city)
        and (v_branch is null or x.branch_id = v_branch)
        and (v_product is null or x.product_id = v_product)
        and (v_type is null or x.customer_type = v_type)
        and (v_days_min is null or v_today - x.paid_until >= v_days_min)
        and (v_days_max is null or v_today - x.paid_until <= v_days_max);

  elsif p_audience = 'survey' then
    if v_project is null or not exists (select 1 from public.survey_projects where key = v_project) then raise exception 'WA_AUDIENCE_SURVEY'; end if;
    -- Only a phone / name question may be read as the phone / name (the same field names as the survey dashboards).
    if v_phone_path is null or v_phone_path !~ '(^|/)(contact_number|phone_number|phone|mobile_number)$'
       or (v_name_path is not null and v_name_path !~ '(^|/)(full_name|customer_name|respondent_name)$') then
      raise exception 'WA_AUDIENCE_SURVEY';
    end if;
    return query
      select 'survey'::text, s.id, app.whatsapp_e164(s.data ->> v_phone_path),
             coalesce(nullif(btrim(s.data ->> v_name_path), ''), '—'),
             jsonb_build_object('customer_name', coalesce(nullif(btrim(s.data ->> v_name_path), ''), ''), 'city', ct.name, 'survey_project', sp.name),
             sp.name || ' · ' || to_char(app.survey_day(s.submitted_at), 'DD/MM/YYYY'),
             s.submitted_at
      from public.survey_submissions s
      join public.survey_projects sp on sp.key = s.project_key
      left join public.cities ct on ct.id = sp.city_id
      left join public.survey_verifications sv on sv.submission_id = s.id
      where s.project_key = v_project
        and app.survey_match(s, jsonb_build_object('from', v_from, 'to', v_to, 'filters', coalesce(p -> 'filters', '[]'::jsonb),
                                                   'either', coalesce(p -> 'either', '[]'::jsonb)))
        and (v_crm is null or (v_crm = 'pending' and sv.crm_status is null) or sv.crm_status = v_crm);

  elsif p_audience = 'lead' then
    return query
      select 'lead'::text, l.id, l.phone, l.full_name,
             jsonb_build_object('customer_name', l.full_name, 'agent_name', u.full_name, 'city', ct.name, 'branch_name', br.name,
                                'product_name', coalesce(pr.code, l.service_other)),
             app.lead_number(l.lead_no) || ' · ' || initcap(l.status) || ' · ' || coalesce(pr.code, l.service_other),
             l.created_at
      from public.leads l
      join public.user_profiles u on u.id = l.agent_id
      join public.cities ct on ct.id = l.city_id
      join public.branches br on br.id = l.branch_id
      left join public.products pr on pr.id = l.product_id
      where (l.outcome = 'open' or (l.outcome = 'lost' and coalesce((p ->> 'include_lost')::boolean, false)))
        and (v_agent is null or l.agent_id = v_agent)
        and (v_city is null or l.city_id = v_city)
        and (v_branch is null or l.branch_id = v_branch)
        and (v_district is null or l.district_id = v_district)
        and (v_status is null or l.status = v_status)
        and (v_service is null or (v_service = 'other' and l.product_id is null) or l.product_id::text = v_service)
        and (v_from is null or (l.created_at at time zone 'Africa/Mogadishu')::date >= v_from)
        and (v_to is null or (l.created_at at time zone 'Africa/Mogadishu')::date <= v_to)
        and (not coalesce((p ->> 'overdue_only')::boolean, false) or (l.outcome = 'open' and l.next_follow_up < v_today));

  elsif p_audience = 'voucher' then
    return query
      select 'voucher'::text, v.id, v.customer_phone, v.customer_name,
             jsonb_build_object('customer_name', v.customer_name, 'voucher_code', v.code, 'campaign_name', c.name, 'offer_description', vt.name,
                                'voucher_expiry_date', to_char(c.expiry_date, 'DD/MM/YYYY'), 'city', ct.name,
                                'branch_name', case when c.all_branches then 'any SOGASHO branch'
                                                    else (select string_agg(b.name, ', ' order by b.name) from public.voucher_campaign_branches cb
                                                          join public.branches b on b.id = cb.branch_id where cb.campaign_id = c.id) end),
             v.code || ' · ' || c.name || ' · until ' || to_char(c.expiry_date, 'DD/MM/YYYY'),
             v.distributed_at
      from public.vouchers v
      join public.voucher_campaigns c on c.id = v.campaign_id
      join public.voucher_types vt on vt.id = c.voucher_type_id
      left join public.cities ct on ct.id = v.customer_city_id
      where v.status = 'distributed' and c.start_date <= v_today and c.expiry_date >= v_today
        and (v_campaign is null or v.campaign_id = v_campaign)
        and (v_agent is null or v.agent_id = v_agent)
        and (v_city is null or v.customer_city_id = v_city)
        and (v_within is null or c.expiry_date - v_today <= v_within);
  else
    raise exception 'WA_AUDIENCE_GROUP';
  end if;
end;
$$;

-- Each candidate with the reason it is left out (null = it can be messaged). A number left out for consent or opt-out
-- is left out everywhere; among the rest, the same number twice gets one message (the newest record).
create or replace function app.whatsapp_audience_rows(p_audience text, p jsonb)
returns table (source_type text, source_id uuid, phone text, full_name text, vars jsonb, detail text, excluded text)
language sql
stable
security definer
set search_path = ''
as $$
  with c as (
    select x.*, case when x.phone is null or x.phone !~ '^\+2526[0-9]{8}$' then null else app.whatsapp_consent_state(x.phone) end as state
    from app.whatsapp_audience_candidates(p_audience, p) x
  ),
  r as (
    select c.*, case
             when c.state is null then 'no_number'
             when c.state = 'opted_out' then 'opted_out'
             when c.state <> 'agreed' then 'not_agreed'
           end as reason
    from c
  )
  select r.source_type, r.source_id, r.phone, r.full_name, r.vars, r.detail,
         coalesce(r.reason, case when row_number() over (partition by r.phone, r.reason is null order by r.sort_at desc nulls last, r.source_id) > 1
                                 then 'duplicate' end)
  from r
$$;

-- The Audiences page: counts, the reasons and the first 10 people who would be messaged.
create or replace function public.whatsapp_audience_preview(p_audience text, p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  perform app.require_whatsapp('whatsapp.audiences');
  if jsonb_typeof(coalesce(p, '{}'::jsonb)) <> 'object' then raise exception 'WA_AUDIENCE_FILTER'; end if;
  with r as (select * from app.whatsapp_audience_rows(p_audience, coalesce(p, '{}'::jsonb)))
  select jsonb_build_object(
    'total', (select count(*) from r),
    'eligible', (select count(*) from r where excluded is null),
    'excluded', jsonb_build_object(
      'no_number', (select count(*) from r where excluded = 'no_number'),
      'opted_out', (select count(*) from r where excluded = 'opted_out'),
      'not_agreed', (select count(*) from r where excluded = 'not_agreed'),
      'duplicate', (select count(*) from r where excluded = 'duplicate')),
    'sample', coalesce((select jsonb_agg(jsonb_build_object('name', x.full_name, 'phone', x.phone, 'detail', x.detail) order by x.full_name)
                        from (select * from r where excluded is null order by full_name limit 10) x), '[]'::jsonb))
  into v_out;
  return v_out;
end;
$$;

create or replace function public.whatsapp_audience_save(p_id uuid, p_name text, p_audience text, p_filters jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform app.require_whatsapp('whatsapp.audiences');
  if length(btrim(coalesce(p_name, ''))) not between 3 and 120 then raise exception 'WA_AUDIENCE_NAME'; end if;
  if p_audience is null or p_audience not in ('expired', 'survey', 'lead', 'voucher') then raise exception 'WA_AUDIENCE_GROUP'; end if;
  if jsonb_typeof(coalesce(p_filters, '{}'::jsonb)) <> 'object' then raise exception 'WA_AUDIENCE_FILTER'; end if;
  perform 1 from app.whatsapp_audience_candidates(p_audience, coalesce(p_filters, '{}'::jsonb)) limit 1;   -- checks the filters
  if p_id is null then
    insert into public.whatsapp_audiences (name, audience, filters, created_by)
    values (btrim(p_name), p_audience, coalesce(p_filters, '{}'::jsonb), auth.uid())
    returning id into v_id;
    perform app.log_activity('whatsapp.audience_saved', 'whatsapp_audiences', v_id, jsonb_build_object('audience', p_audience));
    return v_id;
  end if;
  update public.whatsapp_audiences set name = btrim(p_name), audience = p_audience, filters = coalesce(p_filters, '{}'::jsonb), updated_by = auth.uid()
   where id = p_id;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
  return p_id;
end;
$$;

create or replace function public.whatsapp_audience_set_active(p_id uuid, p_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_whatsapp('whatsapp.audiences');
  update public.whatsapp_audiences set is_active = p_active, updated_by = auth.uid() where id = p_id;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
end;
$$;

-- Lists for the filters that Marketing cannot read directly (survey names, voucher campaigns, agents with leads).
create or replace function public.whatsapp_audience_options()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_whatsapp('whatsapp.audiences');
  return jsonb_build_object(
    'surveys', coalesce((select jsonb_agg(jsonb_build_object('key', s.key, 'name', s.name) order by s.sort_order) from public.survey_projects s), '[]'::jsonb),
    'campaigns', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.start_date desc)
                           from public.voucher_campaigns c where c.expiry_date >= (now() at time zone 'Africa/Mogadishu')::date), '[]'::jsonb),
    'agents', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.full_name) order by u.full_name)
                        from public.user_profiles u
                        where exists (select 1 from public.leads l where l.agent_id = u.id)
                           or exists (select 1 from public.vouchers v where v.agent_id = u.id and v.status = 'distributed')), '[]'::jsonb));
end;
$$;

-- The survey's form versions (questions and choices only, no answers) so the app can find each survey's phone / name
-- questions and answer choices, as the survey dashboards do. Marketing has no survey access otherwise.
create or replace function public.whatsapp_survey_forms(p_project text)
returns table (version_uid text, content jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_whatsapp('whatsapp.audiences');
  return query
    select f.version_uid, f.content from public.survey_form_versions f where f.project_key = p_project
    order by f.deployed_at desc nulls last, f.fetched_at desc;
end;
$$;

revoke all on function app.whatsapp_consent_visible(text, uuid), app.whatsapp_e164(text), app.whatsapp_uuid(jsonb, text), app.whatsapp_int(jsonb, text),
  app.whatsapp_date(jsonb, text), app.whatsapp_audience_candidates(text, jsonb), app.whatsapp_audience_rows(text, jsonb) from public, anon;
revoke execute on function public.whatsapp_audience_preview(text, jsonb), public.whatsapp_audience_save(uuid, text, text, jsonb),
  public.whatsapp_audience_set_active(uuid, boolean), public.whatsapp_audience_options(), public.whatsapp_survey_forms(text)
  from public, anon, authenticated, service_role;
grant execute on function public.whatsapp_audience_preview(text, jsonb), public.whatsapp_audience_save(uuid, text, text, jsonb),
  public.whatsapp_audience_set_active(uuid, boolean), public.whatsapp_audience_options(), public.whatsapp_survey_forms(text)
  to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261231090000', 'whatsapp_audiences');

commit;

select 'Applied 20261231090000_whatsapp_audiences successfully' as result;
