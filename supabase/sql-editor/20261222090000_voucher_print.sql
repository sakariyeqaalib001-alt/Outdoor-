-- =====================================================================================
-- Sogasho Outdoor — database change 20261222090000_voucher_print
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261222090000_voucher_print.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261222090000') then
    raise exception 'Already applied: 20261222090000_voucher_print. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261221090000') then
    raise exception 'Apply 20261221090000_voucher_distribution first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Voucher Management V3 — Design & Print and print batches (owner, 12 Dec 2026; D-58, T-56).
--  * Super Admin (vouchers.print) makes a print batch for a campaign: blank cards (any card not yet printed) or
--    personalised cards (cards already handed to a customer, not yet printed). The design, card size, print layout and
--    the campaign wording are frozen in the batch, so its PDF can be downloaded again at any time and is always the same.
--  * Status: generated → sent to printer → printed (with the quantity really printed); cancelled before printing frees
--    its cards for a new batch.
--  * Reprints keep the original voucher codes and QR identities: a reprint batch copies the original batch's look and
--    lists the chosen cards again, with a reason. New voucher identities are never made for a reprint.
--  * Printing is separate from the voucher status (stock / allocated / given / redeemed); nothing here changes a voucher.
--  * The QR code holds <QR web address>/vouchers/verify/<QR identity>. The address is set in Print settings; a final
--    batch cannot be made without it (the preview can).
--  * At most 2,000 cards in one batch (one PDF a browser and a printing company can handle); bigger runs are split.
--  * Campaign artwork (optional, PNG / JPG ≤ 5 MB) lives in the private Storage bucket voucher-artwork.

-- ---------------------------------------------------------------------------
-- Permission (Super Admin at release; can be given to other roles in Roles & permissions)
-- ---------------------------------------------------------------------------
insert into public.permissions (key, module, description, sort_order) values
  ('vouchers.print', 'vouchers', 'Design and print voucher cards and manage print batches', 175)
on conflict (key) do nothing;

insert into public.role_permissions (role_key, permission_key, scope) values
  ('super_admin', 'vouchers.print', 'all')
on conflict do nothing;

create or replace function app.require_vouchers_print()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_active_user() or not app.has_permission('vouchers.print') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
end;
$$;
revoke execute on function app.require_vouchers_print() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Print settings (one row): QR web address and the default print layout for new batches
-- ---------------------------------------------------------------------------
create table public.voucher_print_settings (
  id          boolean primary key default true check (id),
  qr_base_url text check (qr_base_url is null
                 or qr_base_url ~ '^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:[0-9]{2,5})?$'),
  bleed_mm    numeric(3, 1) not null default 3 check (bleed_mm between 0 and 5),
  safe_mm     numeric(3, 1) not null default 3 check (safe_mm between 2 and 6),
  gap_mm      numeric(3, 1) not null default 4 check (gap_mm between 0 and 10),
  crop_marks  boolean not null default true,
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);
comment on table public.voucher_print_settings is
  'Voucher printing: the QR web address printed in every QR code, and the default bleed, safe margin, gap and cutting marks.';
insert into public.voucher_print_settings (id) values (true);

create trigger voucher_print_settings_touch before update on public.voucher_print_settings
  for each row execute function app.touch_updated();
create trigger voucher_print_settings_no_delete before delete on public.voucher_print_settings
  for each row execute function app.prevent_change();

-- ---------------------------------------------------------------------------
-- Campaign artwork (optional picture for the front of the card)
-- ---------------------------------------------------------------------------
alter table public.voucher_campaigns
  add column artwork_path text check (artwork_path is null or artwork_path ~ '^campaign/[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg)$');

