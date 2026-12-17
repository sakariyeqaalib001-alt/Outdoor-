-- Team Leader approves the oldest waiting sale of the team with one WiFi Router (stock taken in the same transaction).
\set k random(1, 15)
BEGIN;
SELECT set_config('request.jwt.claims', json_build_object('sub', 'b0000000-0000-4000-8000-' || lpad(:k::text, 12, '0'), 'role', 'authenticated', 'session_id', 'e2e2e2e2-0000-4000-8000-' || lpad(:k::text, 12, '0'))::text, true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM public.approve_sale(
    (SELECT s.id FROM public.sales s JOIN public.teams t ON t.id = s.team_id WHERE t.team_leader_id = auth.uid() AND s.status = 'pending_approval' ORDER BY s.submitted_at LIMIT 1),
    jsonb_build_array(jsonb_build_object('item_id', (SELECT id FROM public.stock_items WHERE code = 'WIFI_ROUTER'), 'quantity', 1)));
EXCEPTION WHEN OTHERS THEN NULL; -- nothing waiting, or another session took it first
END $$;
COMMIT;
