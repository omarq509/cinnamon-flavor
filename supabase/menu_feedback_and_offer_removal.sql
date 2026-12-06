begin;

alter table public.cf_customer_feedback drop constraint if exists cf_customer_feedback_check;
alter table public.cf_customer_feedback add constraint cf_customer_feedback_optional_order
  check (order_number is null or (kind='complaint' and order_number>0));

create function cf_order_private.delete_menu_campaign(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform cf_order_private.require_menu_owner();
  perform pg_advisory_xact_lock(24190,418);
  delete from cf_order_private.menu_campaigns where id=p_id;
  if not found then raise exception 'CF_MENU_CAMPAIGN'; end if;
end; $$;
create function public.cf_delete_menu_campaign(p_id uuid) returns void
language sql set search_path='' as $$
  select cf_order_private.delete_menu_campaign(p_id);
$$;
revoke all on function public.cf_delete_menu_campaign(uuid),cf_order_private.delete_menu_campaign(uuid) from public,anon,authenticated;
grant execute on function public.cf_delete_menu_campaign(uuid),cf_order_private.delete_menu_campaign(uuid) to authenticated;

commit;
