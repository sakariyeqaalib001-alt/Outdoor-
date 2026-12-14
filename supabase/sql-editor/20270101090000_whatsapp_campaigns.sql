-- =====================================================================================
-- Sogasho Outdoor — database change 20270101090000_whatsapp_campaigns
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20270101090000_whatsapp_campaigns.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20270101090000') then
    raise exception 'Already applied: 20270101090000_whatsapp_campaigns. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261231100000') then
    raise exception 'Apply 20261231100000_whatsapp_audience_field_case first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- WhatsApp Customer Engagement W4 — campaigns (owner "Agree, build W4", 14 Dec 2026; D-60, T-66).
--  * A campaign = a saved audience + a template of the same group + when to send. Draft → Waiting for approval →
--    Approved (scheduled) or Rejected (back to the creator), or Cancelled. Nothing is sent in W4 (sending is W5).
--  * Only the Marketing Manager and Super Admin create campaigns; nobody approves (or rejects) a campaign they created
--    or submitted. Once submitted a campaign is locked: a change is Reject → fix, or Duplicate.
--  * Answer 1: any template of the group that Meta has not rejected (and that is not switched off) can be used; W5 sends
--    only once Meta has approved it. Answer 2: the recipient list is fixed when the campaign is approved (and checked
--    again before each message in W5). Answer 3: a number messaged by another campaign in the last 7 days is left out
--    ("Messaged recently"). Answer 4: a chosen time must be 08:00–20:00 East Africa Time. Answer 5: a person whose
--    message would have a blank is left out ("Missing details"). Answer 6: in-app notifications.

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
insert into public.permissions (key, module, description, sort_order) values
  ('whatsapp.campaigns',         'whatsapp', 'Prepare WhatsApp campaigns and submit them for approval', 195),
  ('whatsapp.campaigns_approve', 'whatsapp', 'Approve or reject WhatsApp campaigns prepared by someone else', 196)
on conflict (key) do nothing;

