-- =====================================================================================
-- Sogasho Outdoor — database change 20261220090000_vouchers
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261220090000_vouchers.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261220090000') then
    raise exception 'Already applied: 20261220090000_vouchers. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261219090000') then
    raise exception 'Apply 20261219090000_performance first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Voucher Management V1 — campaigns and voucher generation (owner spec 11 Dec 2026; decisions D-58; T-54).
--
-- A campaign has a fixed, approved voucher quantity. Creating it generates exactly that many vouchers, each with a
-- unique voucher code (printed, typed at a branch) and a unique QR identity (the QR code opens the verification
-- screen). Vouchers are never generated beyond the approved quantity; raising it needs Super Admin, a reason and an
-- audit record. Voucher types (the offers) are kept in Settings. Allocation to agents (V2), printing (V3) and
-- redemption at branches (V4) come later; their statuses already exist so the counters are complete.

-- ---------------------------------------------------------------------------
-- Permissions (Super Admin at release; can be given to other roles in Roles & permissions)
-- ---------------------------------------------------------------------------
insert into public.permissions (key, module, description, sort_order) values
  ('vouchers.read',   'vouchers', 'View voucher campaigns and vouchers', 171),
  ('vouchers.manage', 'vouchers', 'Create voucher campaigns, generate vouchers and raise quantities', 172)
on conflict (key) do nothing;

