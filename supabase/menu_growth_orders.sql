begin;

create or replace function cf_order_private.record_order(
  p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,p_items jsonb,p_total_halalas integer,
  p_source text,p_payment_method text
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  existing public.cf_orders%rowtype; line jsonb; product public.cf_menu_products%rowtype; grp public.cf_option_groups%rowtype;
  choice jsonb; ids uuid[]; picked integer; selected_count integer; extra bigint; base integer;
  unit_total bigint; regular_base integer; regular_unit bigint; offer_qty integer; remaining integer; line_total bigint;
  window_at date; locked_key text; total bigint:=0; units integer:=0; selections jsonb; snapshot jsonb:='[]'; seen text[]:='{}';
  line_key text; line_qty integer; result_number bigint; result_token uuid; now_at timestamptz:=now();
begin
  if p_request_id is null or (p_source='web' and p_phone is null)
    or (p_phone is not null and p_phone!~'^05[0-9]{8}$') or p_mode is null or p_mode not in ('table','car')
    or (p_source='cashier' and (p_mode<>'table' or p_payment_method is null or p_payment_method not in ('cash','card')))
    or (p_mode='table' and (p_plate is not null or p_car_model is not null))
    or (p_mode='car' and (p_plate is null or p_car_model is null or char_length(trim(p_plate)) not between 2 and 20 or char_length(trim(p_car_model)) not between 2 and 50))
  then raise exception 'CF_ORDER_DETAILS'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_request_id::text,17));
  select * into existing from public.cf_orders where request_id=p_request_id;
  if found then
    if existing.phone is distinct from p_phone or existing.source<>p_source
      or existing.payment_method is distinct from p_payment_method then raise exception 'CF_ORDER_DETAILS'; end if;
    return jsonb_build_object('number',existing.number,'token',existing.tracking_token);
  end if;
  if p_mode='car' and not cf_order_private.can_order_from_car(p_phone) then
    raise exception 'CF_CAR_NOT_ELIGIBLE';
  end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' then raise exception 'CF_ORDER_ITEMS'; end if;
  if jsonb_array_length(p_items) not between 1 and 30 then raise exception 'CF_ORDER_ITEMS'; end if;
  -- Stable lock order keeps allocations from competing checkouts in one transaction.
  for locked_key in select distinct lower(v->>'product_id') from jsonb_array_elements(p_items) v
    where (v->>'product_id') ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' order by 1 loop
    perform pg_advisory_xact_lock(hashtextextended(locked_key,1221));
  end loop;
  now_at := clock_timestamp();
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
    if product.sold_out_until > now_at then raise exception 'CF_ORDER_SOLD_OUT'; end if;
    base:=(cf_order_private.menu_effective_price(product,now_at)*100)::integer; extra:=0; selections:='[]'; selected_count:=0;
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
    regular_base:=(product.price*100)::integer;
    offer_qty:=case when base<regular_base then line_qty else 0 end;
    if offer_qty>0 and product.offer_limit is not null then
      window_at:=cf_order_private.offer_window(product,now_at);
      select greatest(product.offer_limit-u.units,0) into remaining from cf_order_private.offer_units u
      where u.product_id=product.id and u.revision=product.offer_revision and u.window_day=window_at;
      offer_qty:=least(offer_qty,coalesce(remaining,product.offer_limit));
      if offer_qty>0 then
        insert into cf_order_private.offer_units as usage(product_id,revision,window_day,units)
        values(product.id,product.offer_revision,window_at,offer_qty)
        on conflict(product_id,revision,window_day) do update set units=usage.units+excluded.units;
      end if;
    end if;
    regular_unit:=regular_base+extra;
    unit_total:=case when offer_qty>0 then base+extra else regular_unit end;
    line_total:=unit_total*offer_qty+regular_unit*(line_qty-offer_qty);
    total:=total+line_total;
    if total>2147483647 then raise exception 'CF_ORDER_ITEMS'; end if;
    snapshot:=snapshot||jsonb_build_array(jsonb_build_object('product_id',product.id,'name',product.name,'quantity',line_qty,
      'base_halalas',case when offer_qty>0 then base else regular_base end,'unit_halalas',unit_total,
      'line_halalas',line_total,'regular_unit_halalas',regular_unit,'offer_units',offer_qty,'selections',selections));
  end loop;
  if total is distinct from p_total_halalas::bigint then raise exception 'CF_ORDER_PRICE_CHANGED'; end if;
  if p_source='web' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_phone,19));
    if (select count(*) from public.cf_orders where phone=p_phone and source='web' and created_at>now_at-interval '1 minute')>=4
      then raise exception 'CF_ORDER_RATE'; end if;
  end if;
  insert into public.cf_orders(request_id,mode,phone,plate,car_model,items,total_halalas,history,source,payment_method,menu_source)
  values(p_request_id,p_mode,p_phone,trim(p_plate),trim(p_car_model),snapshot,total::integer,
    jsonb_build_array(jsonb_build_object('status','new','at',now_at,'actor',
      case when p_source='cashier' then coalesce((select email from auth.users where id=(select auth.uid())),'الكاشير') else 'الزبون' end)),
    p_source,p_payment_method,
    case when p_source='web' then (select code from cf_order_private.menu_sources where code=current_setting('cf.menu_source',true)) end)
  returning number,tracking_token into result_number,result_token;
  return jsonb_build_object('number',result_number,'token',result_token);