insert into public.role_permissions (role_key, permission_key, scope) values
  ('super_admin',       'whatsapp.campaigns',         'all'),
  ('super_admin',       'whatsapp.campaigns_approve', 'all'),
  ('marketing_manager', 'whatsapp.campaigns',         'all'),
  ('marketing_manager', 'whatsapp.campaigns_approve', 'all')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.whatsapp_campaigns (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (length(btrim(name)) between 3 and 120),
  audience_id    uuid not null references public.whatsapp_audiences (id),
  audience       text not null check (audience in ('expired', 'survey', 'lead', 'voucher')),
  filters        jsonb not null default '{}'::jsonb check (jsonb_typeof(filters) = 'object'),
  template_id    uuid not null references public.whatsapp_templates (id),
  send_at        timestamptz,
  status         text not null default 'draft' check (status in ('draft', 'pending', 'approved', 'rejected', 'cancelled')),
  eligible_count int check (eligible_count is null or eligible_count >= 0),
  excluded       jsonb check (excluded is null or jsonb_typeof(excluded) = 'object'),
  submitted_at   timestamptz,
  submitted_by   uuid references public.user_profiles (id),
  decided_at     timestamptz,
  decided_by     uuid references public.user_profiles (id),
  reject_reason  text check (reject_reason is null or length(reject_reason) between 3 and 300),
  cancelled_at   timestamptz,
  cancelled_by   uuid references public.user_profiles (id),
  cancel_reason  text check (cancel_reason is null or length(cancel_reason) between 3 and 300),
  copied_from    uuid references public.whatsapp_campaigns (id),
  created_by     uuid not null references public.user_profiles (id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  updated_by     uuid,
  constraint whatsapp_campaigns_approved check (status <> 'approved' or (decided_at is not null and eligible_count is not null)),
  constraint whatsapp_campaigns_rejected check (status <> 'rejected' or reject_reason is not null),
  constraint whatsapp_campaigns_cancelled check ((status = 'cancelled') = (cancelled_at is not null))
);
comment on table public.whatsapp_campaigns is
  'WhatsApp campaigns (W4, D-60): an audience, a template and when to send, approved by someone else. Never deleted; locked once submitted.';
create index whatsapp_campaigns_list_idx on public.whatsapp_campaigns (status, updated_at desc);
create trigger whatsapp_campaigns_touch before update on public.whatsapp_campaigns for each row execute function app.touch_updated();
create trigger whatsapp_campaigns_no_delete before delete on public.whatsapp_campaigns for each row execute function app.prevent_change();

create table public.whatsapp_campaign_events (
  id          uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.whatsapp_campaigns (id),
  action      text not null check (action in ('created', 'edited', 'submitted', 'approved', 'rejected', 'cancelled', 'duplicated')),
  details     jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  actor_id    uuid references public.user_profiles (id),
  occurred_at timestamptz not null default now()
);
comment on table public.whatsapp_campaign_events is 'History of each WhatsApp campaign (W4): created, edited, submitted, approved, rejected, cancelled. Append-only.';
create index whatsapp_campaign_events_idx on public.whatsapp_campaign_events (campaign_id, occurred_at);
create trigger whatsapp_campaign_events_append_only before update or delete on public.whatsapp_campaign_events for each row execute function app.prevent_change();
create trigger whatsapp_campaign_events_no_truncate before truncate on public.whatsapp_campaign_events for each statement execute function app.prevent_change();

-- The people of an approved campaign, fixed at approval: who will be messaged (excluded null) and who was left out and
-- why. W5 adds the sending statuses; sent_at feeds the 7-day rest period.
create table public.whatsapp_campaign_recipients (
  id          uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.whatsapp_campaigns (id),
  source_type text not null check (source_type in ('customer', 'survey', 'lead', 'voucher')),
  source_id   uuid not null,
  phone       text check (phone is null or phone ~ '^\+[0-9]{8,15}$'),
  full_name   text not null,
  vars        jsonb not null default '{}'::jsonb check (jsonb_typeof(vars) = 'object'),
  detail      text,
  excluded    text check (excluded is null or excluded in ('no_number', 'opted_out', 'not_agreed', 'recent', 'missing', 'duplicate')),
  status      text not null check (status in ('pending', 'left_out', 'cancelled')),
  sent_at     timestamptz,
  created_at  timestamptz not null default now(),
  constraint whatsapp_campaign_recipients_status check ((excluded is null) = (status <> 'left_out')),
  constraint whatsapp_campaign_recipients_phone check (excluded is not null or phone ~ '^\+2526[0-9]{8}$')
);
comment on table public.whatsapp_campaign_recipients is
  'Who an approved WhatsApp campaign goes to (W4, fixed at approval) and who was left out and why. Never deleted.';
create unique index whatsapp_campaign_recipients_once on public.whatsapp_campaign_recipients (campaign_id, phone) where excluded is null;
create index whatsapp_campaign_recipients_list_idx on public.whatsapp_campaign_recipients (campaign_id, excluded, full_name);
create index whatsapp_campaign_recipients_recent_idx on public.whatsapp_campaign_recipients (phone, sent_at) where sent_at is not null;
create trigger whatsapp_campaign_recipients_no_delete before delete on public.whatsapp_campaign_recipients for each row execute function app.prevent_change();

alter table public.whatsapp_campaigns enable row level security;
alter table public.whatsapp_campaign_events enable row level security;
alter table public.whatsapp_campaign_recipients enable row level security;
revoke all on public.whatsapp_campaigns, public.whatsapp_campaign_events, public.whatsapp_campaign_recipients from public, anon, authenticated;
grant select on public.whatsapp_campaigns, public.whatsapp_campaign_events, public.whatsapp_campaign_recipients to authenticated;
create policy whatsapp_campaigns_read on public.whatsapp_campaigns for select to authenticated
  using (app.is_active_user() and (app.has_permission('whatsapp.campaigns') or app.has_permission('whatsapp.campaigns_approve')));
create policy whatsapp_campaign_events_read on public.whatsapp_campaign_events for select to authenticated
  using (app.is_active_user() and (app.has_permission('whatsapp.campaigns') or app.has_permission('whatsapp.campaigns_approve')));
create policy whatsapp_campaign_recipients_read on public.whatsapp_campaign_recipients for select to authenticated
  using (app.is_active_user() and (app.has_permission('whatsapp.campaigns') or app.has_permission('whatsapp.campaigns_approve')));
select app.enable_change_log('public.whatsapp_campaigns');
select app.enable_change_log('public.whatsapp_campaign_events');
select app.enable_change_log('public.whatsapp_campaign_recipients');

-- In-app notifications for campaigns (answer 6).
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('sale_pending', 'sale_approved',
  'sale_rejected', 'switch_pending', 'switch_approved', 'switch_rejected', 'stock_to_accept', 'audit_alert', 'audit_case_assigned',
  'refund_pending', 'refund_approved', 'refund_rejected', 'refund_return',
  'leave_pending', 'leave_approved', 'leave_rejected', 'leave_cancelled', 'voucher_redeemed',
  'lead_follow_up_due', 'lead_converted', 'lead_assigned',
  'wa_campaign_pending', 'wa_campaign_approved', 'wa_campaign_rejected'));
