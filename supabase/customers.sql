-- Apply after product_offers.sql and order_availability.sql.
begin;

alter table public.cf_site_settings add column car_min_local_orders integer not null default 4
  check (car_min_local_orders >= 0);
grant update(car_min_local_orders) on public.cf_site_settings to authenticated;

create table public.cf_customers (
  phone text primary key check (phone ~ '^05[0-9]{8}$'),
  car_enabled_manually boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.cf_customers enable row level security;
revoke all on public.cf_customers from public,anon,authenticated;
grant select,insert on public.cf_customers to authenticated;
grant update(car_enabled_manually) on public.cf_customers to authenticated;
create policy cf_customers_owner on public.cf_customers for all to authenticated
using (exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())))
with check (exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())));

create index cf_orders_completed_local_phone on public.cf_orders(phone)
  where mode='table' and status='delivered';

-- Only the eligibility result is available from the public order flow.
create function cf_order_private.can_order_from_car(p_phone text)
returns boolean language sql stable security definer set search_path='' as $$
  select case when p_phone ~ '^05[0-9]{8}$' then coalesce((
    select exists(select 1 from public.cf_customers where phone=p_phone and car_enabled_manually)
      or (select count(*) from public.cf_orders where phone=p_phone and mode='table' and status='delivered') >= settings.car_min_local_orders
    from public.cf_site_settings settings where settings.id
  ),false) else false end;
$$;
revoke all on function cf_order_private.can_order_from_car(text) from public,anon,authenticated;
grant execute on function cf_order_private.can_order_from_car(text) to anon,authenticated;

create function public.cf_can_order_from_car(p_phone text)
returns boolean language sql stable security invoker set search_path='' as $$
  select cf_order_private.can_order_from_car(p_phone);
$$;
revoke all on function public.cf_can_order_from_car(text) from public,anon,authenticated;
grant execute on function public.cf_can_order_from_car(text) to anon,authenticated;

create function public.cf_save_customer(p_phone text,p_car_enabled_manually boolean,p_new boolean default false)
returns void language plpgsql security invoker set search_path='' as $$
begin
  if not exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())) then
    raise exception 'CF_FORBIDDEN';
  end if;
  if p_phone is null or p_phone !~ '^05[0-9]{8}$' or p_car_enabled_manually is null or p_new is null then
    raise exception 'CF_CUSTOMER_INVALID';
  end if;
  insert into public.cf_customers(phone,car_enabled_manually)
  values(p_phone,p_car_enabled_manually)
  on conflict (phone) do update set car_enabled_manually=excluded.car_enabled_manually where not p_new;
  if not found then raise exception 'CF_CUSTOMER_EXISTS'; end if;
end; $$;
revoke all on function public.cf_save_customer(text,boolean,boolean) from public,anon,authenticated;
grant execute on function public.cf_save_customer(text,boolean,boolean) to authenticated;

create function public.cf_search_customers(p_query text default '',p_page integer default 1)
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
    select coalesce(a.phone,c.phone) as phone, a.first_order,a.last_order,c.created_at as registered_at,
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

