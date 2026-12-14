-- =====================================================================================
-- Sogasho Outdoor — database change 20261231100000_whatsapp_audience_field_case
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261231100000_whatsapp_audience_field_case.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261231100000') then
    raise exception 'Already applied: 20261231100000_whatsapp_audience_field_case. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261231090000') then
    raise exception 'Apply 20261231090000_whatsapp_audiences first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- WhatsApp W3 fix — survey phone question in any letter case (found in the W3 browser check, 14 Dec 2026; T-65).
--  * Kobo question names keep the form's capitals (e.g. "group_x/Contact_Number"). The survey dashboards match them
--    case-insensitively (src/lib/kobo-model.ts roleOf); the audience safety check matched lower case only, so a survey
--    whose phone question had capitals could not be used. The check now reads the question name the same way the
--    dashboards do: last part of the path, lower case, any run of other characters as "_".
--  * Only the check changes; the Kobo sync and raw answers are still only read.

create or replace function app.whatsapp_field_name(p_path text)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(regexp_replace(lower(regexp_replace(coalesce(p_path, ''), '^.*/', '')), '[^a-z0-9]+', '_', 'g'), '_')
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
    if v_phone_path is null or app.whatsapp_field_name(v_phone_path) !~ '^(contact_number|phone_number|phone|mobile_number)$'
       or (v_name_path is not null and app.whatsapp_field_name(v_name_path) !~ '^(full_name|customer_name|respondent_name)$') then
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

revoke all on function app.whatsapp_field_name(text), app.whatsapp_audience_candidates(text, jsonb) from public, anon;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261231100000', 'whatsapp_audience_field_case');

commit;

select 'Applied 20261231100000_whatsapp_audience_field_case successfully' as result;
