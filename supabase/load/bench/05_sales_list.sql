-- Team Leader opens Sales: this month's sales of the team (the page reads up to 1,000 rows through RLS).
\set k random(1, 15)
BEGIN;
SELECT set_config('request.jwt.claims', json_build_object('sub', 'b0000000-0000-4000-8000-' || lpad(:k::text, 12, '0'), 'role', 'authenticated', 'session_id', 'e2e2e2e2-0000-4000-8000-' || lpad(:k::text, 12, '0'))::text, true);
SET LOCAL ROLE authenticated;
SELECT id, customer_name, status, customer_type, amount_collected, submitted_at FROM public.sales
 WHERE sale_month = date_trunc('month', now() at time zone 'Africa/Mogadishu')::date ORDER BY submitted_at DESC LIMIT 1000;
COMMIT;
