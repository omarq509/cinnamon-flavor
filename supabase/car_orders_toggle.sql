begin;

alter table public.cf_site_settings add column car_orders_enabled boolean not null default true;
grant update(car_orders_enabled) on public.cf_site_settings to authenticated;

create or replace function cf_order_private.can_order_from_car(p_phone text)
returns boolean language sql stable security definer set search_path='' as $$
  select case when p_phone ~ '^05[0-9]{8}$' then coalesce((
    select settings.car_orders_enabled and (
      exists(select 1 from public.cf_customers where phone=p_phone and car_enabled_manually)
      or (select count(*) from public.cf_orders where phone=p_phone and mode='table' and status='delivered') >= settings.car_min_local_orders
    )
    from public.cf_site_settings settings where settings.id
  ),false) else false end;
$$;

commit;
