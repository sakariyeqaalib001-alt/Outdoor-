-- Phase 20 P20-5 load test (T-74) — FAKE data at 3× the expected size (SDD §24, D-28): 140 agents, 15 Team Leaders,
-- 2 years of history (~66,000 sales). Runs ONLY on the throw-away database the CI load-test job starts
-- (.github/workflows/load-test.yml) — never on Outdoor or Outdoor Training. Every name and number is made up.
--
-- User ids follow fixed patterns so the pgbench scripts can act as any of them:
--   Super Admin   a0000000-0000-4000-8000-000000000001   session e3e3e3e3-0000-4000-8000-000000000001
--   Team Leader k b0000000-0000-4000-8000-00000000000k   session e2e2e2e2-0000-4000-8000-00000000000k   (k = 1…15)
--   Agent n       c0000000-0000-4000-8000-0000000000nn   session e1e1e1e1-0000-4000-8000-0000000000nn   (n = 1…140)
--   Follow-up     d0000000-0000-4000-8000-000000000001   session e4e4e4e4-0000-4000-8000-000000000001

\set ON_ERROR_STOP on
set session_replication_role = replica;   -- bulk load: no change history, guards or notifications

create temporary table lt_people (id uuid, kind text, n int, session uuid, city uuid);

-- Cities in turn; one district each.
create temporary table lt_city as
  select id, row_number() over (order by name) - 1 as i from public.cities where is_active;
insert into public.districts (city_id, name)
  select id, 'Load District' from lt_city
  on conflict do nothing;

insert into lt_people
  select 'a0000000-0000-4000-8000-000000000001'::uuid, 'super_admin', 1, 'e3e3e3e3-0000-4000-8000-000000000001'::uuid, null::uuid
  union all
  select 'd0000000-0000-4000-8000-000000000001'::uuid, 'follow_up', 1, 'e4e4e4e4-0000-4000-8000-000000000001'::uuid, null::uuid
  union all
  select format('b0000000-0000-4000-8000-%s', lpad(k::text, 12, '0'))::uuid, 'team_leader', k,
         format('e2e2e2e2-0000-4000-8000-%s', lpad(k::text, 12, '0'))::uuid,
         (select id from lt_city where i = (k - 1) % (select count(*) from lt_city))
  from generate_series(1, 15) k
  union all
  select format('c0000000-0000-4000-8000-%s', lpad(n::text, 12, '0'))::uuid, 'agent', n,
         format('e1e1e1e1-0000-4000-8000-%s', lpad(n::text, 12, '0'))::uuid,
         (select id from lt_city where i = (((n - 1) % 15)) % (select count(*) from lt_city))
  from generate_series(1, 140) n;
update lt_people set city = (select id from lt_city where i = 0) where city is null;

-- Auth users → profiles (trigger app.handle_new_auth_user), roles, cities, verified sessions.
set session_replication_role = origin;
insert into auth.users (id, email, raw_user_meta_data)
  select id,
         case when kind = 'agent' then format('agent%s@phone.load.test', n) else format('%s%s@load.test', kind, n) end,
         jsonb_build_object('full_name', initcap(replace(kind, '_', ' ')) || ' ' || n,
                            'employment_type', case when kind = 'agent' then 'temporary' else 'permanent' end,
                            'phone_e164', case when kind = 'agent' then '+25290' || lpad(n::text, 7, '0') end)
  from lt_people;
set session_replication_role = replica;
update public.user_profiles u set must_change_password = false, city_id = p.city from lt_people p where p.id = u.id;
insert into public.user_roles (user_id, role_key) select id, kind from lt_people;
insert into public.otp_verified_sessions (session_id, user_id) select session, id from lt_people;

