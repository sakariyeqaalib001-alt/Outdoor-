-- Super Admin: the 12-month trend chart.
BEGIN;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"e3e3e3e3-0000-4000-8000-000000000001"}', true);
SET LOCAL ROLE authenticated;
SELECT * FROM public.dashboard_trend('{"period":"month"}'::jsonb, 12);
COMMIT;
