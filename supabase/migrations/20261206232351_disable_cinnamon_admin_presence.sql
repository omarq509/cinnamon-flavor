-- Retire administration presence. Existing heartbeats expire and the private table has no client grants.
revoke execute on function public.cf_list_admin_presence(), public.cf_record_admin_presence(),
  cf_order_private.list_admin_presence(), cf_order_private.record_admin_presence()
  from public, anon, authenticated, service_role;
