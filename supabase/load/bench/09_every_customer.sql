-- Super Admin opens Reports → Follow-up outcome → Every Customer for the year (first 200 rows on screen).
BEGIN;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"e3e3e3e3-0000-4000-8000-000000000001"}', true);
SET LOCAL ROLE authenticated;
SELECT * FROM public.report_follow_up_customers('{"period":"year"}'::jsonb) LIMIT 200;
COMMIT;
