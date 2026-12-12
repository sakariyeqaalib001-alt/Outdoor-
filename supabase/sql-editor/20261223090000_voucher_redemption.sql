-- =====================================================================================
-- Sogasho Outdoor — database change 20261223090000_voucher_redemption
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261223090000_voucher_redemption.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261223090000') then
    raise exception 'Already applied: 20261223090000_voucher_redemption. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261222090000') then
    raise exception 'Apply 20261222090000_voucher_print first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Voucher Management V4 — branch staff, redemption, undoing a redemption and the sale from a redeemed voucher
-- (owner "Agree, build V4", 12 Dec 2026; D-58, T-57).
--  * New roles Branch Staff and Branch Manager, each linked to one branch (user_branches). Branch Staff check and
--    redeem vouchers at their branch; a Branch Manager also sees all of the branch's redemptions and can undo one.
--    Super Admin: every branch. Nobody redeems a voucher they handed out themselves.
--  * A campaign is accepted at all branches (default) or at chosen branches.
--  * Verify (QR identity or typed code) shows Valid or the reason it is not; redeeming needs the customer's phone to
--    match, and checks again the dates, the branch and the customer type (e.g. a New-customer voucher is refused
--    once that customer has bought).
--  * Undo (reason) only while no sale has been registered from the voucher; the card goes back to "with customer".
--  * After redemption the agent who handed the voucher out registers ONE sale from it through New Sale, pre-filled
--    and linked (voucher_sales): New voucher → New sale, Existing / Expired → Retention; branch = where redeemed;
--    no Free month; paid at the branch; deadline = the last day (EAT) of the redemption month. Normal approval and
--    every sale rule apply (create_sale itself is unchanged). Redemption itself creates no sale and changes no payroll.

-- ---------------------------------------------------------------------------
-- Roles and permissions
-- ---------------------------------------------------------------------------
insert into public.roles (key, name, description, sort_order) values
  ('branch_staff',   'Branch Staff',   'Checks and redeems vouchers at their own branch.', 8),
  ('branch_manager', 'Branch Manager', 'Checks and redeems vouchers at their own branch, sees all its redemptions and can undo one.', 9)
on conflict (key) do nothing;

insert into public.permissions (key, module, description, sort_order) values
  ('vouchers.redeem',  'vouchers', 'Check and redeem vouchers at a branch', 176),
  ('vouchers.reverse', 'vouchers', 'Undo a voucher redemption (with a reason)', 177)
on conflict (key) do nothing;

insert into public.role_permissions (role_key, permission_key, scope) values
  ('super_admin',    'vouchers.redeem',  'all'),
  ('super_admin',    'vouchers.reverse', 'all'),
  ('branch_staff',   'vouchers.redeem',  'own'),
  ('branch_manager', 'vouchers.redeem',  'own'),
  ('branch_manager', 'vouchers.reverse', 'own')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- The branch of a branch user (one each)
-- ---------------------------------------------------------------------------
create table public.user_branches (
  user_id    uuid primary key references public.user_profiles (id),
  branch_id  uuid not null references public.branches (id),
  created_at timestamptz not null default now(),
  created_by uuid
);
create index user_branches_branch_idx on public.user_branches (branch_id);
comment on table public.user_branches is 'The one branch of a Branch Staff / Branch Manager user (V4, D-58). Agents have no branch (D-31).';

alter table public.user_branches enable row level security;
revoke all on public.user_branches from public, anon, authenticated;
grant select on public.user_branches to authenticated;
create policy user_branches_read on public.user_branches for select to authenticated
  using (app.is_active_user() and (user_id = auth.uid() or app.in_scope('users.read', user_id)));
select app.enable_change_log('public.user_branches');

create or replace function app.my_branch()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select ub.branch_id from public.user_branches ub join public.branches b on b.id = ub.branch_id
  where ub.user_id = auth.uid() and b.is_active
$$;
revoke all on function app.my_branch() from public, anon;

