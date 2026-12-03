-- Apply after product_offers.sql.
begin;

alter table public.cf_site_settings
  add column car_branch_latitude numeric(9,6) not null default 16.923547 check (car_branch_latitude between -90 and 90),
  add column car_branch_longitude numeric(9,6) not null default 42.555691 check (car_branch_longitude between -180 and 180),
  add column car_radius_m integer not null default 150 check (car_radius_m > 0);
grant update(car_branch_latitude,car_branch_longitude,car_radius_m) on public.cf_site_settings to authenticated;

create function public.cf_check_car_location(
  p_latitude double precision,p_longitude double precision,p_accuracy double precision
) returns void language plpgsql security invoker set search_path='' as $$
declare
  branch_lat double precision; branch_lon double precision; radius_m integer;
  arc double precision;
begin
  select car_branch_latitude,car_branch_longitude,car_radius_m into branch_lat,branch_lon,radius_m
  from public.cf_site_settings where id=true;
  if not found then raise exception 'CF_CAR_LOCATION_UNAVAILABLE'; end if;
  if p_latitude is null or p_latitude not between -90 and 90
    or p_longitude is null or p_longitude not between -180 and 180
    or p_accuracy is null or p_accuracy < 0
  then raise exception 'CF_CAR_LOCATION_REQUIRED'; end if;
  if p_accuracy > radius_m then raise exception 'CF_CAR_LOCATION_ACCURACY'; end if;
  arc := power(sin(radians(p_latitude-branch_lat)/2),2)
    + cos(radians(branch_lat))*cos(radians(p_latitude))*power(sin(radians(p_longitude-branch_lon)/2),2);
  if 12742000 * asin(sqrt(least(1.0,greatest(0.0,arc)))) > radius_m then
    raise exception 'CF_CAR_LOCATION_OUTSIDE';
  end if;
end; $$;
revoke all on function public.cf_check_car_location(double precision,double precision,double precision) from public,anon,authenticated;
grant execute on function public.cf_check_car_location(double precision,double precision,double precision) to anon,authenticated;

-- Keep the existing order validation and snapshots. Location is used only for the range check.
create or replace function cf_order_private.place_geolocated(
  p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,p_items jsonb,p_total_halalas integer,
  p_latitude double precision,p_longitude double precision,p_accuracy double precision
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
  if p_mode='car' then
    perform public.cf_check_car_location(p_latitude,p_longitude,p_accuracy);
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

revoke all on function cf_order_private.place_geolocated(uuid,text,text,text,text,jsonb,integer,double precision,double precision,double precision) from public,anon,authenticated;
grant execute on function cf_order_private.place_geolocated(uuid,text,text,text,text,jsonb,integer,double precision,double precision,double precision) to anon,authenticated;

-- The previous endpoint stays compatible with dine-in orders and idempotent retries.
create or replace function cf_order_private.place(
  p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,p_items jsonb,p_total_halalas integer
) returns jsonb language sql security invoker set search_path='' as $$
  select cf_order_private.place_geolocated(p_request_id,p_mode,p_phone,p_plate,p_car_model,p_items,p_total_halalas,null,null,null);
$$;

create function public.cf_place_order_at_location(
  p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,p_items jsonb,p_total_halalas integer,
  p_latitude double precision,p_longitude double precision,p_accuracy double precision
) returns jsonb language sql security invoker set search_path='' as $$
  select cf_order_private.place_geolocated(p_request_id,p_mode,p_phone,p_plate,p_car_model,p_items,p_total_halalas,
    p_latitude,p_longitude,p_accuracy);
$$;
revoke all on function public.cf_place_order_at_location(uuid,text,text,text,text,jsonb,integer,double precision,double precision,double precision) from public,anon,authenticated;
grant execute on function public.cf_place_order_at_location(uuid,text,text,text,text,jsonb,integer,double precision,double precision,double precision) to anon,authenticated;

commit;
