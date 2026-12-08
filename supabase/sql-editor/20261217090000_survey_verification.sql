-- =====================================================================================
-- Sogasho Outdoor — database change 20261217090000_survey_verification
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261217090000_survey_verification.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261217090000') then
    raise exception 'Already applied: 20261217090000_survey_verification. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261216090000') then
    raise exception 'Apply 20261216090000_kobo_kpis first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Phase 18c — CRM verification columns on the survey submissions page (D-54, T-37).
--
-- A separate verification layer on top of the stored Kobo submissions. It is NOT part of Kobo or of the Kobo sync:
-- the sync functions and public.survey_submissions are not changed, the sync never reads or writes this table, and
-- nothing here can stop a sync (a submission is never deleted by the sync, so the link below never blocks it).
--
-- The Follow-up Team copies the respondent's phone, checks it by hand in SOGASHO's CRM (no CRM connection or export,
-- privacy policy) and records four values per submission:
--   crm_status      Verified – Active / Verified – Expired / Not Found; empty = Pending Verification
--   former_history  Former / Never SOGASHO Customer (customers using a competitor); empty = Pending Verification
--   index_number    the customer's 8-digit Index Number, typed by hand; never filled or overwritten automatically
--   branch_id       a registered branch of the survey's city (public.branches); empty = Unassigned
-- Every change records who and when (per value) and goes to the change log (before / after) and the activity log.
--
-- Access: surveys.verify (change the four values) — Super Admin and Follow-up Team; the Follow-up Team also gets
-- surveys.submissions to open the submissions pages (D-54).

insert into public.permissions (key, module, description, sort_order) values
  ('surveys.verify', 'surveys', 'Record CRM verification, Index Number and branch on survey submissions', 170)
on conflict (key) do nothing;

insert into public.role_permissions (role_key, permission_key, scope) values
  ('super_admin', 'surveys.verify', 'all'),
  ('follow_up', 'surveys.verify', 'all'),
  ('follow_up', 'surveys.submissions', 'all')
on conflict do nothing;