alter table public.notifications drop constraint notifications_entity_type_check;
alter table public.notifications add constraint notifications_entity_type_check
  check (entity_type in ('sales', 'product_switches', 'stock_transfers', 'audit_cases', 'refunds', 'leave_requests', 'vouchers', 'leads',
                         'whatsapp_campaigns'));

-- ---------------------------------------------------------------------------
-- The rules
-- ---------------------------------------------------------------------------
create or replace function app.whatsapp_campaign_event(p_campaign uuid, p_action text, p_details jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.whatsapp_campaign_events (campaign_id, action, details, actor_id) values (p_campaign, p_action, coalesce(p_details, '{}'::jsonb), auth.uid());
$$;

-- Why a template cannot be used for this group and these filters (an error code), or null. Answer 1: Draft and Waiting
-- for Meta are allowed; Rejected, Paused, Disabled and switched-off Approved templates are not.
create or replace function app.whatsapp_campaign_template_problem(p_template uuid, p_audience text, p jsonb)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_t public.whatsapp_templates;
  v_place text;
begin
  select * into v_t from public.whatsapp_templates where id = p_template;
  if not found or v_t.audience not in (p_audience, 'all') then return 'WA_CAMPAIGN_TEMPLATE'; end if;
  if v_t.status in ('rejected', 'paused', 'disabled') or (v_t.status = 'approved' and not v_t.is_active) then return 'WA_CAMPAIGN_TEMPLATE_STATUS'; end if;
  if v_t.survey_project is not null and v_t.survey_project is distinct from p ->> 'project' then return 'WA_CAMPAIGN_TEMPLATE_PLACE'; end if;
  v_place := (case when p_audience = 'survey' then (select sp.city_id::text from public.survey_projects sp where sp.key = p ->> 'project')
                   else p ->> 'city_id' end);
  if v_t.city_id is not null and v_t.city_id::text is distinct from v_place then return 'WA_CAMPAIGN_TEMPLATE_PLACE'; end if;
  return null;
end;
$$;

-- A chosen sending time (answer 4): in the future, within 90 days, 08:00–20:00 East Africa Time.
create or replace function app.whatsapp_send_time_ok(p timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p is null or (p > now() and p <= now() + interval '90 days'
                       and (p at time zone 'Africa/Mogadishu')::time >= time '08:00' and (p at time zone 'Africa/Mogadishu')::time < time '20:00')
$$;

-- The people of a campaign with the reason each is left out (null = will be messaged). Order of reasons: no valid
-- number · opted out · did not agree · messaged recently (another campaign, 7 days) · missing details; then the same
-- number twice gets one message (the newest record). vars include the support contact from the settings.
create or replace function app.whatsapp_campaign_rows(p_campaign uuid, p_audience text, p jsonb, p_template uuid)
returns table (source_type text, source_id uuid, phone text, full_name text, vars jsonb, detail text, excluded text)
language sql
stable
security definer
set search_path = ''
as $$
  with cfg as (
    select coalesce(btrim(c.support_contact), '') as support from public.whatsapp_config c where c.id
  ),
  tv as (
    select coalesce(array(select distinct m[1] from regexp_matches(coalesce(t.header, '') || ' ' || t.body, '\{\{([a-z_]+)\}\}', 'g') m), '{}') as names
    from public.whatsapp_templates t where t.id = p_template
  ),
  c as (
    select x.*, x.vars || jsonb_build_object('support_contact', (select support from cfg)) as all_vars,
           case when x.phone is null or x.phone !~ '^\+2526[0-9]{8}$' then null else app.whatsapp_consent_state(x.phone) end as state
    from app.whatsapp_audience_candidates(p_audience, p) x
  ),
  r as (
    select c.*, case
             when c.state is null then 'no_number'
             when c.state = 'opted_out' then 'opted_out'
             when c.state <> 'agreed' then 'not_agreed'
             when exists (select 1 from public.whatsapp_campaign_recipients cr
                          where cr.phone = c.phone and cr.sent_at > now() - interval '7 days' and cr.campaign_id is distinct from p_campaign) then 'recent'
             when exists (select 1 from tv, unnest(tv.names) n where coalesce(btrim(c.all_vars ->> n), '') = '') then 'missing'
           end as reason
    from c
  )
  select r.source_type, r.source_id, r.phone, r.full_name, r.all_vars, r.detail,
         coalesce(r.reason, case when row_number() over (partition by r.phone, r.reason is null order by r.sort_at desc nulls last, r.source_id) > 1
                                 then 'duplicate' end)
  from r
$$;

-- Counts, reasons and the first 10 people (with their message values) for a group, its filters and a template.
create or replace function app.whatsapp_campaign_summary(p_campaign uuid, p_audience text, p jsonb, p_template uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with r as (select * from app.whatsapp_campaign_rows(p_campaign, p_audience, p, p_template))
  select jsonb_build_object(
    'total', (select count(*) from r),
    'eligible', (select count(*) from r where excluded is null),
    'excluded', jsonb_build_object(
      'no_number', (select count(*) from r where excluded = 'no_number'),
      'opted_out', (select count(*) from r where excluded = 'opted_out'),
      'not_agreed', (select count(*) from r where excluded = 'not_agreed'),
      'recent', (select count(*) from r where excluded = 'recent'),
      'missing', (select count(*) from r where excluded = 'missing'),
      'duplicate', (select count(*) from r where excluded = 'duplicate')),
    'sample', coalesce((select jsonb_agg(jsonb_build_object('name', x.full_name, 'phone', x.phone, 'detail', x.detail, 'vars', x.vars) order by x.full_name)
                        from (select * from r where excluded is null order by full_name limit 10) x), '[]'::jsonb))
$$;

create or replace function app.whatsapp_campaign_notify(p_users uuid[], p_kind text, p_campaign public.whatsapp_campaigns, p_reason text)
returns void
language sql
security definer
set search_path = ''
as $$
  select app.notify(u, p_kind, 'whatsapp_campaigns', p_campaign.id,
           jsonb_build_object('campaign', p_campaign.name, 'agent', (select full_name from public.user_profiles where id = auth.uid()))
           || case when p_reason is null then '{}'::jsonb else jsonb_build_object('reason', p_reason) end)
  from (select distinct unnest(p_users) as u) x
  where u is not null and u is distinct from auth.uid()
$$;

-- ---------------------------------------------------------------------------
-- Preview, save, submit, approve, reject, cancel, duplicate
-- ---------------------------------------------------------------------------
-- The New Campaign page: a saved audience with a template — the live count, reasons and first people.
create or replace function public.whatsapp_campaign_preview(p_audience uuid, p_template uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_a public.whatsapp_audiences;
  v_problem text;
begin
  perform app.require_whatsapp('whatsapp.campaigns');
  select * into v_a from public.whatsapp_audiences where id = p_audience;
  if not found then raise exception 'WA_CAMPAIGN_AUDIENCE'; end if;
  v_problem := app.whatsapp_campaign_template_problem(p_template, v_a.audience, v_a.filters);
  if v_problem is not null then raise exception '%', v_problem; end if;
  return app.whatsapp_campaign_summary(null, v_a.audience, v_a.filters, p_template);
end;
$$;

-- A Draft or Rejected campaign as it stands now (the campaign page before approval).
create or replace function public.whatsapp_campaign_count(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_c public.whatsapp_campaigns;
begin
  if not app.is_active_user() or not (app.has_permission('whatsapp.campaigns') or app.has_permission('whatsapp.campaigns_approve')) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into v_c from public.whatsapp_campaigns where id = p_id;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
  return app.whatsapp_campaign_summary(v_c.id, v_c.audience, v_c.filters, v_c.template_id);
end;
$$;

-- New (p_id null) or edit a Draft / Rejected campaign. p: name, audience_id, template_id, send_at (null = as soon as
-- approved). The audience's filters are copied in, so a later change to the audience does not change a submitted campaign.
create or replace function public.whatsapp_campaign_save(p_id uuid, p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.whatsapp_campaigns;
  v_a public.whatsapp_audiences;
  v_template uuid;
  v_send timestamptz;
  v_problem text;
  v_id uuid;
begin
  perform app.require_whatsapp('whatsapp.campaigns');
  if length(btrim(coalesce(p ->> 'name', ''))) not between 3 and 120 then raise exception 'WA_CAMPAIGN_NAME'; end if;
  begin
    select * into v_a from public.whatsapp_audiences where id = nullif(p ->> 'audience_id', '')::uuid;
    v_template := nullif(p ->> 'template_id', '')::uuid;
    v_send := nullif(p ->> 'send_at', '')::timestamptz;
  exception when others then
    raise exception 'WA_CAMPAIGN_INPUT';
  end;
  if v_a.id is null or not v_a.is_active then raise exception 'WA_CAMPAIGN_AUDIENCE'; end if;
  if v_template is null then raise exception 'WA_CAMPAIGN_TEMPLATE'; end if;
  v_problem := app.whatsapp_campaign_template_problem(v_template, v_a.audience, v_a.filters);
  if v_problem is not null then raise exception '%', v_problem; end if;
  if not app.whatsapp_send_time_ok(v_send) then raise exception 'WA_CAMPAIGN_TIME'; end if;

  if p_id is null then
    insert into public.whatsapp_campaigns (name, audience_id, audience, filters, template_id, send_at, created_by)
    values (btrim(p ->> 'name'), v_a.id, v_a.audience, v_a.filters, v_template, v_send, auth.uid())
    returning id into v_id;
    perform app.whatsapp_campaign_event(v_id, 'created', '{}'::jsonb);
    perform app.log_activity('whatsapp.campaign_created', 'whatsapp_campaigns', v_id, jsonb_build_object('audience', v_a.audience));
    return v_id;
  end if;

  select * into v_c from public.whatsapp_campaigns where id = p_id for update;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
  if v_c.status not in ('draft', 'rejected') then raise exception 'WA_CAMPAIGN_LOCKED'; end if;
  update public.whatsapp_campaigns
     set name = btrim(p ->> 'name'), audience_id = v_a.id, audience = v_a.audience, filters = v_a.filters, template_id = v_template,
         send_at = v_send, updated_by = auth.uid()
   where id = p_id;
  perform app.whatsapp_campaign_event(p_id, 'edited', '{}'::jsonb);
  return p_id;
end;
$$;

-- Submit for approval: checked again (audience in use, template, time, at least one person), then locked and the
-- approvers are told.
create or replace function public.whatsapp_campaign_submit(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.whatsapp_campaigns;
  v_a public.whatsapp_audiences;
  v_problem text;
  v_count jsonb;
begin
  perform app.require_whatsapp('whatsapp.campaigns');
  select * into v_c from public.whatsapp_campaigns where id = p_id for update;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
  if v_c.status not in ('draft', 'rejected') then raise exception 'WA_CAMPAIGN_STATE'; end if;
  select * into v_a from public.whatsapp_audiences where id = v_c.audience_id;
  if not v_a.is_active then raise exception 'WA_CAMPAIGN_AUDIENCE'; end if;
  v_problem := app.whatsapp_campaign_template_problem(v_c.template_id, v_a.audience, v_a.filters);
  if v_problem is not null then raise exception '%', v_problem; end if;
  if not app.whatsapp_send_time_ok(v_c.send_at) then raise exception 'WA_CAMPAIGN_TIME'; end if;
  v_count := app.whatsapp_campaign_summary(v_c.id, v_a.audience, v_a.filters, v_c.template_id);
  if (v_count ->> 'eligible')::int = 0 then raise exception 'WA_CAMPAIGN_EMPTY'; end if;

  update public.whatsapp_campaigns
     set status = 'pending', audience = v_a.audience, filters = v_a.filters, submitted_at = now(), submitted_by = auth.uid(),
         decided_at = null, decided_by = null, updated_by = auth.uid()
   where id = p_id
   returning * into v_c;
  perform app.whatsapp_campaign_event(p_id, 'submitted', jsonb_build_object('eligible', (v_count ->> 'eligible')::int));
  perform app.log_activity('whatsapp.campaign_submitted', 'whatsapp_campaigns', p_id, jsonb_build_object('eligible', (v_count ->> 'eligible')::int));
  perform app.whatsapp_campaign_notify(
    array(select u from app.users_with_permission('whatsapp.campaigns_approve') u where u is distinct from v_c.created_by),
    'wa_campaign_pending', v_c, null);
end;
$$;

-- Approve (someone other than the creator and the submitter): the recipient list is fixed now (answer 2).
create or replace function public.whatsapp_campaign_approve(p_id uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.whatsapp_campaigns;
  v_problem text;
  v_eligible int;
  v_excluded jsonb;
begin
  perform app.require_whatsapp('whatsapp.campaigns_approve');
  select * into v_c from public.whatsapp_campaigns where id = p_id for update;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
  if v_c.status <> 'pending' then raise exception 'WA_CAMPAIGN_STATE'; end if;
  if auth.uid() in (v_c.created_by, v_c.submitted_by) then raise exception 'WA_CAMPAIGN_SELF'; end if;
  if v_c.send_at is not null and v_c.send_at <= now() then raise exception 'WA_CAMPAIGN_TIME_PASSED'; end if;
  v_problem := app.whatsapp_campaign_template_problem(v_c.template_id, v_c.audience, v_c.filters);
  if v_problem is not null then raise exception '%', v_problem; end if;

  insert into public.whatsapp_campaign_recipients (campaign_id, source_type, source_id, phone, full_name, vars, detail, excluded, status)
  select p_id, r.source_type, r.source_id, case when r.excluded = 'no_number' then null else r.phone end, coalesce(r.full_name, '—'),
         r.vars, r.detail, r.excluded, case when r.excluded is null then 'pending' else 'left_out' end
  from app.whatsapp_campaign_rows(p_id, v_c.audience, v_c.filters, v_c.template_id) r;

  select count(*) filter (where excluded is null),
         jsonb_build_object(
           'no_number', count(*) filter (where excluded = 'no_number'), 'opted_out', count(*) filter (where excluded = 'opted_out'),
           'not_agreed', count(*) filter (where excluded = 'not_agreed'), 'recent', count(*) filter (where excluded = 'recent'),
           'missing', count(*) filter (where excluded = 'missing'), 'duplicate', count(*) filter (where excluded = 'duplicate'))
    into v_eligible, v_excluded
  from public.whatsapp_campaign_recipients where campaign_id = p_id;
  if v_eligible = 0 then raise exception 'WA_CAMPAIGN_EMPTY'; end if;

  update public.whatsapp_campaigns
     set status = 'approved', decided_at = now(), decided_by = auth.uid(), eligible_count = v_eligible, excluded = v_excluded,
         reject_reason = null, updated_by = auth.uid()
   where id = p_id
   returning * into v_c;
  perform app.whatsapp_campaign_event(p_id, 'approved', jsonb_build_object('eligible', v_eligible));
  perform app.log_activity('whatsapp.campaign_approved', 'whatsapp_campaigns', p_id, jsonb_build_object('eligible', v_eligible));
  perform app.whatsapp_campaign_notify(array[v_c.created_by, v_c.submitted_by], 'wa_campaign_approved', v_c, null);
  return v_eligible;
end;
$$;

create or replace function public.whatsapp_campaign_reject(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.whatsapp_campaigns;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform app.require_whatsapp('whatsapp.campaigns_approve');
  if length(v_reason) not between 3 and 300 then raise exception 'WA_CAMPAIGN_REASON'; end if;
  select * into v_c from public.whatsapp_campaigns where id = p_id for update;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
  if v_c.status <> 'pending' then raise exception 'WA_CAMPAIGN_STATE'; end if;
  if auth.uid() in (v_c.created_by, v_c.submitted_by) then raise exception 'WA_CAMPAIGN_SELF'; end if;
  update public.whatsapp_campaigns
     set status = 'rejected', reject_reason = v_reason, decided_at = now(), decided_by = auth.uid(), updated_by = auth.uid()
   where id = p_id
   returning * into v_c;
  perform app.whatsapp_campaign_event(p_id, 'rejected', jsonb_build_object('reason', v_reason));
  perform app.log_activity('whatsapp.campaign_rejected', 'whatsapp_campaigns', p_id, '{}'::jsonb);
  perform app.whatsapp_campaign_notify(array[v_c.created_by, v_c.submitted_by], 'wa_campaign_rejected', v_c, v_reason);
end;
$$;

-- Cancel a campaign that has not started sending (Draft, Waiting, Rejected or Approved). Its people stay on record.
create or replace function public.whatsapp_campaign_cancel(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.whatsapp_campaigns;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform app.require_whatsapp('whatsapp.campaigns');
  if length(v_reason) not between 3 and 300 then raise exception 'WA_CAMPAIGN_REASON'; end if;
  select * into v_c from public.whatsapp_campaigns where id = p_id for update;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
  if v_c.status not in ('draft', 'pending', 'rejected', 'approved') then raise exception 'WA_CAMPAIGN_STATE'; end if;
  update public.whatsapp_campaigns
     set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = v_reason, updated_by = auth.uid()
   where id = p_id;
  update public.whatsapp_campaign_recipients set status = 'cancelled' where campaign_id = p_id and status = 'pending';
  perform app.whatsapp_campaign_event(p_id, 'cancelled', jsonb_build_object('reason', v_reason, 'from', v_c.status));
  perform app.log_activity('whatsapp.campaign_cancelled', 'whatsapp_campaigns', p_id, jsonb_build_object('from', v_c.status));
end;
$$;

-- A new Draft with the same name, audience and template (to change a submitted campaign or run it again).
create or replace function public.whatsapp_campaign_duplicate(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.whatsapp_campaigns;
  v_a public.whatsapp_audiences;
  v_id uuid;
begin
  perform app.require_whatsapp('whatsapp.campaigns');
  select * into v_c from public.whatsapp_campaigns where id = p_id;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
  select * into v_a from public.whatsapp_audiences where id = v_c.audience_id;
  insert into public.whatsapp_campaigns (name, audience_id, audience, filters, template_id, copied_from, created_by)
  values (v_c.name, v_a.id, v_a.audience, v_a.filters, v_c.template_id, p_id, auth.uid())
  returning id into v_id;
  perform app.whatsapp_campaign_event(v_id, 'created', jsonb_build_object('copied_from', p_id));
  perform app.whatsapp_campaign_event(p_id, 'duplicated', jsonb_build_object('new_campaign', v_id));
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reads (names joined here so Marketing needs no access to user profiles, audiences or templates beyond its own)
-- ---------------------------------------------------------------------------
create or replace function public.whatsapp_campaign_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_active_user() or not (app.has_permission('whatsapp.campaigns') or app.has_permission('whatsapp.campaigns_approve')) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', c.id, 'name', c.name, 'audience', c.audience, 'audience_name', a.name, 'template_name', t.name, 'template_status', t.status,
             'send_at', c.send_at, 'status', c.status, 'eligible_count', c.eligible_count, 'created_by', c.created_by, 'submitted_by', c.submitted_by,
             'created_by_name', u.full_name, 'updated_at', c.updated_at) order by c.updated_at desc)
    from (select * from public.whatsapp_campaigns order by updated_at desc limit 300) c
    join public.whatsapp_audiences a on a.id = c.audience_id
    join public.whatsapp_templates t on t.id = c.template_id
    left join public.user_profiles u on u.id = c.created_by), '[]'::jsonb);
end;
$$;

create or replace function public.whatsapp_campaign_get(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  if not app.is_active_user() or not (app.has_permission('whatsapp.campaigns') or app.has_permission('whatsapp.campaigns_approve')) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select jsonb_build_object(
           'campaign', to_jsonb(c) || jsonb_build_object(
             'audience_name', a.name, 'audience_active', a.is_active,
             'created_by_name', (select full_name from public.user_profiles where id = c.created_by),
             'submitted_by_name', (select full_name from public.user_profiles where id = c.submitted_by),
             'decided_by_name', (select full_name from public.user_profiles where id = c.decided_by),
             'cancelled_by_name', (select full_name from public.user_profiles where id = c.cancelled_by)),
           'template', jsonb_build_object('id', t.id, 'name', t.name, 'status', t.status, 'is_active', t.is_active, 'category', t.category,
                                          'language', t.language, 'header', t.header, 'body', t.body, 'footer', t.footer),
           'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'action', e.action, 'details', e.details, 'occurred_at', e.occurred_at,
                                                                   'actor', u.full_name) order by e.occurred_at desc)
                               from public.whatsapp_campaign_events e left join public.user_profiles u on u.id = e.actor_id
                               where e.campaign_id = c.id), '[]'::jsonb))
    into v_out
  from public.whatsapp_campaigns c
  join public.whatsapp_audiences a on a.id = c.audience_id
  join public.whatsapp_templates t on t.id = c.template_id
  where c.id = p_id;
  return v_out;
end;
$$;

-- The choices on New Campaign: audiences in use and the templates that may be used (answer 1), with their group.
create or replace function public.whatsapp_campaign_options()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_whatsapp('whatsapp.campaigns');
  return jsonb_build_object(
    'audiences', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'audience', a.audience) order by a.name)
                           from public.whatsapp_audiences a where a.is_active), '[]'::jsonb),
    'templates', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'audience', t.audience, 'status', t.status, 'version', t.version,
                                                               'city_id', t.city_id, 'survey_project', t.survey_project, 'header', t.header,
                                                               'body', t.body, 'footer', t.footer) order by t.name, t.version)
                           from public.whatsapp_templates t
                           where t.status in ('draft', 'pending') or (t.status = 'approved' and t.is_active)), '[]'::jsonb));
