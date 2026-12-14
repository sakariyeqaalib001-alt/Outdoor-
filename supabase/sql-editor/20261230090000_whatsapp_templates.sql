-- =====================================================================================
-- Sogasho Outdoor — database change 20261230090000_whatsapp_templates
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261230090000_whatsapp_templates.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261230090000') then
    raise exception 'Already applied: 20261230090000_whatsapp_templates. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261229090000') then
    raise exception 'Apply 20261229090000_whatsapp_foundation first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- WhatsApp Customer Engagement W2 — message templates (owner "Agree, build W2", 14 Dec 2026; D-60, T-64).
--  * A business may only START a WhatsApp conversation with a template Meta approved first. Templates are written and
--    submitted in the system (W2 answer a); Meta's review status is kept here (Draft · Waiting for Meta · Approved ·
--    Rejected · Paused · Disabled).
--  * Each template belongs to one audience group (Expired customers · Survey respondents · Leads · Vouchers, or All with
--    the shared variables only — answer f), optionally one city or one survey; language English (also used for Somali
--    text — Meta has no Somali, answer b) or Arabic; type Marketing or Utility; text only (answer e).
--  * Named variables ({{customer_name}}, …) limited to what the group really has. Marketing templates carry a footer
--    with STOP (answer c). Submitted templates are locked; a change is Duplicate → new version (answer d), and switching
--    the new version on switches its source off. Marketing Manager and Super Admin only (answer g).

-- ---------------------------------------------------------------------------
-- Permission
-- ---------------------------------------------------------------------------
insert into public.permissions (key, module, description, sort_order) values
  ('whatsapp.templates', 'whatsapp', 'Write WhatsApp message templates and submit them to Meta', 193)
on conflict (key) do nothing;

