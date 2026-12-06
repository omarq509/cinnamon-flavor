begin;

create function cf_order_private.order_loyalty_balances(p_numbers bigint[])
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  perform cf_order_private.require_staff();
  if p_numbers is null or cardinality(p_numbers)>20 then raise exception 'CF_ORDER_DETAILS'; end if;

  with requested as materialized (
    select number,phone from public.cf_orders where number=any(p_numbers) and phone is not null
  ), balances as materialized (
    select phone,cf_order_private.loyalty_balance(phone) as points
    from (select distinct phone from requested) phones
  )
  select coalesce(jsonb_object_agg(requested.number::text, balances.points),'{}'::jsonb)
  into result from requested join balances using(phone);
  return result;
end; $$;

create function public.cf_order_loyalty_balances(p_numbers bigint[])
returns jsonb language sql stable security invoker set search_path='' as $$
  select cf_order_private.order_loyalty_balances(p_numbers);
$$;

revoke all on function cf_order_private.order_loyalty_balances(bigint[]),public.cf_order_loyalty_balances(bigint[])
  from public,anon,authenticated;
grant execute on function cf_order_private.order_loyalty_balances(bigint[]),public.cf_order_loyalty_balances(bigint[])
  to authenticated;

commit;
