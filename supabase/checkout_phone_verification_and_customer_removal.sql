begin;

alter table public.cf_site_settings
  add column checkout_phone_verification_enabled boolean not null default false;

create function cf_order_private.verified_customer_phone()
returns text language sql stable security definer set search_path='' as $$
  select '0' || right(u.phone, 9)
  from auth.users u
  where u.id=(select auth.uid())
    and u.phone_confirmed_at is not null
    and ltrim(u.phone, '+') ~ '^9665[0-9]{8}$'
    and (select auth.jwt()->'amr') @> '[{"method":"otp"}]'::jsonb;
$$;
revoke all on function cf_order_private.verified_customer_phone() from public, anon, authenticated;

create or replace function cf_order_private.loyalty_phone()
returns text language sql stable security definer set search_path='' as $$
  select cf_order_private.verified_customer_phone()
  where exists(select 1 from public.cf_site_settings where id and loyalty_self_service_enabled);
$$;

create function cf_order_private.require_verified_checkout_phone()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.source='web'
     and exists(select 1 from public.cf_site_settings where id and checkout_phone_verification_enabled)
     and cf_order_private.verified_customer_phone() is distinct from new.phone
  then
    raise exception 'CF_ORDER_PHONE_VERIFICATION';
  end if;
  return new;
end;
$$;
revoke all on function cf_order_private.require_verified_checkout_phone() from public, anon, authenticated;

create trigger cf_verify_checkout_phone
  before insert on public.cf_orders for each row
  execute function cf_order_private.require_verified_checkout_phone();

alter table public.cf_orders
  add column customer_erased_at timestamptz,
  drop constraint cf_order_pickup,
  drop constraint cf_order_source_details,
  add constraint cf_order_erased_customer check (
    customer_erased_at is null or
    (status='delivered' and phone is null and customer_name is null and plate is null and car_model is null)
  ),
  add constraint cf_order_pickup check (
    (mode='table' and (table_number is null or table_number between 1 and 999)
      and plate is null and car_model is null)
    or (mode='car' and table_number is null and (
      customer_erased_at is not null or (plate is not null and car_model is not null
        and char_length(plate) between 2 and 20 and char_length(car_model) between 2 and 50)
    ))
  ),
  add constraint cf_order_source_details check (
    (source='web' and (phone is not null or customer_erased_at is not null) and payment_method is null)
    or (source='cashier' and mode='table' and payment_method is not null and payment_method in ('cash','card'))
  );

create function cf_order_private.delete_customer(p_phone text)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform cf_order_private.require_menu_owner();
  if p_phone is null or p_phone !~ '^05[0-9]{8}$' then
    raise exception 'CF_CUSTOMER_INVALID';
  end if;

  -- Follow the row-before-phone lock order used by delivery and loyalty awards.
  perform 1 from public.cf_orders where phone=p_phone order by number for update;
  if not pg_try_advisory_xact_lock(hashtextextended(p_phone,19)) then
    raise exception 'CF_CUSTOMER_BUSY';
  end if;
  perform 1 from public.cf_orders where phone=p_phone order by number for update nowait;
  if exists(select 1 from public.cf_orders where phone=p_phone and status<>'delivered') then
    raise exception 'CF_CUSTOMER_ACTIVE_ORDERS';
  end if;

  update public.cf_orders
  set customer_erased_at=statement_timestamp(), phone=null, customer_name=null, plate=null, car_model=null
  where phone=p_phone;
  delete from public.cf_customer_feedback where phone=p_phone;
  delete from public.cf_loyalty_deductions where phone=p_phone;
  delete from cf_order_private.loyalty_bonus_progress where phone=p_phone;
  delete from cf_order_private.loyalty_lookup_limits where phone=p_phone;
  delete from public.cf_customers where phone=p_phone;
end;
$$;

create function public.cf_delete_customer(p_phone text)
returns void language sql set search_path='' as $$
  select cf_order_private.delete_customer(p_phone);
$$;
revoke all on function cf_order_private.delete_customer(text), public.cf_delete_customer(text) from public, anon, authenticated;
grant execute on function cf_order_private.delete_customer(text), public.cf_delete_customer(text) to authenticated;

commit;
