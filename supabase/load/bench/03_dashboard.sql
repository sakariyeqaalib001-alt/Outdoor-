-- Super Admin opens the Sales Overview: this month's figures (all cities).
BEGIN;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"e3e3e3e3-0000-4000-8000-000000000001"}', true);
SET LOCAL ROLE authenticated;
SELECT * FROM public.dashboard_figures('{"period":"month"}'::jsonb);
COMMIT;
