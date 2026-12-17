-- Agent submits a New sale (month-end rush). Random phone / Index: a rare clash is answered as a duplicate, as in real life.
\set a random(1, 140)
\set ph random(1000000, 9999999)
\set ix random(20000000, 99999999)
BEGIN;
SELECT set_config('request.jwt.claims', json_build_object('sub', 'c0000000-0000-4000-8000-' || lpad(:a::text, 12, '0'), 'role', 'authenticated', 'session_id', 'e1e1e1e1-0000-4000-8000-' || lpad(:a::text, 12, '0'))::text, true);
SET LOCAL ROLE authenticated;
SELECT public.create_sale(jsonb_build_object('client_request_id', gen_random_uuid(), 'customer_type', 'new', 'full_name', 'Rush Customer', 'phone', '063' || :ph, 'index', (:ix)::text, 'district_id', (SELECT d.id FROM public.districts d JOIN public.user_profiles u ON u.city_id = d.city_id WHERE u.id = auth.uid() AND d.name = 'Load District'), 'area', 'Market', 'branch_id', (SELECT b.id FROM public.branches b JOIN public.user_profiles u ON u.city_id = b.city_id WHERE u.id = auth.uid() ORDER BY b.name LIMIT 1), 'plan_id', (SELECT pl.id FROM public.plans pl JOIN public.products p ON p.id = pl.product_id WHERE p.code = 'FTTA' AND pl.name = 'SO-Basic'), 'months_paid', 1, 'free_month', false));
COMMIT;
