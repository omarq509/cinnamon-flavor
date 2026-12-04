-- Apply after customers.sql and before publishing the named checkout flow.
begin;

alter table public.cf_customers add column name text
  check (name is null or char_length(name) between 1 and 80);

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
      count(*) filter(where mode='table' and status='delivered') as completed_local
    from public.cf_orders where phone like '%'||p_query||'%' group by phone
  ), records as (
    select coalesce(a.phone,c.phone) as phone, a.first_order,a.last_order,c.created_at as registered_at,c.name,
      coalesce(a.order_count,0) as order_count,coalesce(a.completed_local,0) as completed_local,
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


-- Reuse the existing checkout transaction and never change the name on a replay.
create function cf_order_private.place_named_order(
  p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,
  p_items jsonb,p_total_halalas integer,p_name text
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  customer_name text := nullif(regexp_replace(p_name,'^[[:space:]]+|[[:space:]]+$','','g'),'');
  is_replay boolean;
  placed jsonb;
begin
  if char_length(customer_name)>80 then raise exception 'CF_ORDER_DETAILS'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_request_id::text,17));
  select exists(select 1 from public.cf_orders where request_id=p_request_id) into is_replay;

  placed := cf_order_private.place(p_request_id,p_mode,p_phone,p_plate,p_car_model,p_items,p_total_halalas);

  if customer_name is not null and not is_replay then
    insert into public.cf_customers(phone,name) values(p_phone,customer_name)
    on conflict (phone) do update set name=excluded.name;
  end if;
  return placed;
end; $$;
revoke all on function cf_order_private.place_named_order(uuid,text,text,text,text,jsonb,integer,text) from public,anon,authenticated;
grant execute on function cf_order_private.place_named_order(uuid,text,text,text,text,jsonb,integer,text) to anon,authenticated;

create function public.cf_place_named_order(
  p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,
  p_items jsonb,p_total_halalas integer,p_name text
)
returns jsonb language sql security invoker set search_path='' as $$
  select cf_order_private.place_named_order(p_request_id,p_mode,p_phone,p_plate,p_car_model,p_items,p_total_halalas,p_name);
$$;
revoke all on function public.cf_place_named_order(uuid,text,text,text,text,jsonb,integer,text) from public,anon,authenticated;
grant execute on function public.cf_place_named_order(uuid,text,text,text,text,jsonb,integer,text) to anon,authenticated;

commit;