end; $$;

create or replace function cf_order_private.redeem_loyalty(
  p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,
  p_items jsonb,p_total_halalas integer,p_name text,p_lines integer[],p_rate integer
) returns jsonb language plpgsql security definer set search_path='' as $$
declare verified_phone text := cf_order_private.loyalty_phone();
  rate integer; saved public.cf_orders%rowtype; placed jsonb; discount bigint; spent bigint;
begin
  if verified_phone is null or verified_phone is distinct from p_phone then
    raise exception 'CF_LOYALTY_SIGN_IN';
  end if;
  if p_request_id is null or coalesce(cardinality(p_lines),0) not between 1 and 30 then
    raise exception 'CF_ORDER_ITEMS';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,17));
  select * into saved from public.cf_orders where request_id=p_request_id;
  if found then
    if saved.phone is distinct from verified_phone or saved.loyalty_spent=0 then raise exception 'CF_ORDER_DETAILS'; end if;
    return jsonb_build_object('number',saved.number,'token',saved.tracking_token);
  end if;
  select loyalty_halalas_per_100 into rate from public.cf_site_settings where id and loyalty_enabled for share;
  if not found then raise exception 'CF_LOYALTY_DISABLED'; end if;
  if rate is distinct from p_rate then raise exception 'CF_LOYALTY_RATE_CHANGED'; end if;

  -- The existing order path locks the customer's phone and validates the current menu and prices.
  placed := cf_order_private.place_named_order(p_request_id,p_mode,p_phone,p_plate,p_car_model,p_items,p_total_halalas,p_name);
  select * into strict saved from public.cf_orders where request_id=p_request_id;
  if exists(select 1 from unnest(p_lines) as n where n is null or n<1 or n>jsonb_array_length(saved.items))
    or cardinality(p_lines)<>(select count(distinct n) from unnest(p_lines) as n) then
    raise exception 'CF_ORDER_ITEMS';
  end if;
  select sum(amount),sum((amount*100 + rate - 1) / rate) into discount,spent
    from (select coalesce((item->>'line_halalas')::bigint,(item->>'unit_halalas')::bigint*(item->>'quantity')::integer) as amount
      from jsonb_array_elements(saved.items) with ordinality as line(item,position) where position=any(p_lines)) selected;
  if discount<=0 then raise exception 'CF_ORDER_ITEMS'; end if;
  -- Read after the phone lock to serialize simultaneous redemptions and awards.
  if cf_order_private.loyalty_balance(verified_phone)<spent then raise exception 'CF_LOYALTY_INSUFFICIENT'; end if;
  update public.cf_orders set total_halalas=saved.total_halalas-discount::integer,
    loyalty_spent=spent, loyalty_discount_halalas=discount::integer where number=saved.number;
  return placed;
end; $$;

