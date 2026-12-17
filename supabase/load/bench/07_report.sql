-- Super Admin opens Reports → Sales for the year: totals by city and the first 200 rows.
BEGIN;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"e3e3e3e3-0000-4000-8000-000000000001"}', true);
SET LOCAL ROLE authenticated;
SELECT * FROM public.report_sales_summary('{"period":"year"}'::jsonb, 'city', false);
SELECT * FROM public.report_sales_rows('{"period":"year"}'::jsonb, false) LIMIT 200;
COMMIT;
