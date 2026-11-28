-- Explicit privileges (newer Supabase projects do not auto-grant tables created in SQL).
-- service_role: used only by our server.
-- authenticated: read-only, and RLS policies limit which rows. No write privileges at all.
-- anon: nothing.
grant usage on schema public to service_role, authenticated, anon;

grant select, insert, update, delete on public.profiles, public.purchase_orders, public.po_line_items to service_role;
grant select, insert on public.po_actions to service_role;          -- append-only: no update/delete granted
grant usage, select on all sequences in schema public to service_role;
grant execute on function public.health_ping() to service_role;

grant select on public.profiles, public.purchase_orders, public.po_line_items, public.po_actions to authenticated;

revoke all on public.profiles, public.purchase_orders, public.po_line_items, public.po_actions from anon;
revoke insert, update, delete, truncate on public.profiles, public.purchase_orders, public.po_line_items, public.po_actions from authenticated;
revoke update, delete, truncate on public.po_actions from service_role;