insert into public.role_permissions (role_key, permission_key, scope) values
  ('super_admin',       'whatsapp.templates', 'all'),
  ('marketing_manager', 'whatsapp.templates', 'all')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.whatsapp_templates (
  id                uuid primary key default gen_random_uuid(),
  name              text not null check (length(btrim(name)) between 3 and 120),
  audience          text not null check (audience in ('expired', 'survey', 'lead', 'voucher', 'all')),
  city_id           uuid references public.cities (id),
  survey_project    text references public.survey_projects (key),
  language          text not null default 'en' check (language in ('en', 'ar')),
  category          text not null check (category in ('marketing', 'utility')),
  header            text check (header is null or length(header) between 1 and 60),
  body              text not null check (length(body) between 1 and 1024),
  footer            text check (footer is null or length(footer) between 1 and 60),
  status            text not null default 'draft' check (status in ('draft', 'pending', 'approved', 'rejected', 'paused', 'disabled')),
  meta_name         text unique check (meta_name is null or (meta_name ~ '^[a-z0-9_]+$' and length(meta_name) <= 512)),
  meta_template_id  text check (meta_template_id is null or length(meta_template_id) <= 100),
  meta_category     text check (meta_category is null or length(meta_category) <= 40),
  rejected_reason   text check (rejected_reason is null or length(rejected_reason) <= 300),
  is_active         boolean not null default false,
  version           int not null default 1 check (version >= 1),
  copied_from       uuid references public.whatsapp_templates (id),
  submitted_at      timestamptz,
  submitted_by      uuid references public.user_profiles (id),
  status_checked_at timestamptz,
  created_by        uuid not null references public.user_profiles (id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  updated_by        uuid,
  constraint whatsapp_templates_place check (
    (survey_project is null or audience = 'survey') and (city_id is null or audience <> 'all')),
  constraint whatsapp_templates_active check (not is_active or status = 'approved'),
  constraint whatsapp_templates_submitted check ((status = 'draft') = (submitted_at is null) or status = 'rejected')
);
comment on table public.whatsapp_templates is
  'WhatsApp message templates (W2, D-60): written here, submitted to Meta, Meta''s review status kept. Never deleted; submitted ones are locked.';
create index whatsapp_templates_list_idx on public.whatsapp_templates (audience, status, updated_at desc);
create trigger whatsapp_templates_touch before update on public.whatsapp_templates for each row execute function app.touch_updated();
create trigger whatsapp_templates_no_delete before delete on public.whatsapp_templates for each row execute function app.prevent_change();

create table public.whatsapp_template_events (
  id          uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.whatsapp_templates (id),
  action      text not null check (action in ('created', 'edited', 'submitted', 'status', 'switched_on', 'switched_off', 'duplicated')),
  details     jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  actor_id    uuid references public.user_profiles (id),
  occurred_at timestamptz not null default now()
);
comment on table public.whatsapp_template_events is 'History of each WhatsApp template (W2): created, edited, submitted, Meta status, on/off. Append-only.';
create index whatsapp_template_events_idx on public.whatsapp_template_events (template_id, occurred_at);
create trigger whatsapp_template_events_append_only before update or delete on public.whatsapp_template_events for each row execute function app.prevent_change();
create trigger whatsapp_template_events_no_truncate before truncate on public.whatsapp_template_events for each statement execute function app.prevent_change();

alter table public.whatsapp_templates enable row level security;
alter table public.whatsapp_template_events enable row level security;
revoke all on public.whatsapp_templates, public.whatsapp_template_events from public, anon, authenticated;
grant select on public.whatsapp_templates, public.whatsapp_template_events to authenticated;
create policy whatsapp_templates_read on public.whatsapp_templates for select to authenticated
  using (app.is_active_user() and app.has_permission('whatsapp.templates'));
create policy whatsapp_template_events_read on public.whatsapp_template_events for select to authenticated
  using (app.is_active_user() and app.has_permission('whatsapp.templates'));
select app.enable_change_log('public.whatsapp_templates');
select app.enable_change_log('public.whatsapp_template_events');

-- Template calls to Meta are logged too; the log call checks the permission that fits the operation.
alter table public.whatsapp_api_log drop constraint whatsapp_api_log_operation_check;
alter table public.whatsapp_api_log add constraint whatsapp_api_log_operation_check
  check (operation in ('connection_check', 'test_message', 'template_submit', 'template_status'));

create or replace function public.whatsapp_log_call(p_operation text, p_ok boolean, p_http_status int, p_error_category text,
                                                     p_error_code text, p_message_id text, p_details jsonb, p_check jsonb default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_operation in ('template_submit', 'template_status') then
    perform app.require_whatsapp('whatsapp.templates');
  else
    perform app.require_whatsapp('whatsapp.settings');
  end if;
  if p_operation not in ('connection_check', 'test_message', 'template_submit', 'template_status') or p_ok is null then
    raise exception 'WA_LOG_INVALID';
  end if;
  insert into public.whatsapp_api_log (operation, ok, http_status, error_category, error_code, meta_message_id, details, actor_id)
  values (p_operation, p_ok, p_http_status, p_error_category, left(p_error_code, 20), left(p_message_id, 200),
          coalesce(p_details, '{}'::jsonb), auth.uid())
  returning id into v_id;
  update public.whatsapp_config
     set last_check_at = case when p_operation = 'connection_check' then now() else last_check_at end,
         last_check_ok = case when p_operation = 'connection_check' then p_ok else last_check_ok end,
         last_check    = case when p_operation = 'connection_check' and p_ok then coalesce(p_check, '{}'::jsonb) else last_check end,
         last_ok_at     = case when p_ok then now() else last_ok_at end,
         last_failed_at = case when p_ok then last_failed_at else now() end,
         updated_by = auth.uid()
   where id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The rules
-- ---------------------------------------------------------------------------
-- The variables each audience group really has (W2 plan); "all" = only the shared ones.
create or replace function app.whatsapp_template_vars(p_audience text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case p_audience
    when 'expired' then array['customer_name', 'city', 'branch_name', 'product_name', 'expiry_date', 'support_contact']
    when 'survey'  then array['customer_name', 'city', 'survey_project', 'support_contact']
    when 'lead'    then array['customer_name', 'agent_name', 'city', 'branch_name', 'product_name', 'support_contact']
    when 'voucher' then array['customer_name', 'voucher_code', 'campaign_name', 'offer_description', 'voucher_expiry_date', 'city',
                              'branch_name', 'support_contact']
    when 'all'     then array['customer_name', 'city', 'support_contact']
    else array[]::text[]
  end
$$;

-- What is wrong with a template (an error code) or null. The app shows the same checks while typing.
create or replace function app.whatsapp_template_problem(p_audience text, p_category text, p_header text, p_body text, p_footer text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_body text := btrim(coalesce(p_body, ''));
  v_var text;
  v_found int := 0;
begin
  if length(v_body) = 0 or length(v_body) > 1024 then return 'WA_TEMPLATE_BODY'; end if;
  if p_header is not null and (length(p_header) > 60 or position('{' in p_header) > 0) then return 'WA_TEMPLATE_HEADER'; end if;
  if p_footer is not null and (length(p_footer) > 60 or position('{' in p_footer) > 0) then return 'WA_TEMPLATE_FOOTER'; end if;
  if p_category = 'marketing' and (p_footer is null or p_footer !~* 'stop') then return 'WA_TEMPLATE_STOP'; end if;
  for v_var in select m[1] from regexp_matches(v_body, '\{\{([a-z_]+)\}\}', 'g') m loop
    if not v_var = any (app.whatsapp_template_vars(p_audience)) then return 'WA_TEMPLATE_VARIABLE'; end if;
    v_found := v_found + 1;
  end loop;
  -- Every "{{" must be a known, well-written variable (no spaces, capitals or broken braces).
  if (length(v_body) - length(replace(v_body, '{{', ''))) / 2 <> v_found or (length(v_body) - length(replace(v_body, '}}', ''))) / 2 <> v_found then
    return 'WA_TEMPLATE_VARIABLE';
  end if;
  if v_body ~ '^\{\{' or v_body ~ '\}\}$' then return 'WA_TEMPLATE_EDGE'; end if;
  return null;
end;
$$;

create or replace function app.whatsapp_template_event(p_template uuid, p_action text, p_details jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.whatsapp_template_events (template_id, action, details, actor_id) values (p_template, p_action, coalesce(p_details, '{}'::jsonb), auth.uid());
$$;

-- ---------------------------------------------------------------------------
-- Write, submit, status, on / off, duplicate
-- ---------------------------------------------------------------------------
-- New (p_id null) or edit a Draft / Rejected template. p: name, audience, city_id, survey_project, language, category,
-- header, body, footer.
create or replace function public.whatsapp_template_save(p_id uuid, p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.whatsapp_templates;
  v_audience text := p ->> 'audience';
  v_category text := p ->> 'category';
  v_header text := nullif(btrim(coalesce(p ->> 'header', '')), '');
  v_body text := btrim(coalesce(p ->> 'body', ''));
  v_footer text := nullif(btrim(coalesce(p ->> 'footer', '')), '');
  v_city uuid;
  v_survey text := nullif(p ->> 'survey_project', '');
  v_problem text;
  v_id uuid;
begin
  perform app.require_whatsapp('whatsapp.templates');
  if length(btrim(coalesce(p ->> 'name', ''))) not between 3 and 120 then raise exception 'WA_TEMPLATE_NAME'; end if;
  if v_audience is null or v_audience not in ('expired', 'survey', 'lead', 'voucher', 'all') then raise exception 'WA_TEMPLATE_AUDIENCE'; end if;
  if v_category is null or v_category not in ('marketing', 'utility') then raise exception 'WA_TEMPLATE_CATEGORY'; end if;
  if coalesce(p ->> 'language', 'en') not in ('en', 'ar') then raise exception 'WA_TEMPLATE_LANGUAGE'; end if;
  begin
    v_city := nullif(p ->> 'city_id', '')::uuid;
  exception when others then
    raise exception 'WA_TEMPLATE_PLACE';
  end;
  if (v_city is not null and (v_audience = 'all' or not exists (select 1 from public.cities where id = v_city)))
     or (v_survey is not null and (v_audience <> 'survey' or not exists (select 1 from public.survey_projects where key = v_survey))) then
    raise exception 'WA_TEMPLATE_PLACE';
  end if;
  v_problem := app.whatsapp_template_problem(v_audience, v_category, v_header, v_body, v_footer);
  if v_problem is not null then raise exception '%', v_problem; end if;

  if p_id is null then
    insert into public.whatsapp_templates (name, audience, city_id, survey_project, language, category, header, body, footer, created_by)
    values (btrim(p ->> 'name'), v_audience, v_city, v_survey, coalesce(p ->> 'language', 'en'), v_category, v_header, v_body, v_footer, auth.uid())
    returning id into v_id;
    perform app.whatsapp_template_event(v_id, 'created', '{}'::jsonb);
    perform app.log_activity('whatsapp.template_created', 'whatsapp_templates', v_id, jsonb_build_object('audience', v_audience));
    return v_id;
  end if;

  select * into v_t from public.whatsapp_templates where id = p_id for update;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
  if v_t.status not in ('draft', 'rejected') then raise exception 'WA_TEMPLATE_LOCKED'; end if;
  update public.whatsapp_templates
     set name = btrim(p ->> 'name'), audience = v_audience, city_id = v_city, survey_project = v_survey, language = coalesce(p ->> 'language', 'en'),
         category = v_category, header = v_header, body = v_body, footer = v_footer, updated_by = auth.uid()
   where id = p_id;
  perform app.whatsapp_template_event(p_id, 'edited', '{}'::jsonb);
  return p_id;
end;
$$;

-- After the app sent the template to Meta: Meta's name and id, and the status it answered (usually PENDING).
create or replace function public.whatsapp_template_submitted(p_id uuid, p_meta_name text, p_meta_id text, p_status text, p_meta_category text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.whatsapp_templates;
begin
  perform app.require_whatsapp('whatsapp.templates');
  select * into v_t from public.whatsapp_templates where id = p_id for update;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
  if v_t.status not in ('draft', 'rejected') then raise exception 'WA_TEMPLATE_LOCKED'; end if;
  if p_status not in ('pending', 'approved', 'rejected') or p_meta_name is null or p_meta_name !~ '^[a-z0-9_]+$' or length(p_meta_name) > 512 then raise exception 'WA_TEMPLATE_STATUS'; end if;
  update public.whatsapp_templates
     set status = p_status, meta_name = p_meta_name, meta_template_id = left(p_meta_id, 100), meta_category = left(lower(p_meta_category), 40),
         rejected_reason = null, submitted_at = now(), submitted_by = auth.uid(), status_checked_at = now(), updated_by = auth.uid()
   where id = p_id;
  perform app.whatsapp_template_event(p_id, 'submitted', jsonb_build_object('status', p_status));
  perform app.log_activity('whatsapp.template_submitted', 'whatsapp_templates', p_id, jsonb_build_object('status', p_status));
end;
$$;

-- Meta's current status (Refresh, or when the list is opened). A template that is no longer Approved is switched off.
create or replace function public.whatsapp_template_status(p_id uuid, p_status text, p_reason text, p_meta_category text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.whatsapp_templates;
begin
  perform app.require_whatsapp('whatsapp.templates');
  if p_status not in ('pending', 'approved', 'rejected', 'paused', 'disabled') then raise exception 'WA_TEMPLATE_STATUS'; end if;
  select * into v_t from public.whatsapp_templates where id = p_id for update;
  if not found or v_t.status = 'draft' then raise exception 'WA_NOT_FOUND'; end if;
  update public.whatsapp_templates
     set status = p_status, rejected_reason = case when p_status = 'rejected' then left(nullif(btrim(coalesce(p_reason, '')), ''), 300) else null end,
         meta_category = coalesce(left(lower(nullif(p_meta_category, '')), 40), meta_category),
         is_active = is_active and p_status = 'approved', status_checked_at = now(), updated_by = auth.uid()
   where id = p_id;
  if v_t.status <> p_status then
    perform app.whatsapp_template_event(p_id, 'status', jsonb_build_object('from', v_t.status, 'to', p_status, 'reason', p_reason));
  end if;
end;
$$;

-- Switch an Approved template on (usable in campaigns from W4) or off. A new version switched on switches its source off.
create or replace function public.whatsapp_template_set_active(p_id uuid, p_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.whatsapp_templates;
begin
  perform app.require_whatsapp('whatsapp.templates');
  select * into v_t from public.whatsapp_templates where id = p_id for update;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
  if p_active and v_t.status <> 'approved' then raise exception 'WA_TEMPLATE_NOT_APPROVED'; end if;
  if v_t.is_active = p_active then return; end if;
  update public.whatsapp_templates set is_active = p_active, updated_by = auth.uid() where id = p_id;
  perform app.whatsapp_template_event(p_id, case when p_active then 'switched_on' else 'switched_off' end, '{}'::jsonb);
  if p_active and v_t.copied_from is not null then
    update public.whatsapp_templates set is_active = false, updated_by = auth.uid() where id = v_t.copied_from and is_active;
    if found then
      perform app.whatsapp_template_event(v_t.copied_from, 'switched_off', jsonb_build_object('replaced_by', p_id));
    end if;
  end if;
end;
$$;

-- A new Draft version of a template (to change a submitted one).
create or replace function public.whatsapp_template_duplicate(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.whatsapp_templates;
  v_id uuid;
begin
  perform app.require_whatsapp('whatsapp.templates');
  select * into v_t from public.whatsapp_templates where id = p_id;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
  insert into public.whatsapp_templates (name, audience, city_id, survey_project, language, category, header, body, footer, version, copied_from, created_by)
  values (v_t.name, v_t.audience, v_t.city_id, v_t.survey_project, v_t.language, v_t.category, v_t.header, v_t.body, v_t.footer,
          (select coalesce(max(version), 0) + 1 from public.whatsapp_templates where id = p_id or copied_from = p_id), p_id, auth.uid())
  returning id into v_id;
  perform app.whatsapp_template_event(v_id, 'created', jsonb_build_object('copied_from', p_id));
  perform app.whatsapp_template_event(p_id, 'duplicated', jsonb_build_object('new_version', v_id));
  return v_id;
end;
$$;

-- The survey names for the template form (Marketing Manager has no survey access; Kobo tables are not touched).
create or replace function public.whatsapp_template_surveys()
returns table (key text, name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_whatsapp('whatsapp.templates');
  return query select s.key, s.name from public.survey_projects s order by s.sort_order, s.name;
end;
$$;

revoke all on function app.whatsapp_template_vars(text), app.whatsapp_template_problem(text, text, text, text, text),
  app.whatsapp_template_event(uuid, text, jsonb) from public, anon;
revoke execute on function public.whatsapp_template_save(uuid, jsonb), public.whatsapp_template_submitted(uuid, text, text, text, text),
  public.whatsapp_template_status(uuid, text, text, text), public.whatsapp_template_set_active(uuid, boolean), public.whatsapp_template_duplicate(uuid),
  public.whatsapp_template_surveys()
  from public, anon, authenticated, service_role;
grant execute on function public.whatsapp_template_save(uuid, jsonb), public.whatsapp_template_submitted(uuid, text, text, text, text),
  public.whatsapp_template_status(uuid, text, text, text), public.whatsapp_template_set_active(uuid, boolean), public.whatsapp_template_duplicate(uuid),
  public.whatsapp_template_surveys()
  to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261230090000', 'whatsapp_templates');

commit;

select 'Applied 20261230090000_whatsapp_templates successfully' as result;