end;
$$;

revoke all on function app.whatsapp_campaign_event(uuid, text, jsonb), app.whatsapp_campaign_template_problem(uuid, text, jsonb),
  app.whatsapp_send_time_ok(timestamptz), app.whatsapp_campaign_rows(uuid, text, jsonb, uuid), app.whatsapp_campaign_summary(uuid, text, jsonb, uuid),
  app.whatsapp_campaign_notify(uuid[], text, public.whatsapp_campaigns, text) from public, anon;
revoke execute on function public.whatsapp_campaign_preview(uuid, uuid), public.whatsapp_campaign_count(uuid), public.whatsapp_campaign_save(uuid, jsonb),
  public.whatsapp_campaign_submit(uuid), public.whatsapp_campaign_approve(uuid), public.whatsapp_campaign_reject(uuid, text),
  public.whatsapp_campaign_cancel(uuid, text), public.whatsapp_campaign_duplicate(uuid), public.whatsapp_campaign_list(),
  public.whatsapp_campaign_get(uuid), public.whatsapp_campaign_options()
  from public, anon, authenticated, service_role;
grant execute on function public.whatsapp_campaign_preview(uuid, uuid), public.whatsapp_campaign_count(uuid), public.whatsapp_campaign_save(uuid, jsonb),
  public.whatsapp_campaign_submit(uuid), public.whatsapp_campaign_approve(uuid), public.whatsapp_campaign_reject(uuid, text),
  public.whatsapp_campaign_cancel(uuid, text), public.whatsapp_campaign_duplicate(uuid), public.whatsapp_campaign_list(),
  public.whatsapp_campaign_get(uuid), public.whatsapp_campaign_options()
  to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20270101090000', 'whatsapp_campaigns');

commit;

select 'Applied 20270101090000_whatsapp_campaigns successfully' as result;