-- 15 teams (one per Team Leader, in the leader's city), agent n in team ((n-1) % 15) + 1.
insert into public.teams (name, city_id, team_leader_id)
  select 'Load Team ' || n, city, id from lt_people where kind = 'team_leader';
set session_replication_role = origin;   -- the team's stock location is made by a trigger
insert into public.stock_locations (kind, team_id)
  select 'team', t.id from public.teams t where t.name like 'Load Team %' on conflict (team_id) do nothing;
set session_replication_role = replica;
insert into public.team_members (user_id, team_id)
  select a.id, t.id from lt_people a
  join lt_people l on l.kind = 'team_leader' and l.n = ((a.n - 1) % 15) + 1
  join public.teams t on t.team_leader_id = l.id
  where a.kind = 'agent';

-- Plenty of WiFi Routers in every team (approvals take one each).
insert into public.stock_movements (movement_type, item_id, quantity, to_location_id)
  select 'transfer_in', (select id from public.stock_items where code = 'WIFI_ROUTER'), 100000, l.id
  from public.stock_locations l join public.teams t on t.id = l.team_id where t.name like 'Load Team %';

-- ~55,000 first sales over 2 years + ~11,000 Retention sales on the 11th of a month 1–3 months later (never the same
-- EAT month as the first sale: one active sale per customer per month). FTTA SO-Basic.
create temporary table lt_plan as
  select pl.id as plan_id, pl.product_id, pp.id as price_id, pp.recharge_amount as price
  from public.plans pl join public.products p on p.id = pl.product_id
  join public.plan_prices pp on pp.plan_id = pl.id
  where p.code = 'FTTA' and pl.name = 'SO-Basic' order by pp.effective_from desc limit 1;

create temporary table lt_sale as
  select g.i as n,
         gen_random_uuid() as customer_id,
         a.id as agent_id,
         t.id as team_id,
         a.city,
         (select id from public.districts d where d.city_id = a.city and d.name = 'Load District') as district_id,
         (select id from public.branches b where b.city_id = a.city order by b.name limit 1) as branch_id,
         now() - ((g.i * 7919) % (730 * 24 * 60)) * interval '1 minute' as at
  from generate_series(1, 55000) g(i)
  join lt_people a on a.kind = 'agent' and a.n = ((g.i - 1) % 140) + 1
  join lt_people l on l.kind = 'team_leader' and l.n = ((a.n - 1) % 15) + 1
  join public.teams t on t.team_leader_id = l.id;

insert into public.customers (id, full_name, city_id, district_id, area_text, created_by)
  select customer_id, 'Load Customer ' || n, city, district_id, 'Market', agent_id from lt_sale;
insert into public.customer_identifiers (customer_id, kind, value, is_current)
  select customer_id, 'phone', '+25265' || lpad(n::text, 7, '0'), true from lt_sale
  union all
  select customer_id, 'index', lpad((10000000 + n)::text, 8, '0'), true from lt_sale;

insert into public.sales (client_request_id, customer_id, customer_name, agent_id, team_id, customer_type, product_id, plan_id,
    plan_price_id, unit_price, installation_fee, months_paid, free_month, amount_collected, city_id, district_id, area_text,
    branch_id, status, submitted_at, approved_at, approved_by)
  select gen_random_uuid(), s.customer_id, 'Load Customer ' || s.n, s.agent_id, s.team_id, 'new', p.product_id, p.plan_id,
         p.price_id, p.price, 0, 1, false, p.price, s.city, s.district_id, 'Market', s.branch_id,
         case when s.n % 100 = 0 then 'rejected' when s.at > now() - interval '3 days' and s.n % 3 = 0 then 'pending_approval' else 'approved' end,
         s.at,
         case when s.n % 100 = 0 or (s.at > now() - interval '3 days' and s.n % 3 = 0) then null else s.at + interval '2 hours' end,
         case when s.n % 100 = 0 or (s.at > now() - interval '3 days' and s.n % 3 = 0) then null
              else (select team_leader_id from public.teams where id = s.team_id) end
  from lt_sale s, lt_plan p;

insert into public.sales (client_request_id, customer_id, customer_name, agent_id, team_id, customer_type, product_id, plan_id,
    plan_price_id, unit_price, installation_fee, months_paid, free_month, amount_collected, city_id, district_id, area_text,
    branch_id, status, submitted_at, approved_at, approved_by)
  select gen_random_uuid(), s.customer_id, 'Load Customer ' || s.n, s.agent_id, s.team_id, 'retention', p.product_id, p.plan_id,
         p.price_id, p.price, 0, 1, false, p.price, s.city, s.district_id, 'Market', s.branch_id, 'approved',
         ((date_trunc('month', s.at at time zone 'Africa/Mogadishu') + ((s.n % 3) + 1) * interval '1 month' + interval '10 days 10 hours') at time zone 'Africa/Mogadishu'), ((date_trunc('month', s.at at time zone 'Africa/Mogadishu') + ((s.n % 3) + 1) * interval '1 month' + interval '10 days 10 hours') at time zone 'Africa/Mogadishu') + interval '2 hours',
         (select team_leader_id from public.teams where id = s.team_id)
  from lt_sale s, lt_plan p
  where s.n % 5 = 0 and s.n % 100 <> 0 and ((date_trunc('month', s.at at time zone 'Africa/Mogadishu') + ((s.n % 3) + 1) * interval '1 month' + interval '10 days 10 hours') at time zone 'Africa/Mogadishu') < now() - interval '1 day';

-- Follow-up items for every month of the history, with outcomes recorded for most past months.
set session_replication_role = origin;
select app.generate_follow_ups((date_trunc('month', now() at time zone 'Africa/Mogadishu') - m * interval '1 month')::date)
  from generate_series(0, 24) m;
set session_replication_role = replica;
update public.follow_ups
   set outcome = (array['active', 'active', 'expire', 'not_reached'])[1 + (abs(hashtext(id::text)) % 4)],
       completed_by = 'd0000000-0000-4000-8000-000000000001', completed_at = now()
 where due_month < date_trunc('month', now() at time zone 'Africa/Mogadishu')::date and abs(hashtext(id::text)) % 10 < 8;

set session_replication_role = origin;
analyze;

select (select count(*) from public.sales) as sales, (select count(*) from public.customers) as customers,
       (select count(*) from public.follow_ups) as follow_ups, (select count(*) from public.user_profiles) as people;