create or replace function cf_order_private.place(
  p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,p_items jsonb,p_total_halalas integer
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  existing public.cf_orders%rowtype; line jsonb; product public.cf_menu_products%rowtype; grp public.cf_option_groups%rowtype;
  choice jsonb; ids uuid[]; picked integer; selected_count integer; extra bigint; base integer;
  unit_total bigint; total bigint:=0; units integer:=0; selections jsonb; snapshot jsonb:='[]'; seen text[]:='{}';
  line_key text; line_qty integer; result_number bigint; result_token uuid; now_at timestamptz:=now();
begin
  if p_request_id is null or p_phone is null or p_phone!~'^05[0-9]{8}$' or p_mode is null or p_mode not in ('table','car')
    or (p_mode='table' and (p_plate is not null or p_car_model is not null))
    or (p_mode='car' and (p_plate is null or p_car_model is null or char_length(trim(p_plate)) not between 2 and 20 or char_length(trim(p_car_model)) not between 2 and 50))
  then raise exception 'CF_ORDER_DETAILS'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_request_id::text,17));
  select * into existing from public.cf_orders where request_id=p_request_id;
  if found then
    if existing.phone<>p_phone then raise exception 'CF_ORDER_DETAILS'; end if;
    return jsonb_build_object('number',existing.number,'token',existing.tracking_token);
  end if;
  if p_mode='car' and not cf_order_private.can_order_from_car(p_phone) then
    raise exception 'CF_CAR_NOT_ELIGIBLE';
  end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' then raise exception 'CF_ORDER_ITEMS'; end if;
  if jsonb_array_length(p_items) not between 1 and 30 then raise exception 'CF_ORDER_ITEMS'; end if;
  for line in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(line)<>'object' or coalesce(line->>'product_id','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      or jsonb_typeof(line->'quantity') is distinct from 'number' or coalesce(line->>'quantity','') !~ '^([1-9]|1[0-9]|20)$'
      or jsonb_typeof(line->'option_ids') is distinct from 'array'
    then raise exception 'CF_ORDER_ITEMS'; end if;
    if jsonb_array_length(line->'option_ids')>50 or exists(select 1 from jsonb_array_elements_text(line->'option_ids') id where id !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
      then raise exception 'CF_ORDER_ITEMS'; end if;
    select coalesce(array_agg(id::uuid order by id),'{}'::uuid[]) into ids from jsonb_array_elements_text(line->'option_ids') id;
    if cardinality(ids)<>(select count(distinct id) from unnest(ids) id) then raise exception 'CF_ORDER_ITEMS'; end if;
    line_key:=(line->>'product_id')||':'||array_to_string(ids,',');
    if line_key=any(seen) then raise exception 'CF_ORDER_ITEMS'; end if;
    seen:=array_append(seen,line_key); line_qty:=(line->>'quantity')::integer; units:=units+line_qty;
    if units>50 then raise exception 'CF_ORDER_ITEMS'; end if;
    select p.* into product from public.cf_menu_products p join public.cf_menu_categories c on c.id=p.category_id
      where p.id=(line->>'product_id')::uuid and p.visible and c.visible for share of p,c;
    if not found then raise exception 'CF_ORDER_UNAVAILABLE'; end if;
    base:=(coalesce(product.offer_price,product.price)*100)::integer; extra:=0; selections:='[]'; selected_count:=0;
    for grp in select * from public.cf_option_groups where id=any(product.option_group_ids) and visible order by position,id for share loop
      picked:=0;
      for choice in select value from jsonb_array_elements(grp.choices) where (value->>'visible')::boolean order by value->>'id' loop
        if (choice->>'id')::uuid=any(ids) then
          picked:=picked+1; extra:=extra+(choice->>'extra_halalas')::integer;
          selections:=selections||jsonb_build_array(jsonb_build_object('id',choice->>'id','group_id',grp.id,'group_name',grp.name,'name',choice->>'name','extra_halalas',(choice->>'extra_halalas')::integer));
        end if;
      end loop;
      if picked>grp.max_select or (grp.required and picked<greatest(1,grp.min_select)) or (picked>0 and picked<grp.min_select)
        then raise exception 'CF_ORDER_UNAVAILABLE'; end if;
      selected_count:=selected_count+picked;
    end loop;
    if selected_count<>cardinality(ids) then raise exception 'CF_ORDER_UNAVAILABLE'; end if;
    select coalesce(jsonb_agg(value order by value->>'id'),'[]'::jsonb) into selections from jsonb_array_elements(selections);
    unit_total:=base+extra; total:=total+unit_total*line_qty;
    if total>2147483647 then raise exception 'CF_ORDER_ITEMS'; end if;
    snapshot:=snapshot||jsonb_build_array(jsonb_build_object('product_id',product.id,'name',product.name,'quantity',line_qty,
      'base_halalas',base,'unit_halalas',unit_total,'selections',selections));
  end loop;
  if total is distinct from p_total_halalas::bigint then raise exception 'CF_ORDER_PRICE_CHANGED'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_phone,19));
  if (select count(*) from public.cf_orders where phone=p_phone and created_at>now_at-interval '1 minute')>=4 then raise exception 'CF_ORDER_RATE'; end if;
  insert into public.cf_orders(request_id,mode,phone,plate,car_model,items,total_halalas,history)
  values(p_request_id,p_mode,p_phone,trim(p_plate),trim(p_car_model),snapshot,total::integer,
    jsonb_build_array(jsonb_build_object('status','new','at',now_at,'actor','الزبون')))
  returning number,tracking_token into result_number,result_token;
  return jsonb_build_object('number',result_number,'token',result_token);
end; $$;

commit;
