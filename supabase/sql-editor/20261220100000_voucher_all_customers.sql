-- =====================================================================================
-- Sogasho Outdoor — database change 20261220100000_voucher_all_customers
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261220100000_voucher_all_customers.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261220100000') then
    raise exception 'Already applied: 20261220100000_voucher_all_customers. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261220090000') then
    raise exception 'Apply 20261220090000_vouchers first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Voucher Management V1 follow-up (owner, 11 Dec 2026; D-58): a campaign can be for All customers
-- (new, existing and expired), besides one customer type.
alter table public.voucher_campaigns drop constraint voucher_campaigns_customer_type_check;
alter table public.voucher_campaigns add constraint voucher_campaigns_customer_type_check
  check (customer_type in ('all', 'new', 'existing', 'expired'));
comment on column public.voucher_campaigns.customer_type is
  'Who the vouchers are for: all, new (no sale yet), existing (has a sale) or expired (latest follow-up Expire).';
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261220100000', 'voucher_all_customers');

commit;

select 'Applied 20261220100000_voucher_all_customers successfully' as result;
