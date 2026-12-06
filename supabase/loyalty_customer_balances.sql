begin;

-- Pause shopper login and redemption independently of staff awards.
alter table public.cf_site_settings add column loyalty_self_service_enabled boolean not null default false;

create or replace function cf_order_private.loyalty_phone()
returns text language sql stable security definer set search_path='' as $$
  select '0' || right(u.phone, 9) from auth.users u
  where u.id=(select auth.uid()) and u.phone_confirmed_at is not null and u.phone ~ '^\+?9665[0-9]{8}$'
    and exists(select 1 from public.cf_site_settings where id and loyalty_self_service_enabled)
    and (select auth.jwt()->'amr') @> '[{"method":"otp"}]'::jsonb;
$$;

create or replace function public.cf_search_customers(p_query text default '',p_page integer default 1)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;
begin
  if not exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())) then
    raise exception 'CF_FORBIDDEN';
  end if;
  if p_query is null or p_query !~ '^[0-9]{0,10}$' or p_page is null or p_page < 1 then
    raise exception 'CF_CUSTOMER_INVALID';
  end if;

  with activity as (
    select phone,min(created_at) as first_order,max(created_at) as last_order,count(*) as order_count,
      count(*) filter(where mode='table' and status='delivered') as completed_local,
      sum(loyalty_earned::bigint-loyalty_spent)::bigint as loyalty_balance
    from public.cf_orders where phone like '%'||p_query||'%' group by phone
  ), records as (
    select coalesce(a.phone,c.phone) as phone, a.first_order,a.last_order,c.created_at as registered_at,c.name,
      coalesce(a.order_count,0) as order_count,coalesce(a.completed_local,0) as completed_local,
      coalesce(a.loyalty_balance,0) as loyalty_balance,
      coalesce(c.car_enabled_manually,false) as car_enabled_manually,
      coalesce(c.car_enabled_manually,false)
        or coalesce(a.completed_local,0) >= (select car_min_local_orders from public.cf_site_settings where id) as car_eligible
    from activity a full join (select * from public.cf_customers where phone like '%'||p_query||'%') c using(phone)
  ), page as (
    select * from records order by first_order asc nulls last,registered_at asc nulls last,phone
    limit 25 offset (p_page::bigint-1)*25
  )
  select jsonb_build_object('count',(select count(*) from records),'rows',
    coalesce(jsonb_agg(to_jsonb(page) order by first_order asc nulls last,registered_at asc nulls last,phone),'[]'::jsonb))
  into result from page;
  return result;
end; $$;
revoke all on function public.cf_search_customers(text,integer) from public,anon,authenticated;
grant execute on function public.cf_search_customers(text,integer) to authenticated;


commit;
