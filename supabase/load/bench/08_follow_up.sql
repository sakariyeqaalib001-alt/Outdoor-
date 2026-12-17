-- Follow-up Team opens the due list (all months).
BEGIN;
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"e4e4e4e4-0000-4000-8000-000000000001"}', true);
SET LOCAL ROLE authenticated;
SELECT * FROM public.follow_up_list(null) LIMIT 1000;
COMMIT;