-- Set (or clear) a user's branch (users.manage).
create or replace function public.admin_set_user_branch(p_user uuid, p_branch uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_active_user() or not app.has_permission('users.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.user_profiles where id = p_user) then raise exception 'USER_NOT_FOUND'; end if;
  if p_branch is null then
    delete from public.user_branches where user_id = p_user;
  else
    if not exists (select 1 from public.branches where id = p_branch and is_active) then raise exception 'BRANCH_NOT_FOUND'; end if;
    insert into public.user_branches (user_id, branch_id, created_by) values (p_user, p_branch, auth.uid())
    on conflict (user_id) do update set branch_id = excluded.branch_id, created_by = excluded.created_by, created_at = now()
    where public.user_branches.branch_id is distinct from excluded.branch_id;
  end if;
  perform app.log_activity('users.set_branch', 'user_profiles', p_user, jsonb_build_object('branch', p_branch));
end;
$$;

-- ---------------------------------------------------------------------------
-- Branches that accept a campaign (all by default)
-- ---------------------------------------------------------------------------
alter table public.voucher_campaigns add column all_branches boolean not null default true;
comment on column public.voucher_campaigns.all_branches is 'True: every branch accepts the vouchers; false: only the branches in voucher_campaign_branches.';

create table public.voucher_campaign_branches (
  campaign_id uuid not null references public.voucher_campaigns (id),
  branch_id   uuid not null references public.branches (id),
  created_at  timestamptz not null default now(),
  created_by  uuid,
  primary key (campaign_id, branch_id)
);
comment on table public.voucher_campaign_branches is 'Branches that accept a campaign''s vouchers when it is not accepted at all branches (V4).';
alter table public.voucher_campaign_branches enable row level security;
revoke all on public.voucher_campaign_branches from public, anon, authenticated;
grant select on public.voucher_campaign_branches to authenticated;
create policy voucher_campaign_branches_read on public.voucher_campaign_branches for select to authenticated
  using (app.is_active_user() and (app.has_permission('vouchers.read') or app.has_permission('vouchers.manage')
         or app.has_permission('vouchers.redeem')));
select app.enable_change_log('public.voucher_campaign_branches');

create or replace function app.voucher_branch_ok(p_campaign uuid, p_branch uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select c.all_branches from public.voucher_campaigns c where c.id = p_campaign), false)
      or exists (select 1 from public.voucher_campaign_branches cb where cb.campaign_id = p_campaign and cb.branch_id = p_branch)
$$;
revoke all on function app.voucher_branch_ok(uuid, uuid) from public, anon;

create or replace function public.voucher_campaign_set_branches(p_campaign uuid, p_all boolean, p_branches uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_vouchers_manage();
  perform 1 from public.voucher_campaigns where id = p_campaign for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if p_all is null then raise exception 'VOUCHER_INVALID'; end if;
  if not p_all then
    if coalesce(cardinality(p_branches), 0) = 0 then raise exception 'VOUCHER_BRANCHES'; end if;
    if exists (select 1 from unnest(p_branches) b where not exists (select 1 from public.branches x where x.id = b and x.is_active)) then
      raise exception 'VOUCHER_BRANCHES';
    end if;
  end if;
  update public.voucher_campaigns set all_branches = p_all where id = p_campaign and all_branches is distinct from p_all;
  delete from public.voucher_campaign_branches
   where campaign_id = p_campaign and (p_all or not (branch_id = any (p_branches)));
  if not p_all then
    insert into public.voucher_campaign_branches (campaign_id, branch_id, created_by)
      select distinct p_campaign, b, auth.uid() from unnest(p_branches) b
    on conflict do nothing;
  end if;
  perform app.log_activity('voucher.campaign_branches', 'voucher_campaigns', p_campaign,
    jsonb_build_object('all', p_all, 'branches', case when p_all then '[]'::jsonb else to_jsonb(p_branches) end));
end;
$$;

-- ---------------------------------------------------------------------------
-- Redemption on the voucher, its history and the sale registered from it
-- ---------------------------------------------------------------------------
alter table public.vouchers
  add column redeemed_at        timestamptz,
  add column redeemed_by        uuid references public.user_profiles (id),
  add column redeemed_branch_id uuid references public.branches (id),
  add constraint vouchers_redeemed check (
    (status = 'redeemed' and redeemed_at is not null and redeemed_by is not null and redeemed_branch_id is not null)
    or (status <> 'redeemed' and redeemed_at is null and redeemed_by is null and redeemed_branch_id is null));
create index vouchers_redeemed_idx on public.vouchers (redeemed_branch_id, redeemed_at) where status = 'redeemed';

alter table public.voucher_events drop constraint voucher_events_action_check;
alter table public.voucher_events add constraint voucher_events_action_check
  check (action in ('allocated', 'taken_back', 'distributed', 'handout_cancelled', 'revoked', 'redeemed', 'redemption_reversed'));

create table public.voucher_sales (
  sale_id    uuid primary key references public.sales (id),
  voucher_id uuid not null references public.vouchers (id),
  created_at timestamptz not null default now(),
  created_by uuid not null
);
create index voucher_sales_voucher_idx on public.voucher_sales (voucher_id);
create trigger voucher_sales_append_only before update or delete on public.voucher_sales
  for each row execute function app.prevent_change();
create trigger voucher_sales_no_truncate before truncate on public.voucher_sales
  for each statement execute function app.prevent_change();
comment on table public.voucher_sales is
  'A sale registered from a redeemed voucher (V4): paid at the branch, no Free month. Append-only; a rejected sale stays linked.';
alter table public.voucher_sales enable row level security;
revoke all on public.voucher_sales from public, anon, authenticated;
grant select on public.voucher_sales to authenticated;
-- Visible to whoever may see the sale (the sales policy applies inside the sub-query).
create policy voucher_sales_read on public.voucher_sales for select to authenticated
  using (app.is_active_user() and exists (select 1 from public.sales s where s.id = voucher_sales.sale_id));
select app.enable_change_log('public.voucher_sales');

-- The live (waiting or approved) sale of a voucher, if any.
create or replace function app.voucher_live_sale(p_voucher uuid)
returns table (sale_id uuid, status text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.status from public.voucher_sales vs join public.sales s on s.id = vs.sale_id
  where vs.voucher_id = p_voucher and s.status in ('pending_approval', 'approved')
  order by s.submitted_at desc limit 1
$$;
revoke all on function app.voucher_live_sale(uuid) from public, anon;

-- In-app message to the agent when their voucher is redeemed.
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('sale_pending', 'sale_approved',
  'sale_rejected', 'switch_pending', 'switch_approved', 'switch_rejected', 'stock_to_accept', 'audit_alert', 'audit_case_assigned',
  'refund_pending', 'refund_approved', 'refund_rejected', 'refund_return',
  'leave_pending', 'leave_approved', 'leave_rejected', 'leave_cancelled', 'voucher_redeemed'));
alter table public.notifications drop constraint notifications_entity_type_check;
alter table public.notifications add constraint notifications_entity_type_check
  check (entity_type in ('sales', 'product_switches', 'stock_transfers', 'audit_cases', 'refunds', 'leave_requests', 'vouchers'));

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- Does the customer behind this phone still fit the campaign's customer type?
create or replace function app.voucher_customer_fits(p_type text, p_phone text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case p_type
    when 'new' then not k.is_existing
    when 'existing' then k.is_existing
    when 'expired' then k.is_expired
    else true end
  from app.voucher_customer_kind(p_phone) k
$$;

-- Valid, or why not: revoked · redeemed · not_given · not_started · ended · wrong_branch · customer_type.
create or replace function app.voucher_verdict(p_voucher uuid, p_branch uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when v.status = 'revoked' then 'revoked'
    when v.status = 'redeemed' then 'redeemed'
    when v.status in ('unallocated', 'allocated') then 'not_given'
    when (now() at time zone 'Africa/Mogadishu')::date < c.start_date then 'not_started'
    when (now() at time zone 'Africa/Mogadishu')::date > c.expiry_date then 'ended'
    when p_branch is not null and not app.voucher_branch_ok(c.id, p_branch) then 'wrong_branch'
    when not app.voucher_customer_fits(c.customer_type, v.customer_phone) then 'customer_type'
    else 'valid' end
  from public.vouchers v join public.voucher_campaigns c on c.id = v.campaign_id
  where v.id = p_voucher
$$;

create or replace function app.voucher_phone_masked(p_phone text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_phone is null then null else '0' || substr(p_phone, 5, 2) || ' ••• ' || right(p_phone, 4) end
$$;

-- Last day (EAT) of the month in which the voucher was redeemed: the deadline for its sale.
create or replace function app.voucher_sale_deadline(p_redeemed timestamptz)
returns date
language sql
immutable
set search_path = ''
as $$
  select (app.business_month(p_redeemed) + interval '1 month' - interval '1 day')::date
$$;

-- New voucher → New sale; Existing / Expired → Retention; All customers → Retention when the phone is already a customer's.
create or replace function app.voucher_sale_type(p_campaign_type text, p_phone text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_campaign_type = 'new' then 'new'
    when p_campaign_type in ('existing', 'expired') then 'retention'
    when exists (select 1 from public.customer_identifiers ci where ci.kind = 'phone' and ci.value = p_phone and ci.released_at is null)
      then 'retention'
    else 'new' end
$$;

revoke all on function app.voucher_customer_fits(text, text), app.voucher_verdict(uuid, uuid), app.voucher_phone_masked(text),
  app.voucher_sale_deadline(timestamptz), app.voucher_sale_type(text, text) from public, anon;

create or replace function app.require_vouchers_redeem()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_active_user() or not app.has_permission('vouchers.redeem') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
end;
$$;
revoke all on function app.require_vouchers_redeem() from public, anon;

-- ---------------------------------------------------------------------------
-- Verify: by QR identity (32 hex) or typed code
-- ---------------------------------------------------------------------------
create or replace function public.voucher_verify(p_input text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_in text := btrim(coalesce(p_input, ''));
  v_v public.vouchers;
  v_branch uuid;
  v_all boolean := coalesce(app.permission_scope('vouchers.redeem') = 'all', false);
  v_out jsonb;
begin
  perform app.require_vouchers_redeem();
  v_branch := app.my_branch();
  if lower(v_in) ~ '^[0-9a-f]{32}$' then
    select * into v_v from public.vouchers where qr_token = lower(v_in);
  else
    select * into v_v from public.vouchers where code = app.voucher_code_norm(v_in);
  end if;
  if not found then
    perform app.log_activity('voucher.verify', 'vouchers', null, jsonb_build_object('found', false));
    return jsonb_build_object('found', false);
  end if;

  select jsonb_build_object(
      'found', true,
      'id', v_v.id, 'code', v_v.code, 'seq', v_v.seq, 'status', v_v.status,
      'verdict', app.voucher_verdict(v_v.id, v_branch),
      'campaign', c.name, 'offer', t.name, 'customer_type', c.customer_type,
      'start_date', c.start_date, 'expiry_date', c.expiry_date,
      'customer_name', case when v_v.status in ('distributed', 'redeemed') then v_v.customer_name end,
      'phone_masked', case when v_v.status in ('distributed', 'redeemed') then app.voucher_phone_masked(v_v.customer_phone) end,
      'city', case when v_v.status in ('distributed', 'redeemed') then ci.name end,
      'agent', case when v_v.status in ('distributed', 'redeemed') then ag.full_name end,
      'own_card', v_v.agent_id = auth.uid(),
      'redeemed_at', v_v.redeemed_at, 'redeemed_branch', rb.name, 'redeemed_by', rp.full_name,
      'my_branch', v_branch, 'my_branch_name', (select b.name from public.branches b where b.id = v_branch),
      'choose_branch', v_all and v_branch is null,
      'all_branches', c.all_branches,
      'branches', case when c.all_branches then '[]'::jsonb else coalesce((
        select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.name)
        from public.voucher_campaign_branches cb join public.branches b on b.id = cb.branch_id
        where cb.campaign_id = c.id and b.is_active), '[]'::jsonb) end)
    into v_out
  from public.voucher_campaigns c
  join public.voucher_types t on t.id = c.voucher_type_id
  left join public.cities ci on ci.id = v_v.customer_city_id
  left join public.user_profiles ag on ag.id = v_v.agent_id
  left join public.branches rb on rb.id = v_v.redeemed_branch_id
  left join public.user_profiles rp on rp.id = v_v.redeemed_by
  where c.id = v_v.campaign_id;

  perform app.log_activity('voucher.verify', 'vouchers', v_v.id, jsonb_build_object('found', true, 'verdict', v_out ->> 'verdict'));
  return v_out;
end;
$$;

-- ---------------------------------------------------------------------------
-- Redeem (the customer's phone must match)
-- ---------------------------------------------------------------------------
create or replace function public.voucher_redeem(p_voucher uuid, p_phone text, p_branch uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_v public.vouchers;
  v_branch uuid;
  v_verdict text;
  v_phone text;
  v_branch_name text;
begin
  perform app.require_vouchers_redeem();
  -- Branch users redeem at their own branch; a Super Admin (all branches) picks the branch.
  if coalesce(app.permission_scope('vouchers.redeem') = 'all', false) then
    v_branch := coalesce(p_branch, app.my_branch());
  else
    v_branch := app.my_branch();
    if p_branch is not null and p_branch is distinct from v_branch then
      raise exception 'not allowed' using errcode = 'insufficient_privilege';
    end if;
  end if;
  select name into v_branch_name from public.branches where id = v_branch and is_active;
  if v_branch is null or v_branch_name is null then raise exception 'VOUCHER_NO_BRANCH'; end if;

  select * into v_v from public.vouchers where id = p_voucher for update;
  if not found then raise exception 'VOUCHER_INVALID'; end if;
  if v_v.agent_id = auth.uid() then raise exception 'VOUCHER_SELF'; end if;
  v_verdict := app.voucher_verdict(v_v.id, v_branch);
  if v_verdict <> 'valid' then
    raise exception '%', case v_verdict
      when 'revoked' then 'VOUCHER_REVOKED'
      when 'redeemed' then 'VOUCHER_ALREADY_REDEEMED'
      when 'not_given' then 'VOUCHER_NOT_GIVEN'
      when 'not_started' then 'VOUCHER_NOT_STARTED'
      when 'ended' then 'VOUCHER_CAMPAIGN_ENDED'
      when 'wrong_branch' then 'VOUCHER_WRONG_BRANCH'
      else 'VOUCHER_CUSTOMER_TYPE' end;
  end if;
  v_phone := app.customer_phone(p_phone);   -- INVALID_PHONE / PHONE_PREFIX
  if v_phone <> v_v.customer_phone then raise exception 'VOUCHER_PHONE_MISMATCH'; end if;

  update public.vouchers set status = 'redeemed', redeemed_at = now(), redeemed_by = auth.uid(), redeemed_branch_id = v_branch
   where id = v_v.id;
  insert into public.voucher_events (voucher_id, campaign_id, action, agent_id, actor_id, details)
    values (v_v.id, v_v.campaign_id, 'redeemed', v_v.agent_id, auth.uid(), jsonb_build_object('branch_id', v_branch));
  perform app.notify(v_v.agent_id, 'voucher_redeemed', 'vouchers', v_v.id, jsonb_build_object(
    'customer', v_v.customer_name, 'code', v_v.code, 'branch', v_branch_name,
    'deadline', to_char(app.voucher_sale_deadline(now()), 'FMDD Mon YYYY')));
  perform app.log_activity('voucher.redeem', 'vouchers', v_v.id, jsonb_build_object('campaign', v_v.campaign_id, 'branch', v_branch));
  return jsonb_build_object('redeemed_at', now(), 'branch', v_branch_name, 'code', v_v.code);
end;
$$;

-- ---------------------------------------------------------------------------
-- Undo a redemption (Branch Manager of that branch, or Super Admin), only while no sale was registered from it
-- ---------------------------------------------------------------------------
create or replace function public.voucher_redemption_reverse(p_voucher uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_v public.vouchers;
begin
  if not app.is_active_user() or not app.has_permission('vouchers.reverse') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into v_v from public.vouchers where id = p_voucher for update;
  if not found then raise exception 'VOUCHER_INVALID'; end if;
  if coalesce(app.permission_scope('vouchers.reverse'), '') <> 'all' and v_v.redeemed_branch_id is distinct from app.my_branch() then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if v_v.status <> 'redeemed' then raise exception 'VOUCHER_NOT_REDEEMED'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'VOUCHER_REASON'; end if;
  if exists (select 1 from app.voucher_live_sale(v_v.id)) then raise exception 'VOUCHER_HAS_SALE'; end if;

  insert into public.voucher_events (voucher_id, campaign_id, action, agent_id, reason, actor_id, details)
    values (v_v.id, v_v.campaign_id, 'redemption_reversed', v_v.agent_id, btrim(p_reason), auth.uid(),
            jsonb_build_object('redeemed_at', v_v.redeemed_at, 'branch_id', v_v.redeemed_branch_id, 'redeemed_by', v_v.redeemed_by));
  update public.vouchers set status = 'distributed', redeemed_at = null, redeemed_by = null, redeemed_branch_id = null
   where id = v_v.id;
  perform app.log_activity('voucher.redemption_reverse', 'vouchers', v_v.id,
    jsonb_build_object('campaign', v_v.campaign_id, 'reason', btrim(p_reason)));
end;
$$;

-- ---------------------------------------------------------------------------
-- Redemptions list: Super Admin all branches · Branch Manager their branch · Branch Staff their own
-- ---------------------------------------------------------------------------
create or replace function public.voucher_redemptions(p_from date, p_to date)
returns table (voucher_id uuid, code text, seq int, campaign text, offer text, customer_name text, phone_masked text, city text,
               branch text, redeemed_at timestamptz, redeemed_by text, agent text, sale_state text, deadline date, can_reverse boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_all boolean := coalesce(app.permission_scope('vouchers.redeem') = 'all', false);
  v_manager boolean := app.has_permission('vouchers.reverse');
  v_reverse_all boolean := coalesce(app.permission_scope('vouchers.reverse') = 'all', false);
  v_branch uuid := app.my_branch();
  v_month date := app.business_month(now());
begin
  perform app.require_vouchers_redeem();
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'VOUCHER_INVALID'; end if;
  return query
    select v.id, v.code, v.seq, c.name, t.name, v.customer_name, app.voucher_phone_masked(v.customer_phone), ci.name,
           b.name, v.redeemed_at, rp.full_name, ag.full_name,
           case when ls.status = 'approved' then 'approved' when ls.status = 'pending_approval' then 'pending'
                when app.business_month(v.redeemed_at) < v_month then 'missed' else 'open' end,
           app.voucher_sale_deadline(v.redeemed_at),
           v_manager and ls.sale_id is null and (v_reverse_all or v.redeemed_branch_id = v_branch)
    from public.vouchers v
    join public.voucher_campaigns c on c.id = v.campaign_id
    join public.voucher_types t on t.id = c.voucher_type_id
    join public.branches b on b.id = v.redeemed_branch_id
    left join public.cities ci on ci.id = v.customer_city_id
    left join public.user_profiles rp on rp.id = v.redeemed_by
    left join public.user_profiles ag on ag.id = v.agent_id
    left join lateral app.voucher_live_sale(v.id) ls on true
    where v.status = 'redeemed'
      and (v.redeemed_at at time zone 'Africa/Mogadishu')::date between p_from and p_to
      and (v_all or (v_manager and v.redeemed_branch_id = v_branch) or v.redeemed_by = auth.uid())
    order by v.redeemed_at desc
    limit 2000;
end;
$$;

-- Redeemed vouchers of a campaign by branch (campaign page).
create or replace function public.voucher_campaign_branch_counts(p_campaign uuid)
returns table (branch text, redeemed int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.is_active_user() or not (app.has_permission('vouchers.manage') or app.has_permission('vouchers.allocate')) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select b.name, count(*)::int
    from public.vouchers v join public.branches b on b.id = v.redeemed_branch_id
    where v.campaign_id = p_campaign and v.status = 'redeemed'
      and (app.permission_scope('vouchers.allocate') = 'all' or app.has_permission('vouchers.manage') or app.in_scope('vouchers.allocate', v.agent_id))
    group by b.name
    order by count(*) desc, b.name;
end;
$$;

-- ---------------------------------------------------------------------------
-- The agent's redeemed vouchers ("Redeemed — register sale")
-- ---------------------------------------------------------------------------
create or replace function public.voucher_my_redeemed()
returns table (voucher_id uuid, code text, seq int, campaign text, offer text, customer_name text, customer_phone text,
               branch text, redeemed_at timestamptz, deadline date, sale_id uuid, state text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_month date := app.business_month(now());
begin
  if not app.is_active_user() or not app.has_permission('vouchers.distribute') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select v.id, v.code, v.seq, c.name, t.name, v.customer_name, v.customer_phone, b.name, v.redeemed_at,
           app.voucher_sale_deadline(v.redeemed_at), ls.sale_id,
           case when ls.status = 'approved' then 'approved' when ls.status = 'pending_approval' then 'pending'
                when app.business_month(v.redeemed_at) < v_month then 'missed' else 'open' end
    from public.vouchers v
    join public.voucher_campaigns c on c.id = v.campaign_id
    join public.voucher_types t on t.id = c.voucher_type_id
    join public.branches b on b.id = v.redeemed_branch_id
    left join lateral app.voucher_live_sale(v.id) ls on true
    where v.agent_id = auth.uid() and v.status = 'redeemed'
    order by v.redeemed_at desc;
end;
$$;

-- What New Sale is filled with (the agent who handed it out; redeemed; this month; no live sale).
create or replace function app.voucher_for_sale(p_voucher uuid, p_lock boolean)
returns public.vouchers
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_v public.vouchers;
begin
  if p_lock then
    select * into v_v from public.vouchers where id = p_voucher for update;
  else
    select * into v_v from public.vouchers where id = p_voucher;
  end if;
  if not found or v_v.agent_id is distinct from auth.uid() then raise exception 'VOUCHER_NOT_YOURS'; end if;
  if v_v.status <> 'redeemed' then raise exception 'VOUCHER_NOT_REDEEMED'; end if;
  if app.business_month(now()) <> app.business_month(v_v.redeemed_at) then raise exception 'VOUCHER_SALE_DEADLINE'; end if;
  if exists (select 1 from app.voucher_live_sale(v_v.id)) then raise exception 'VOUCHER_SALE_EXISTS'; end if;
  return v_v;
end;
$$;
revoke all on function app.voucher_for_sale(uuid, boolean) from public, anon;

create or replace function public.voucher_sale_prefill(p_voucher uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_v public.vouchers;
  v_c public.voucher_campaigns;
  v_type text;
  v_customer uuid;
begin
  if not app.is_active_user() or not app.has_permission('sales.create') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  v_v := app.voucher_for_sale(p_voucher, false);
  select * into v_c from public.voucher_campaigns where id = v_v.campaign_id;
  v_type := app.voucher_sale_type(v_c.customer_type, v_v.customer_phone);
  select customer_id into v_customer from public.customer_identifiers
   where kind = 'phone' and value = v_v.customer_phone and released_at is null limit 1;
  return jsonb_build_object(
    'voucher_id', v_v.id, 'code', v_v.code, 'campaign', v_c.name,
    'offer', (select t.name from public.voucher_types t where t.id = v_c.voucher_type_id),
    'customer_type', v_type,
    'full_name', coalesce(case when v_type = 'retention' then (select full_name from public.customers where id = v_customer) end, v_v.customer_name),
    'phone', v_v.customer_phone,
    'index', case when v_customer is not null then app.current_identifier(v_customer, 'index') end,
    'city_id', v_v.customer_city_id,
    'branch_id', v_v.redeemed_branch_id,
    'branch', (select b.name from public.branches b where b.id = v_v.redeemed_branch_id),
    'deadline', app.voucher_sale_deadline(v_v.redeemed_at));
end;
$$;

-- Register the sale: the voucher fixes the customer type, phone, branch and "no Free month"; everything else is the
-- normal New Sale (public.create_sale runs every rule). The sale is linked to the voucher in the same transaction.
create or replace function public.voucher_create_sale(p_voucher uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_v public.vouchers;
  v_c public.voucher_campaigns;
  v_request uuid;
  v_linked uuid;
  v_result jsonb;
begin
  if not app.is_active_user() or not app.has_permission('sales.create') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  begin
    v_request := (p ->> 'client_request_id')::uuid;
  exception when others then
    raise exception 'INVALID_REQUEST';
  end;
  if v_request is null then raise exception 'INVALID_REQUEST'; end if;
  -- The same form sent again returns the first result.
  select vs.voucher_id into v_linked from public.sales s join public.voucher_sales vs on vs.sale_id = s.id
   where s.client_request_id = v_request and s.agent_id = auth.uid();
  if found then
    if v_linked <> p_voucher then raise exception 'INVALID_REQUEST'; end if;
    return public.create_sale(p);
  end if;

  v_v := app.voucher_for_sale(p_voucher, true);
  select * into v_c from public.voucher_campaigns where id = v_v.campaign_id;
  v_result := public.create_sale(p || jsonb_build_object(
    'customer_type', app.voucher_sale_type(v_c.customer_type, v_v.customer_phone),
    'phone', v_v.customer_phone,
    'branch_id', v_v.redeemed_branch_id,
    'free_month', false));
  if v_result ->> 'status' = 'ok' then
    if coalesce((v_result ->> 'existing')::boolean, false) then raise exception 'INVALID_REQUEST'; end if;
    insert into public.voucher_sales (sale_id, voucher_id, created_by) values ((v_result ->> 'sale_id')::uuid, v_v.id, auth.uid());
    perform app.log_activity('voucher.sale', 'vouchers', v_v.id, jsonb_build_object('sale', v_result ->> 'sale_id'));
  end if;
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on function public.admin_set_user_branch(uuid, uuid), public.voucher_campaign_set_branches(uuid, boolean, uuid[]),
  public.voucher_verify(text), public.voucher_redeem(uuid, text, uuid), public.voucher_redemption_reverse(uuid, text),
  public.voucher_redemptions(date, date), public.voucher_campaign_branch_counts(uuid), public.voucher_my_redeemed(),
  public.voucher_sale_prefill(uuid), public.voucher_create_sale(uuid, jsonb)
  from public, anon;
grant execute on function public.admin_set_user_branch(uuid, uuid), public.voucher_campaign_set_branches(uuid, boolean, uuid[]),
  public.voucher_verify(text), public.voucher_redeem(uuid, text, uuid), public.voucher_redemption_reverse(uuid, text),
  public.voucher_redemptions(date, date), public.voucher_campaign_branch_counts(uuid), public.voucher_my_redeemed(),
  public.voucher_sale_prefill(uuid), public.voucher_create_sale(uuid, jsonb)
  to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261223090000', 'voucher_redemption');

commit;

select 'Applied 20261223090000_voucher_redemption successfully' as result;