-- ---------------------------------------------------------------------------
-- Print batches and the cards in each batch
-- ---------------------------------------------------------------------------
create table public.voucher_print_batches (
  id               uuid primary key default gen_random_uuid(),
  batch_no         int generated always as identity unique,
  campaign_id      uuid not null references public.voucher_campaigns (id),
  kind             text not null check (kind in ('original', 'reprint')),
  reprint_of       uuid references public.voucher_print_batches (id),
  reprint_reason   text check (reprint_reason is null or length(btrim(reprint_reason)) between 5 and 500),
  personalised     boolean not null,
  design           jsonb not null,
  layout           jsonb not null,
  content          jsonb not null,
  card_count       int not null check (card_count between 1 and 2000),
  status           text not null default 'generated' check (status in ('generated', 'sent', 'printed', 'cancelled')),
  printed_quantity int check (printed_quantity is null or printed_quantity >= 0),
  sent_at          timestamptz,
  sent_by          uuid references public.user_profiles (id),
  printed_at       timestamptz,
  printed_by       uuid references public.user_profiles (id),
  cancelled_at     timestamptz,
  cancelled_by     uuid references public.user_profiles (id),
  cancel_reason    text check (cancel_reason is null or length(btrim(cancel_reason)) between 5 and 500),
  created_by       uuid not null references public.user_profiles (id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  updated_by       uuid,
  constraint voucher_print_batches_reprint check ((kind = 'reprint') = (reprint_of is not null and reprint_reason is not null)),
  constraint voucher_print_batches_status check (
    (status = 'printed') = (printed_at is not null and printed_quantity is not null)
    and (status = 'cancelled') = (cancelled_at is not null and cancel_reason is not null))
);
comment on table public.voucher_print_batches is
  'Voucher print batches (V3): frozen design, card size, layout and wording; status generated → sent → printed, or cancelled.';
create index voucher_print_batches_campaign_idx on public.voucher_print_batches (campaign_id, created_at desc);

create table public.voucher_print_items (
  batch_id      uuid not null references public.voucher_print_batches (id),
  voucher_id    uuid not null references public.vouchers (id),
  print_order   int not null check (print_order >= 1),
  customer_name text,
  phone_masked  text,
  city_name     text,
  agent_name    text,
  primary key (batch_id, voucher_id),
  unique (batch_id, print_order)
);
comment on table public.voucher_print_items is
  'Append-only: the cards in a print batch, in print order. Personalised batches keep the printed customer details (phone masked).';
create index voucher_print_items_voucher_idx on public.voucher_print_items (voucher_id);

create trigger voucher_print_batches_touch before update on public.voucher_print_batches
  for each row execute function app.touch_updated();
create trigger voucher_print_batches_no_delete before delete on public.voucher_print_batches
  for each row execute function app.prevent_change();
create trigger voucher_print_items_append_only before update or delete on public.voucher_print_items
  for each row execute function app.prevent_change();
create trigger voucher_print_items_no_truncate before truncate on public.voucher_print_items
  for each statement execute function app.prevent_change();

-- ---------------------------------------------------------------------------
-- Row level security: read with vouchers.print; every change goes through the functions below
-- ---------------------------------------------------------------------------
alter table public.voucher_print_settings enable row level security;
alter table public.voucher_print_batches enable row level security;
alter table public.voucher_print_items enable row level security;
revoke all on public.voucher_print_settings, public.voucher_print_batches, public.voucher_print_items from public, anon, authenticated;
grant select on public.voucher_print_settings, public.voucher_print_batches, public.voucher_print_items to authenticated;

create policy voucher_print_settings_read on public.voucher_print_settings for select to authenticated
  using (app.is_active_user() and app.has_permission('vouchers.print'));
create policy voucher_print_batches_read on public.voucher_print_batches for select to authenticated
  using (app.is_active_user() and app.has_permission('vouchers.print'));
create policy voucher_print_items_read on public.voucher_print_items for select to authenticated
  using (app.is_active_user() and app.has_permission('vouchers.print'));

select app.enable_change_log('public.voucher_print_settings');
select app.enable_change_log('public.voucher_print_batches');
select app.enable_change_log('public.voucher_print_items');

-- ---------------------------------------------------------------------------
-- Print settings
-- ---------------------------------------------------------------------------
create or replace function public.voucher_print_settings_save(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text := nullif(lower(btrim(coalesce(p ->> 'qr_base_url', ''))), '');
begin
  perform app.require_vouchers_print();
  v_url := rtrim(v_url, '/');
  begin
    update public.voucher_print_settings
       set qr_base_url = v_url,
           bleed_mm = (p ->> 'bleed_mm')::numeric,
           safe_mm = (p ->> 'safe_mm')::numeric,
           gap_mm = (p ->> 'gap_mm')::numeric,
           crop_marks = coalesce((p ->> 'crop_marks')::boolean, true),
           updated_by = auth.uid()
     where id;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
    raise exception 'VOUCHER_PRINT_SETTINGS';
  end;
  perform app.log_activity('voucher.print_settings', 'voucher_print_settings', null, jsonb_build_object('qr_base_url', v_url));
end;
$$;

-- ---------------------------------------------------------------------------
-- Campaign artwork: the file is uploaded to the private bucket first, then recorded here (checked again)
-- ---------------------------------------------------------------------------
create or replace function public.voucher_campaign_artwork_set(p_campaign uuid, p_path text, p_mime text, p_size int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_found boolean := true;
begin
  perform app.require_vouchers_print();
  if not exists (select 1 from public.voucher_campaigns where id = p_campaign) then raise exception 'NOT_FOUND'; end if;
  if p_path is null or p_path !~ ('^campaign/' || p_campaign::text || '/[0-9a-f-]{36}\.(png|jpg)$') then raise exception 'FILE_INVALID'; end if;
  if p_mime is null or p_mime not in ('image/png', 'image/jpeg') or (p_mime = 'image/png') <> (p_path like '%.png') then
    raise exception 'FILE_TYPE';
  end if;
  if p_size is null or p_size < 1 or p_size > 5242880 then raise exception 'FILE_SIZE'; end if;
  if to_regclass('storage.objects') is not null then
    execute 'select exists (select 1 from storage.objects o where o.bucket_id = $1 and o.name = $2)' into v_found using 'voucher-artwork', p_path;
    if not v_found then raise exception 'FILE_MISSING'; end if;
  end if;
  update public.voucher_campaigns set artwork_path = p_path, updated_by = auth.uid() where id = p_campaign;
  perform app.log_activity('voucher.artwork_set', 'voucher_campaigns', p_campaign, jsonb_build_object('size', p_size));
end;
$$;

create or replace function public.voucher_campaign_artwork_clear(p_campaign uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_vouchers_print();
  update public.voucher_campaigns set artwork_path = null, updated_by = auth.uid() where id = p_campaign;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform app.log_activity('voucher.artwork_clear', 'voucher_campaigns', p_campaign, '{}'::jsonb);
end;
$$;

-- The private bucket and its policies (Supabase Storage). Old artwork files are kept: batches made earlier point to them.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public) values ('voucher-artwork', 'voucher-artwork', false)
    on conflict (id) do update set public = false;
    if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'file_size_limit')
       and exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'allowed_mime_types') then
      execute $q$update storage.buckets set file_size_limit = 5242880, allowed_mime_types = array['image/jpeg', 'image/png']
                 where id = 'voucher-artwork'$q$;
    end if;
  end if;
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists voucher_artwork_read on storage.objects';
    execute $q$create policy voucher_artwork_read on storage.objects for select to authenticated
                 using (bucket_id = 'voucher-artwork' and app.is_active_user() and app.has_permission('vouchers.print'))$q$;
    execute 'drop policy if exists voucher_artwork_upload on storage.objects';
    execute $q$create policy voucher_artwork_upload on storage.objects for insert to authenticated
                 with check (bucket_id = 'voucher-artwork' and app.is_active_user() and app.has_permission('vouchers.print')
                             and name ~ '^campaign/[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg)$')$q$;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Campaigns as the print page sees them: how many cards are printed and how many can still be printed
-- ---------------------------------------------------------------------------
create or replace function public.voucher_print_campaigns()
returns table (
  campaign_id uuid, name text, offer text, start_date date, expiry_date date, ended boolean, generated int,
  printed int, blank_ready int, personal_ready int, artwork_path text, last_design jsonb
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
  perform app.require_vouchers_print();
  return query
    select c.id, c.name, t.name, c.start_date, c.expiry_date, c.expiry_date < v_today,
           count(v.id)::int,
           count(v.id) filter (where pr.voucher_id is not null)::int,
           count(v.id) filter (where pr.voucher_id is null and v.status in ('unallocated', 'allocated', 'distributed'))::int,
           count(v.id) filter (where pr.voucher_id is null and v.status = 'distributed')::int,
           c.artwork_path,
           (select b.design from public.voucher_print_batches b where b.campaign_id = c.id and b.kind = 'original'
             order by b.created_at desc limit 1)
    from public.voucher_campaigns c
    join public.voucher_types t on t.id = c.voucher_type_id
    left join public.vouchers v on v.campaign_id = c.id
    left join lateral (
      select i.voucher_id from public.voucher_print_items i
      join public.voucher_print_batches b on b.id = i.batch_id and b.status <> 'cancelled'
      where i.voucher_id = v.id limit 1
    ) pr on true
    group by c.id, t.name
    order by c.expiry_date < v_today, c.start_date desc, c.name;
end;
$$;

-- The cards that can go in a new batch: not yet in a batch that is still going (any not cancelled), in card-number
-- order between p_from and p_to. Blank: any card not redeemed or revoked. Personalised: cards handed to a customer.
create or replace function app.voucher_print_candidates(p_campaign uuid, p_personalised boolean, p_from int, p_to int)
returns table (voucher_id uuid, seq int, code text, qr_token text, customer_name text, phone_masked text, city_name text, agent_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select v.id, v.seq, v.code, v.qr_token,
         case when p_personalised then v.customer_name end,
         case when p_personalised and v.customer_phone is not null
              then '0' || substr(v.customer_phone, 5, 2) || ' ••• ' || right(v.customer_phone, 4) end,
         case when p_personalised then ci.name end,
         case when p_personalised then ag.full_name end
  from public.vouchers v
  left join public.cities ci on ci.id = v.customer_city_id
  left join public.user_profiles ag on ag.id = v.agent_id
  where v.campaign_id = p_campaign
    and v.seq between coalesce(p_from, 1) and coalesce(p_to, 2147483647)
    and (case when p_personalised then v.status = 'distributed' else v.status in ('unallocated', 'allocated', 'distributed') end)
    and not exists (
      select 1 from public.voucher_print_items i
      join public.voucher_print_batches b on b.id = i.batch_id and b.status <> 'cancelled'
      where i.voucher_id = v.id)
  order by v.seq
$$;
revoke execute on function app.voucher_print_candidates(uuid, boolean, int, int) from public, anon, authenticated;

-- For the form and the preview: how many cards the choice gives, and the first p_limit of them.
create or replace function public.voucher_print_select(p_campaign uuid, p_personalised boolean, p_from int, p_to int, p_limit int)
returns table (total int, voucher_id uuid, seq int, code text, qr_token text, customer_name text, phone_masked text, city_name text, agent_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_vouchers_print();
  return query
    select (count(*) over ())::int, c.* from app.voucher_print_candidates(p_campaign, p_personalised, p_from, p_to) c
    order by c.seq
    limit greatest(least(coalesce(p_limit, 1), 100), 1);
end;
$$;

-- ---------------------------------------------------------------------------
-- Checking the design and layout sent by the form
-- ---------------------------------------------------------------------------
create or replace function app.voucher_print_design(p jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_fields jsonb := coalesce(p -> 'fields', '[]'::jsonb);
  v_headline text := btrim(coalesce(p ->> 'headline', ''));
  v_description text := btrim(coalesce(p ->> 'description', ''));
begin
  if jsonb_typeof(p) is distinct from 'object'
     or coalesce(p ->> 'template', '') not in ('ticket', 'form', 'artwork')
     or coalesce(p ->> 'color', '') not in ('green900', 'green700', 'blue700', 'purple700', 'pink700', 'orange700')
     or jsonb_typeof(v_fields) <> 'array'
     or exists (select 1 from jsonb_array_elements_text(v_fields) f where f not in ('name', 'phone', 'city', 'agent'))
     or length(v_headline) not between 2 and 60
     or length(v_description) > 160
     or jsonb_typeof(coalesce(p -> 'back', 'true'::jsonb)) <> 'boolean' then
    raise exception 'VOUCHER_PRINT_DESIGN';
  end if;
  return jsonb_build_object(
    'template', p ->> 'template', 'color', p ->> 'color',
    'fields', (select coalesce(jsonb_agg(distinct f), '[]'::jsonb) from jsonb_array_elements_text(v_fields) f),
    'headline', v_headline, 'description', v_description, 'back', coalesce((p ->> 'back')::boolean, true));
end;
$$;

create or replace function app.voucher_print_layout(p jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_bleed numeric;
  v_safe numeric;
  v_gap numeric;
begin
  begin
    v_bleed := round((p ->> 'bleed_mm')::numeric, 1);
    v_safe := round((p ->> 'safe_mm')::numeric, 1);
    v_gap := round((p ->> 'gap_mm')::numeric, 1);
  exception when others then
    raise exception 'VOUCHER_PRINT_LAYOUT';
  end;
  if jsonb_typeof(p) is distinct from 'object' or coalesce(p ->> 'size', '') not in ('iso', 'us')
     or v_bleed is null or v_bleed not between 0 and 5 or v_safe is null or v_safe not between 2 and 6
     or v_gap is null or v_gap not between 0 and 10 or jsonb_typeof(p -> 'crop_marks') is distinct from 'boolean' then
    raise exception 'VOUCHER_PRINT_LAYOUT';
  end if;
  return jsonb_build_object('size', p ->> 'size', 'bleed_mm', v_bleed, 'safe_mm', v_safe, 'gap_mm', v_gap,
                            'crop_marks', (p ->> 'crop_marks')::boolean);
end;
$$;
revoke execute on function app.voucher_print_design(jsonb), app.voucher_print_layout(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Make a batch (after the preview): the chosen cards, the frozen design, layout and wording
-- ---------------------------------------------------------------------------
create or replace function public.voucher_print_batch_create(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_campaign uuid;
  v_personalised boolean;
  v_from int;
  v_to int;
  v_c record;
  v_design jsonb;
  v_layout jsonb;
  v_url text;
  v_id uuid;
  v_count int;
begin
  perform app.require_vouchers_print();
  begin
    v_campaign := (p ->> 'campaign_id')::uuid;
    v_personalised := coalesce((p ->> 'personalised')::boolean, false);
    v_from := (p ->> 'from_seq')::int;
    v_to := (p ->> 'to_seq')::int;
  exception when others then
    raise exception 'VOUCHER_INVALID';
  end;
  if v_from is not null and v_to is not null and v_from > v_to then raise exception 'VOUCHER_PRINT_RANGE'; end if;
  -- one batch at a time per campaign, so two batches never take the same card
  select c.id, c.name, c.start_date, c.expiry_date, c.artwork_path, t.name as offer
    into v_c
    from public.voucher_campaigns c join public.voucher_types t on t.id = c.voucher_type_id
   where c.id = v_campaign
   for update of c;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_c.expiry_date < v_today then raise exception 'VOUCHER_CAMPAIGN_ENDED'; end if;
  select qr_base_url into v_url from public.voucher_print_settings where id;
  if v_url is null then raise exception 'VOUCHER_QR_ADDRESS'; end if;
  v_design := app.voucher_print_design(p -> 'design');
  v_layout := app.voucher_print_layout(p -> 'layout');

  insert into public.voucher_print_batches (campaign_id, kind, personalised, design, layout, content, card_count, created_by)
  values (v_campaign, 'original', v_personalised, v_design, v_layout,
          jsonb_build_object('campaign_name', v_c.name, 'offer', v_c.offer, 'start_date', v_c.start_date,
                             'expiry_date', v_c.expiry_date, 'qr_base_url', v_url,
                             'artwork_path', case when v_design ->> 'template' = 'artwork' then v_c.artwork_path end),
          1, v_me)
  returning id into v_id;

  insert into public.voucher_print_items (batch_id, voucher_id, print_order, customer_name, phone_masked, city_name, agent_name)
  select v_id, c.voucher_id, row_number() over (order by c.seq), c.customer_name, c.phone_masked, c.city_name, c.agent_name
  from app.voucher_print_candidates(v_campaign, v_personalised, v_from, v_to) c;
  get diagnostics v_count = row_count;
  if v_count = 0 then raise exception 'VOUCHER_PRINT_EMPTY'; end if;
  -- one PDF stays a size a browser and a printing company can handle
  if v_count > 2000 then raise exception 'VOUCHER_PRINT_TOO_MANY'; end if;

  update public.voucher_print_batches set card_count = v_count where id = v_id;
  perform app.log_activity('voucher.print_batch', 'voucher_print_batches', v_id,
    jsonb_build_object('campaign', v_campaign, 'cards', v_count, 'personalised', v_personalised));
  return v_id;
end;
$$;

-- Reprint chosen cards of a batch with the same codes, QR identities, look and wording. p_seqs = card numbers.
create or replace function public.voucher_print_reprint(p_batch uuid, p_seqs int[], p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.voucher_print_batches;
  v_id uuid;
  v_count int;
  v_wanted int;
begin
  perform app.require_vouchers_print();
  select * into v_b from public.voucher_print_batches where id = p_batch for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_b.status = 'cancelled' then raise exception 'VOUCHER_PRINT_STATUS'; end if;
  if length(btrim(coalesce(p_reason, ''))) not between 5 and 500 then raise exception 'VOUCHER_REASON'; end if;
  select count(distinct s) into v_wanted from unnest(coalesce(p_seqs, '{}'::int[])) s;
  if v_wanted = 0 then raise exception 'VOUCHER_PRINT_EMPTY'; end if;
  if v_wanted > 2000 then raise exception 'VOUCHER_PRINT_TOO_MANY'; end if;
  -- every chosen card must be in this batch
  if exists (
    select 1 from unnest(p_seqs) s
    where not exists (select 1 from public.voucher_print_items i join public.vouchers v on v.id = i.voucher_id
                      where i.batch_id = p_batch and v.seq = s)
  ) then
    raise exception 'VOUCHER_PRINT_NOT_IN_BATCH';
  end if;

  insert into public.voucher_print_batches (campaign_id, kind, reprint_of, reprint_reason, personalised, design, layout, content, card_count, created_by)
  values (v_b.campaign_id, 'reprint', v_b.id, btrim(p_reason), v_b.personalised, v_b.design, v_b.layout, v_b.content, 1, auth.uid())
  returning id into v_id;

  insert into public.voucher_print_items (batch_id, voucher_id, print_order, customer_name, phone_masked, city_name, agent_name)
  select v_id, i.voucher_id, row_number() over (order by v.seq), i.customer_name, i.phone_masked, i.city_name, i.agent_name
  from public.voucher_print_items i join public.vouchers v on v.id = i.voucher_id
  where i.batch_id = p_batch and v.seq = any (p_seqs);
  get diagnostics v_count = row_count;

  update public.voucher_print_batches set card_count = v_count where id = v_id;
  perform app.log_activity('voucher.print_reprint', 'voucher_print_batches', v_id,
    jsonb_build_object('reprint_of', v_b.id, 'cards', v_count));
  return v_id;
end;
$$;

-- generated → sent → printed (with the quantity printed); cancelled (with a reason) before it is printed.
create or replace function public.voucher_print_batch_mark(p_batch uuid, p_action text, p_quantity int default null, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.voucher_print_batches;
begin
  perform app.require_vouchers_print();
  select * into v_b from public.voucher_print_batches where id = p_batch for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  case p_action
    when 'sent' then
      if v_b.status <> 'generated' then raise exception 'VOUCHER_PRINT_STATUS'; end if;
      update public.voucher_print_batches set status = 'sent', sent_at = now(), sent_by = auth.uid(), updated_by = auth.uid() where id = p_batch;
    when 'printed' then
      if v_b.status not in ('generated', 'sent') then raise exception 'VOUCHER_PRINT_STATUS'; end if;
      if p_quantity is null or p_quantity < 0 or p_quantity > v_b.card_count then raise exception 'VOUCHER_PRINT_QUANTITY'; end if;
      update public.voucher_print_batches
         set status = 'printed', printed_at = now(), printed_by = auth.uid(), printed_quantity = p_quantity, updated_by = auth.uid()
       where id = p_batch;
    when 'cancel' then
      if v_b.status not in ('generated', 'sent') then raise exception 'VOUCHER_PRINT_STATUS'; end if;
      if length(btrim(coalesce(p_reason, ''))) not between 5 and 500 then raise exception 'VOUCHER_REASON'; end if;
      update public.voucher_print_batches
         set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = btrim(p_reason), updated_by = auth.uid()
       where id = p_batch;
    else
      raise exception 'VOUCHER_INVALID';
  end case;
  perform app.log_activity('voucher.print_' || p_action, 'voucher_print_batches', p_batch,
    jsonb_strip_nulls(jsonb_build_object('quantity', p_quantity)));
end;
$$;

-- ---------------------------------------------------------------------------
-- Lists for the pages, and the cards of a batch for its PDF (each download is logged)
-- ---------------------------------------------------------------------------
create or replace function public.voucher_print_batches_list(p_campaign uuid default null)
returns table (
  batch_id uuid, batch_no int, campaign_id uuid, campaign_name text, kind text, reprint_of_no int, personalised boolean,
  design jsonb, layout jsonb, card_count int, first_seq int, last_seq int, status text, printed_quantity int,
  created_at timestamptz, created_by_name text, reprints int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_vouchers_print();
  return query
    select b.id, b.batch_no, b.campaign_id, c.name, b.kind, o.batch_no, b.personalised, b.design, b.layout, b.card_count,
           (select min(v.seq) from public.voucher_print_items i join public.vouchers v on v.id = i.voucher_id where i.batch_id = b.id),
           (select max(v.seq) from public.voucher_print_items i join public.vouchers v on v.id = i.voucher_id where i.batch_id = b.id),
           b.status, b.printed_quantity, b.created_at, u.full_name,
           (select count(*)::int from public.voucher_print_batches r where r.reprint_of = b.id)
    from public.voucher_print_batches b
    join public.voucher_campaigns c on c.id = b.campaign_id
    left join public.voucher_print_batches o on o.id = b.reprint_of
    left join public.user_profiles u on u.id = b.created_by
    where p_campaign is null or b.campaign_id = p_campaign
    order by b.created_at desc, b.batch_no desc;
end;
$$;

create or replace function public.voucher_print_batch_get(p_batch uuid)
returns table (
  batch_id uuid, batch_no int, campaign_id uuid, campaign_name text, kind text, reprint_of uuid, reprint_of_no int, reprint_reason text,
  personalised boolean, design jsonb, layout jsonb, content jsonb, card_count int, status text, printed_quantity int,
  created_at timestamptz, created_by_name text, sent_at timestamptz, sent_by_name text, printed_at timestamptz, printed_by_name text,
  cancelled_at timestamptz, cancelled_by_name text, cancel_reason text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_vouchers_print();
  return query
    select b.id, b.batch_no, b.campaign_id, c.name, b.kind, b.reprint_of, o.batch_no, b.reprint_reason, b.personalised, b.design,
           b.layout, b.content, b.card_count, b.status, b.printed_quantity, b.created_at, cu.full_name, b.sent_at, su.full_name,
           b.printed_at, pu.full_name, b.cancelled_at, xu.full_name, b.cancel_reason
    from public.voucher_print_batches b
    join public.voucher_campaigns c on c.id = b.campaign_id
    left join public.voucher_print_batches o on o.id = b.reprint_of
    left join public.user_profiles cu on cu.id = b.created_by
    left join public.user_profiles su on su.id = b.sent_by
    left join public.user_profiles pu on pu.id = b.printed_by
    left join public.user_profiles xu on xu.id = b.cancelled_by
    where b.id = p_batch;
end;
$$;

-- The cards of a batch in print order, with how many times each card has been in a reprint.
create or replace function public.voucher_print_batch_cards(p_batch uuid)
returns table (print_order int, voucher_id uuid, seq int, code text, qr_token text, status text, customer_name text, phone_masked text,
               city_name text, agent_name text, times_reprinted int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_vouchers_print();
  return query
    select i.print_order, v.id, v.seq, v.code, v.qr_token, v.status, i.customer_name, i.phone_masked, i.city_name, i.agent_name,
           (select count(*)::int from public.voucher_print_items ri
              join public.voucher_print_batches rb on rb.id = ri.batch_id and rb.kind = 'reprint' and rb.status <> 'cancelled'
             where ri.voucher_id = v.id)
    from public.voucher_print_items i join public.vouchers v on v.id = i.voucher_id
    where i.batch_id = p_batch
    order by i.print_order;
end;
$$;

-- Called by the PDF download, after the access check: records who downloaded which batch.
create or replace function public.voucher_print_log_download(p_batch uuid, p_preview boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_vouchers_print();
  if not exists (select 1 from public.voucher_print_batches where id = p_batch and status <> 'cancelled') then
    raise exception 'VOUCHER_PRINT_STATUS';
  end if;
  perform app.log_activity('voucher.print_download', 'voucher_print_batches', p_batch, jsonb_build_object('preview', p_preview));
end;
$$;

revoke execute on function
  public.voucher_print_settings_save(jsonb), public.voucher_campaign_artwork_set(uuid, text, text, int),
  public.voucher_campaign_artwork_clear(uuid), public.voucher_print_campaigns(),
  public.voucher_print_select(uuid, boolean, int, int, int), public.voucher_print_batch_create(jsonb),
  public.voucher_print_reprint(uuid, int[], text), public.voucher_print_batch_mark(uuid, text, int, text),
  public.voucher_print_batches_list(uuid), public.voucher_print_batch_get(uuid), public.voucher_print_batch_cards(uuid),
  public.voucher_print_log_download(uuid, boolean)
from public, anon;
grant execute on function
  public.voucher_print_settings_save(jsonb), public.voucher_campaign_artwork_set(uuid, text, text, int),
  public.voucher_campaign_artwork_clear(uuid), public.voucher_print_campaigns(),
  public.voucher_print_select(uuid, boolean, int, int, int), public.voucher_print_batch_create(jsonb),
  public.voucher_print_reprint(uuid, int[], text), public.voucher_print_batch_mark(uuid, text, int, text),
  public.voucher_print_batches_list(uuid), public.voucher_print_batch_get(uuid), public.voucher_print_batch_cards(uuid),
  public.voucher_print_log_download(uuid, boolean)
to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261222090000', 'voucher_print');

commit;

select 'Applied 20261222090000_voucher_print successfully' as result;