insert into public.role_permissions (role_key, permission_key, scope) values
  ('super_admin', 'vouchers.read', 'all'),
  ('super_admin', 'vouchers.manage', 'all')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.voucher_types (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique check (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  name       text not null check (length(btrim(name)) between 2 and 80),
  is_active  boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
comment on table public.voucher_types is 'Voucher offers (Settings). Codes never change; names can.';

insert into public.voucher_types (code, name, sort_order) values
  ('pay2_get1', 'Pay 2 Months, Get 1 Month Free', 1),
  ('free_activation', 'Free Activation', 2);

create table public.voucher_campaigns (
  id                uuid primary key default gen_random_uuid(),
  name              text not null unique check (length(btrim(name)) between 3 and 120),
  customer_type     text not null check (customer_type in ('new', 'existing', 'expired')),
  voucher_type_id   uuid not null references public.voucher_types (id),
  start_date        date not null,
  expiry_date       date not null,
  approved_quantity int not null check (approved_quantity between 1 and 50000),
  created_by        uuid references public.user_profiles (id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  updated_by        uuid,
  constraint voucher_campaigns_dates check (expiry_date >= start_date)
);
comment on table public.voucher_campaigns is 'Voucher campaigns with their approved (fixed) voucher quantity.';

create table public.vouchers (
  id          uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.voucher_campaigns (id),
  seq         int not null check (seq >= 1),
  code        text not null unique check (code ~ '^SG-[A-Z2-9]{5}-[A-Z2-9]{5}$'),
  qr_token    text not null unique check (qr_token ~ '^[0-9a-f]{32}$'),
  status      text not null default 'unallocated'
                check (status in ('unallocated', 'allocated', 'distributed', 'redeemed', 'revoked')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  unique (campaign_id, seq)
);
comment on table public.vouchers is
  'One row per generated voucher: unique code and QR identity, never regenerated (reprints keep them). Expired is worked out from the campaign dates.';
create index vouchers_campaign_status_idx on public.vouchers (campaign_id, status);

create table public.voucher_quantity_changes (
  id            uuid primary key default gen_random_uuid(),
  campaign_id   uuid not null references public.voucher_campaigns (id),
  from_quantity int not null,
  to_quantity   int not null check (to_quantity > from_quantity),
  reason        text not null check (length(btrim(reason)) between 5 and 500),
  changed_by    uuid not null references public.user_profiles (id),
  changed_at    timestamptz not null default now()
);
comment on table public.voucher_quantity_changes is 'Append-only: every increase of a campaign''s approved quantity, with reason and who approved it.';

create trigger voucher_types_touch before update on public.voucher_types for each row execute function app.touch_updated();
create trigger voucher_campaigns_touch before update on public.voucher_campaigns for each row execute function app.touch_updated();
create trigger vouchers_touch before update on public.vouchers for each row execute function app.touch_updated();
create trigger voucher_quantity_changes_append_only before update or delete on public.voucher_quantity_changes
  for each row execute function app.prevent_change();
create trigger voucher_quantity_changes_no_truncate before truncate on public.voucher_quantity_changes
  for each statement execute function app.prevent_change();
create trigger vouchers_no_delete before delete on public.vouchers for each row execute function app.prevent_change();

-- ---------------------------------------------------------------------------
-- Row level security: read with vouchers.read (types: also settings.manage); changes only through the functions below
-- ---------------------------------------------------------------------------
alter table public.voucher_types enable row level security;
alter table public.voucher_campaigns enable row level security;
alter table public.vouchers enable row level security;
alter table public.voucher_quantity_changes enable row level security;
revoke all on public.voucher_types, public.voucher_campaigns, public.vouchers, public.voucher_quantity_changes from public, anon, authenticated;
grant select on public.voucher_types, public.voucher_campaigns, public.vouchers, public.voucher_quantity_changes to authenticated;

create policy voucher_types_read on public.voucher_types for select to authenticated
  using (app.is_active_user() and (app.has_permission('vouchers.read') or app.has_permission('settings.manage')));
create policy voucher_campaigns_read on public.voucher_campaigns for select to authenticated
  using (app.is_active_user() and app.has_permission('vouchers.read'));
create policy vouchers_read on public.vouchers for select to authenticated
  using (app.is_active_user() and app.has_permission('vouchers.read'));
create policy voucher_quantity_changes_read on public.voucher_quantity_changes for select to authenticated
  using (app.is_active_user() and app.has_permission('vouchers.read'));

select app.enable_change_log('public.voucher_types');
select app.enable_change_log('public.voucher_campaigns');
select app.enable_change_log('public.vouchers');
select app.enable_change_log('public.voucher_quantity_changes');

-- ---------------------------------------------------------------------------
-- Generation: a readable code (SG-XXXXX-XXXXX, no 0/O/1/I) and a random QR identity, both unique
-- ---------------------------------------------------------------------------
create or replace function app.voucher_code()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';  -- 32 characters
  v_bytes bytea := uuid_send(gen_random_uuid());
  v_out text := '';
begin
  for i in 0..9 loop
    v_out := v_out || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
  end loop;
  return 'SG-' || substr(v_out, 1, 5) || '-' || substr(v_out, 6, 5);
end;
$$;

-- Adds vouchers to a campaign up to p_until (inclusive seq); never beyond the campaign's approved quantity.
create or replace function app.voucher_generate(p_campaign uuid, p_until int)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_approved int;
  v_have int;
  v_made int := 0;
begin
  select approved_quantity into v_approved from public.voucher_campaigns where id = p_campaign for update;
  if v_approved is null then raise exception 'NOT_FOUND'; end if;
  if p_until > v_approved then raise exception 'VOUCHER_OVER_QUANTITY'; end if;
  select coalesce(max(seq), 0) into v_have from public.vouchers where campaign_id = p_campaign;
  for n in (v_have + 1)..p_until loop
    loop
      begin
        insert into public.vouchers (campaign_id, seq, code, qr_token)
        values (p_campaign, n, app.voucher_code(), replace(gen_random_uuid()::text, '-', ''));
        exit;
      exception when unique_violation then
        -- a code or QR identity already exists: draw again (never reuse one)
        null;
      end;
    end loop;
    v_made := v_made + 1;
  end loop;
  return v_made;
end;
$$;

revoke execute on function app.voucher_code(), app.voucher_generate(uuid, int) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Campaigns: create (generates exactly the approved quantity), edit terms before any voucher leaves stock, raise quantity
-- ---------------------------------------------------------------------------
create or replace function app.require_vouchers_manage()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_active_user() or not app.has_permission('vouchers.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
end;
$$;
revoke execute on function app.require_vouchers_manage() from public, anon, authenticated;

create or replace function public.voucher_campaign_create(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_qty int;
  v_type uuid;
begin
  perform app.require_vouchers_manage();
  begin
    v_qty := (p ->> 'quantity')::int;
    v_type := (p ->> 'voucher_type_id')::uuid;
  exception when others then
    raise exception 'VOUCHER_INVALID';
  end;
  if v_qty is null or v_qty < 1 or v_qty > 50000 then raise exception 'VOUCHER_QUANTITY'; end if;
  if not exists (select 1 from public.voucher_types t where t.id = v_type and t.is_active) then raise exception 'VOUCHER_TYPE'; end if;
  begin
    insert into public.voucher_campaigns (name, customer_type, voucher_type_id, start_date, expiry_date, approved_quantity, created_by)
    values (btrim(p ->> 'name'), p ->> 'customer_type', v_type, (p ->> 'start_date')::date, (p ->> 'expiry_date')::date, v_qty, auth.uid())
    returning id into v_id;
  exception
    when unique_violation then raise exception 'VOUCHER_NAME_TAKEN';
    when check_violation or not_null_violation or invalid_datetime_format or datetime_field_overflow then raise exception 'VOUCHER_INVALID';
  end;
  perform app.voucher_generate(v_id, v_qty);
  perform app.log_activity('voucher.campaign_create', 'voucher_campaigns', v_id, jsonb_build_object('quantity', v_qty));
  return v_id;
end;
$$;

-- Name and dates can change at any time; customer type and offer only while no voucher has left stock.
create or replace function public.voucher_campaign_update(p_campaign uuid, p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.voucher_campaigns;
  v_type uuid;
begin
  perform app.require_vouchers_manage();
  select * into v_c from public.voucher_campaigns where id = p_campaign for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  begin
    v_type := coalesce((p ->> 'voucher_type_id')::uuid, v_c.voucher_type_id);
  exception when others then raise exception 'VOUCHER_INVALID';
  end;
  if (coalesce(p ->> 'customer_type', v_c.customer_type) <> v_c.customer_type or v_type <> v_c.voucher_type_id)
     and exists (select 1 from public.vouchers v where v.campaign_id = p_campaign and v.status <> 'unallocated') then
    raise exception 'VOUCHER_TERMS_LOCKED';
  end if;
  if v_type <> v_c.voucher_type_id and not exists (select 1 from public.voucher_types t where t.id = v_type and t.is_active) then
    raise exception 'VOUCHER_TYPE';
  end if;
  begin
    update public.voucher_campaigns set
      name = coalesce(btrim(p ->> 'name'), name),
      customer_type = coalesce(p ->> 'customer_type', customer_type),
      voucher_type_id = v_type,
      start_date = coalesce((p ->> 'start_date')::date, start_date),
      expiry_date = coalesce((p ->> 'expiry_date')::date, expiry_date)
    where id = p_campaign;
  exception
    when unique_violation then raise exception 'VOUCHER_NAME_TAKEN';
    when check_violation or invalid_datetime_format or datetime_field_overflow then raise exception 'VOUCHER_INVALID';
  end;
  perform app.log_activity('voucher.campaign_update', 'voucher_campaigns', p_campaign, '{}'::jsonb);
end;
$$;

-- Raising the approved quantity: Super Admin only, with a reason; recorded and the new vouchers generated at once.
create or replace function public.voucher_campaign_increase(p_campaign uuid, p_quantity int, p_reason text)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old int;
  v_made int;
begin
  perform app.require_vouchers_manage();
  if not exists (select 1 from public.user_roles r where r.user_id = auth.uid() and r.role_key = 'super_admin') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_reason is null or length(btrim(p_reason)) < 5 then raise exception 'VOUCHER_REASON'; end if;
  select approved_quantity into v_old from public.voucher_campaigns where id = p_campaign for update;
  if v_old is null then raise exception 'NOT_FOUND'; end if;
  if p_quantity is null or p_quantity <= v_old or p_quantity > 50000 then raise exception 'VOUCHER_QUANTITY'; end if;
  update public.voucher_campaigns set approved_quantity = p_quantity where id = p_campaign;
  insert into public.voucher_quantity_changes (campaign_id, from_quantity, to_quantity, reason, changed_by)
  values (p_campaign, v_old, p_quantity, btrim(p_reason), auth.uid());
  v_made := app.voucher_generate(p_campaign, p_quantity);
  perform app.log_activity('voucher.quantity_increase', 'voucher_campaigns', p_campaign,
    jsonb_build_object('from', v_old, 'to', p_quantity));
  return v_made;
end;
$$;

-- ---------------------------------------------------------------------------
-- The counters of every campaign (generated, allocated, unallocated, distributed, redeemed, expired, active, remaining)
-- ---------------------------------------------------------------------------
create or replace function public.voucher_campaign_summary()
returns table (
  campaign_id uuid, name text, customer_type text, voucher_type text, start_date date, expiry_date date, approved int,
  generated int, unallocated int, allocated int, distributed int, redeemed int, revoked int, expired int, active int, remaining int,
  phase text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
begin
  if not app.is_active_user() or not app.has_permission('vouchers.read') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select c.id, c.name, c.customer_type, t.name, c.start_date, c.expiry_date, c.approved_quantity,
           count(v.id)::int,
           (count(v.id) filter (where v.status = 'unallocated'))::int,
           (count(v.id) filter (where v.status = 'allocated'))::int,
           (count(v.id) filter (where v.status = 'distributed'))::int,
           (count(v.id) filter (where v.status = 'redeemed'))::int,
           (count(v.id) filter (where v.status = 'revoked'))::int,
           (count(v.id) filter (where c.expiry_date < v_today and v.status in ('unallocated', 'allocated', 'distributed')))::int,
           (count(v.id) filter (where c.expiry_date >= v_today and v.status = 'distributed'))::int,
           (count(v.id) filter (where c.expiry_date >= v_today and v.status in ('unallocated', 'allocated')))::int,
           case when v_today < c.start_date then 'upcoming' when v_today > c.expiry_date then 'ended' else 'running' end
    from public.voucher_campaigns c
    join public.voucher_types t on t.id = c.voucher_type_id
    left join public.vouchers v on v.campaign_id = c.id
    group by c.id, t.name
    order by c.start_date desc, c.name;
end;
$$;

-- ---------------------------------------------------------------------------
-- Voucher types in Settings (settings.manage)
-- ---------------------------------------------------------------------------
create or replace function public.voucher_type_save(p_id uuid, p_code text, p_name text, p_active boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.is_active_user() or not app.has_permission('settings.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  begin
    if p_id is null then
      insert into public.voucher_types (code, name, is_active, sort_order)
      values (lower(btrim(p_code)), btrim(p_name), coalesce(p_active, true), coalesce((select max(sort_order) from public.voucher_types), 0) + 1)
      returning id into v_id;
    else
      update public.voucher_types set name = btrim(p_name), is_active = coalesce(p_active, is_active) where id = p_id returning id into v_id;
      if v_id is null then raise exception 'NOT_FOUND'; end if;
    end if;
  exception
    when unique_violation then raise exception 'VOUCHER_TYPE_TAKEN';
    when check_violation or not_null_violation then raise exception 'VOUCHER_INVALID';
  end;
  perform app.log_activity('voucher.type_save', 'voucher_types', v_id, '{}'::jsonb);
  return v_id;
end;
$$;

revoke execute on function public.voucher_campaign_create(jsonb), public.voucher_campaign_update(uuid, jsonb),
  public.voucher_campaign_increase(uuid, int, text), public.voucher_campaign_summary(), public.voucher_type_save(uuid, text, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.voucher_campaign_create(jsonb), public.voucher_campaign_update(uuid, jsonb),
  public.voucher_campaign_increase(uuid, int, text), public.voucher_campaign_summary(), public.voucher_type_save(uuid, text, text, boolean)
  to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261220090000', 'vouchers');

commit;

select 'Applied 20261220090000_vouchers successfully' as result;