create function cf_order_private.place_menu_order(p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,
  p_items jsonb,p_total_halalas integer,p_name text,p_source text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform set_config('cf.menu_source',coalesce(p_source,''),true);
  return cf_order_private.place_named_order(p_request_id,p_mode,p_phone,p_plate,p_car_model,p_items,p_total_halalas,p_name);
end; $$;
create function public.cf_place_menu_order(p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,
  p_items jsonb,p_total_halalas integer,p_name text,p_source text)
returns jsonb language sql security invoker set search_path='' as $$
  select cf_order_private.place_menu_order(p_request_id,p_mode,p_phone,p_plate,p_car_model,p_items,p_total_halalas,p_name,p_source);
$$;
create function cf_order_private.redeem_menu_order(p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,
  p_items jsonb,p_total_halalas integer,p_name text,p_lines integer[],p_rate integer,p_source text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform set_config('cf.menu_source',coalesce(p_source,''),true);
  return cf_order_private.redeem_loyalty(p_request_id,p_mode,p_phone,p_plate,p_car_model,p_items,p_total_halalas,p_name,p_lines,p_rate);
end; $$;
create function public.cf_redeem_menu_order(p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,
  p_items jsonb,p_total_halalas integer,p_name text,p_lines integer[],p_rate integer,p_source text)
returns jsonb language sql security invoker set search_path='' as $$
  select cf_order_private.redeem_menu_order(p_request_id,p_mode,p_phone,p_plate,p_car_model,p_items,p_total_halalas,p_name,p_lines,p_rate,p_source);
$$;

create function cf_order_private.weekly_menu_report(p_offset integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare from_day date; to_day date; result jsonb;
begin
  perform cf_order_private.require_menu_owner();
  if p_offset is null or p_offset not between 0 and 52 then raise exception 'CF_DATE_RANGE'; end if;
  from_day := (now() at time zone 'Asia/Riyadh')::date;
  from_day := from_day-extract(dow from from_day)::integer-(p_offset*7);
  to_day := from_day+7;
  with orders as materialized (select number,items,created_at,created_at >= (from_day::timestamp at time zone 'Asia/Riyadh') as current_week
    from public.cf_orders where source='web' and created_at >= ((from_day-7)::timestamp at time zone 'Asia/Riyadh')
      and created_at < (to_day::timestamp at time zone 'Asia/Riyadh')),
  lines as materialized (select o.number,o.current_week,(o.created_at at time zone 'Asia/Riyadh')::date as day,
    item->>'product_id' as id, item->>'name' as name, (item->>'quantity')::integer as units,
    coalesce((item->>'offer_units')::integer,0) as offer_units from orders o cross join lateral jsonb_array_elements(o.items) item),
  top_products as (select id,(array_agg(name order by day desc,number desc))[1] as name,sum(units) as units,count(distinct number) as orders
    from lines where current_week group by id order by units desc,orders desc,id limit 10),
  offers as (select id,(array_agg(name order by day desc,number desc))[1] as name,
      count(distinct number) filter(where current_week) as orders,count(distinct number) filter(where not current_week) as prior_orders,
      coalesce(sum(offer_units) filter(where current_week),0) as units
    from lines where offer_units>0 group by id order by orders desc,prior_orders desc,id),
  days as (select day,count(*) as orders from (select (created_at at time zone 'Asia/Riyadh')::date as day from orders) d group by day),
  daily as (select from_day+i as day,coalesce(d.orders,0) as orders,coalesce(prev.orders,0) as prior_orders
    from generate_series(0,6) g(i) left join days d on d.day=from_day+i left join days prev on prev.day=from_day+i-7)
  select jsonb_build_object('start',from_day,'end',to_day-1,
    'orders',(select count(*) from orders where current_week),'prior_orders',(select count(*) from orders where not current_week),
    'products',coalesce((select jsonb_agg(top_products order by units desc,orders desc,id) from top_products),'[]'::jsonb),
    'offers',coalesce((select jsonb_agg(offers order by orders desc,prior_orders desc,id) from offers),'[]'::jsonb),
    'days',(select jsonb_agg(daily order by day) from daily)) into result;
  return result;
end; $$;


create function public.cf_weekly_menu_report(p_offset integer)
returns jsonb language sql security invoker set search_path='' as $$
  select cf_order_private.weekly_menu_report(p_offset);
$$;


revoke all on function public.cf_weekly_menu_report(integer),cf_order_private.weekly_menu_report(integer) from public,anon,authenticated;
grant execute on function public.cf_weekly_menu_report(integer),cf_order_private.weekly_menu_report(integer) to authenticated;
revoke all on function public.cf_place_menu_order(uuid,text,text,text,text,jsonb,integer,text,text),cf_order_private.place_menu_order(uuid,text,text,text,text,jsonb,integer,text,text) from public,anon,authenticated;
grant execute on function public.cf_place_menu_order(uuid,text,text,text,text,jsonb,integer,text,text),cf_order_private.place_menu_order(uuid,text,text,text,text,jsonb,integer,text,text) to anon,authenticated;
revoke all on function public.cf_redeem_menu_order(uuid,text,text,text,text,jsonb,integer,text,integer[],integer,text),cf_order_private.redeem_menu_order(uuid,text,text,text,text,jsonb,integer,text,integer[],integer,text) from public,anon,authenticated;
grant execute on function public.cf_redeem_menu_order(uuid,text,text,text,text,jsonb,integer,text,integer[],integer,text),cf_order_private.redeem_menu_order(uuid,text,text,text,text,jsonb,integer,text,integer[],integer,text) to authenticated;
commit;
