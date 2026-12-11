-- Voucher Management V1 follow-up (owner, 11 Dec 2026; D-58): a campaign can be for All customers
-- (new, existing and expired), besides one customer type.
alter table public.voucher_campaigns drop constraint voucher_campaigns_customer_type_check;
alter table public.voucher_campaigns add constraint voucher_campaigns_customer_type_check
  check (customer_type in ('all', 'new', 'existing', 'expired'));
comment on column public.voucher_campaigns.customer_type is
  'Who the vouchers are for: all, new (no sale yet), existing (has a sale) or expired (latest follow-up Expire).';