-- The submissions pages read the survey's form design (question labels and choices). Users who may see submissions
-- may read it too; the sync (service role) is not affected by policies.
drop policy if exists survey_form_versions_read on public.survey_form_versions;
create policy survey_form_versions_read on public.survey_form_versions for select to authenticated
  using (app.has_permission('surveys.read') or app.has_permission('surveys.submissions'));

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------
create table public.survey_verifications (
  submission_id  uuid primary key references public.survey_submissions (id),
  project_key    text not null references public.survey_projects (key),
  crm_status     text check (crm_status in ('verified_active', 'verified_expired', 'not_found')),
  crm_status_by  uuid references public.user_profiles (id),
  crm_status_at  timestamptz,
  former_history text check (former_history in ('former', 'never')),
  former_by      uuid references public.user_profiles (id),
  former_at      timestamptz,
  index_number   text check (index_number ~ '^[0-9]{8}$'),
  index_by       uuid references public.user_profiles (id),
  index_at       timestamptz,
  branch_id      uuid references public.branches (id),
  branch_by      uuid references public.user_profiles (id),
  branch_at      timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
comment on table public.survey_verifications is 'Phase 18c: CRM verification of survey submissions, entered by hand. Not part of the Kobo sync.';
create index survey_verifications_index on public.survey_verifications (index_number) where index_number is not null;

alter table public.survey_verifications enable row level security;
revoke all on public.survey_verifications from public, anon, authenticated;
grant select on public.survey_verifications to authenticated;
create policy survey_verifications_read on public.survey_verifications for select to authenticated
  using (app.has_permission('surveys.submissions'));
select app.enable_change_log('public.survey_verifications', 'submission_id');

-- ---------------------------------------------------------------------------
-- Reading: the four values of some submissions, with the names of who changed them last
-- ---------------------------------------------------------------------------
create or replace function public.survey_verification_list(p_project text, p_ids uuid[])
returns table (
  submission_id uuid, crm_status text, crm_status_by text, crm_status_at timestamptz, former_history text, former_by text,
  former_at timestamptz, index_number text, index_by text, index_at timestamptz, branch_id uuid, branch_name text,
  branch_by text, branch_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.has_permission('surveys.submissions') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    select v.submission_id, v.crm_status, u1.full_name, v.crm_status_at, v.former_history, u2.full_name, v.former_at,
           v.index_number, u3.full_name, v.index_at, v.branch_id, b.name, u4.full_name, v.branch_at
    from public.survey_verifications v
    left join public.user_profiles u1 on u1.id = v.crm_status_by
    left join public.user_profiles u2 on u2.id = v.former_by
    left join public.user_profiles u3 on u3.id = v.index_by
    left join public.user_profiles u4 on u4.id = v.branch_by
    left join public.branches b on b.id = v.branch_id
    where v.project_key = p_project and v.submission_id = any (coalesce(p_ids, '{}'));
end;
$$;

-- Registered, active branches of the survey's city (Settings → branches), for the Assigned Branch choice.
create or replace function public.survey_branches(p_project text)
returns table (id uuid, name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.has_permission('surveys.submissions') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    select b.id, b.name from public.branches b join public.survey_projects p on p.city_id = b.city_id
    where p.key = p_project and b.is_active order by b.name;
end;
$$;

-- ---------------------------------------------------------------------------
-- Writing: one value at a time (surveys.verify). Empty value = back to Pending Verification / Unassigned / no Index.
-- Returns warnings for an Index Number already used (on another submission, or by a customer in this system).
-- ---------------------------------------------------------------------------
create or replace function public.survey_verify(p_submission uuid, p_field text, p_value text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project text;
  v_city uuid;
  v_value text := nullif(btrim(coalesce(p_value, '')), '');
  v_old text;
  v_row public.survey_verifications;
  v_other int := 0;
  v_customer boolean := false;
begin
  if not app.has_permission('surveys.verify') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  select s.project_key, p.city_id into v_project, v_city
    from public.survey_submissions s join public.survey_projects p on p.key = s.project_key where s.id = p_submission;
  if v_project is null then raise exception 'VERIFY_NOT_FOUND' using errcode = 'P0002'; end if;

  if p_field = 'crm_status' then
    if v_value is not null and v_value not in ('verified_active', 'verified_expired', 'not_found') then raise exception 'VERIFY_INVALID' using errcode = '22023'; end if;
  elsif p_field = 'former_history' then
    if v_value is not null and v_value not in ('former', 'never') then raise exception 'VERIFY_INVALID' using errcode = '22023'; end if;
  elsif p_field = 'index_number' then
    if v_value is not null and v_value !~ '^[0-9]{8}$' then raise exception 'VERIFY_INDEX' using errcode = '22023'; end if;
  elsif p_field = 'branch' then
    if v_value is not null and (v_value !~ '^[0-9a-f-]{36}$' or not exists (
      select 1 from public.branches b where b.id = v_value::uuid and b.city_id is not distinct from v_city and b.is_active)) then
      raise exception 'VERIFY_BRANCH' using errcode = '22023';
    end if;
  else
    raise exception 'VERIFY_INVALID' using errcode = '22023';
  end if;

  insert into public.survey_verifications (submission_id, project_key) values (p_submission, v_project) on conflict (submission_id) do nothing;
  select * into v_row from public.survey_verifications where submission_id = p_submission for update;
  v_old := case p_field when 'crm_status' then v_row.crm_status when 'former_history' then v_row.former_history
                        when 'index_number' then v_row.index_number else v_row.branch_id::text end;

  if v_old is distinct from v_value then
    update public.survey_verifications set
      crm_status     = case when p_field = 'crm_status' then v_value else crm_status end,
      crm_status_by  = case when p_field = 'crm_status' then auth.uid() else crm_status_by end,
      crm_status_at  = case when p_field = 'crm_status' then now() else crm_status_at end,
      former_history = case when p_field = 'former_history' then v_value else former_history end,
      former_by      = case when p_field = 'former_history' then auth.uid() else former_by end,
      former_at      = case when p_field = 'former_history' then now() else former_at end,
      index_number   = case when p_field = 'index_number' then v_value else index_number end,
      index_by       = case when p_field = 'index_number' then auth.uid() else index_by end,
      index_at       = case when p_field = 'index_number' then now() else index_at end,
      branch_id      = case when p_field = 'branch' then v_value::uuid else branch_id end,
      branch_by      = case when p_field = 'branch' then auth.uid() else branch_by end,
      branch_at      = case when p_field = 'branch' then now() else branch_at end,
      updated_at     = now()
    where submission_id = p_submission;
    perform app.log_activity('survey.verification_changed', 'survey_submissions', p_submission,
                             jsonb_build_object('project', v_project, 'field', p_field, 'from', v_old, 'to', v_value));
  end if;

  if p_field = 'index_number' and v_value is not null then
    select count(*) into v_other from public.survey_verifications where index_number = v_value and submission_id <> p_submission;
    select exists (select 1 from public.customer_identifiers where kind = 'index' and value = v_value) into v_customer;
  end if;
  return jsonb_build_object('changed', v_old is distinct from v_value, 'other_submissions', v_other, 'customer', v_customer);
end;
$$;

revoke execute on function public.survey_verification_list(text, uuid[]), public.survey_branches(text), public.survey_verify(uuid, text, text)
  from public, anon, service_role;
grant execute on function public.survey_verification_list(text, uuid[]), public.survey_branches(text), public.survey_verify(uuid, text, text)
  to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261217090000', 'survey_verification');

commit;

select 'Applied 20261217090000_survey_verification successfully' as result;
