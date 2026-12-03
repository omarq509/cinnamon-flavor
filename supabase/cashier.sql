-- Apply after customers.sql.
begin;

alter table public.cf_orders
  alter column phone drop not null,
  add column source text not null default 'web',
  add column payment_method text,
  add constraint cf_order_source_details check (
    (source='web' and phone is not null and payment_method is null)
    or
    (source='cashier' and mode='table' and payment_method is not null and payment_method in ('cash','card'))
  );

-- The online ordering switch controls the website, while signed-in staff can still enter sales.
create or replace function cf_order_private.check_ordering_enabled()
returns trigger language plpgsql security definer set search_path='' as $$
declare enabled boolean;
begin
  if new.source='cashier' then return new; end if;
  select ordering_enabled into enabled from public.cf_site_settings where id=true for share;
  if enabled is distinct from true then raise exception 'CF_ORDER_DISABLED'; end if;
  return new;
end; $$;

-- Reuse the same product, options, prices, and idempotency checks for both sources.
create or replace function cf_order_private.record_order(
  p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,p_items jsonb,p_total_halalas integer,
  p_source text,p_payment_method text
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  existing public.cf_orders%rowtype; line jsonb; product public.cf_menu_products%rowtype; grp public.cf_option_groups%rowtype;
  choice jsonb; ids uuid[]; picked integer; selected_count integer; extra bigint; base integer;
  unit_total bigint; total bigint:=0; units integer:=0; selections jsonb; snapshot jsonb:='[]'; seen text[]:='{}';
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
  if p_source='web' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_phone,19));
    if (select count(*) from public.cf_orders where phone=p_phone and source='web' and created_at>now_at-interval '1 minute')>=4
      then raise exception 'CF_ORDER_RATE'; end if;
  end if;
  insert into public.cf_orders(request_id,mode,phone,plate,car_model,items,total_halalas,history,source,payment_method)
  values(p_request_id,p_mode,p_phone,trim(p_plate),trim(p_car_model),snapshot,total::integer,
    jsonb_build_array(jsonb_build_object('status','new','at',now_at,'actor',
      case when p_source='cashier' then coalesce((select email from auth.users where id=(select auth.uid())),'الكاشير') else 'الزبون' end)),
    p_source,p_payment_method)
  returning number,tracking_token into result_number,result_token;
  return jsonb_build_object('number',result_number,'token',result_token);
end; $$;

revoke all on function cf_order_private.record_order(uuid,text,text,text,text,jsonb,integer,text,text) from public,anon,authenticated;

-- Existing online callers retain the same API.
create or replace function cf_order_private.place(
  p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,p_items jsonb,p_total_halalas integer
) returns jsonb language sql security definer set search_path='' as $$
  select cf_order_private.record_order(p_request_id,p_mode,p_phone,p_plate,p_car_model,p_items,p_total_halalas,'web',null);
$$;

create function cf_order_private.place_cashier(
  p_request_id uuid,p_phone text,p_items jsonb,p_total_halalas integer,p_payment_method text
) returns bigint language plpgsql security definer set search_path='' as $$
declare placed jsonb;
begin
  perform cf_order_private.require_staff();
  placed := cf_order_private.record_order(p_request_id,'table',p_phone,null,null,p_items,p_total_halalas,'cashier',p_payment_method);
  return (placed->>'number')::bigint;
end; $$;
revoke all on function cf_order_private.place_cashier(uuid,text,jsonb,integer,text) from public,anon,authenticated;
grant execute on function cf_order_private.place_cashier(uuid,text,jsonb,integer,text) to authenticated;

create function public.cf_place_cashier_order(
  p_request_id uuid,p_phone text,p_items jsonb,p_total_halalas integer,p_payment_method text
) returns bigint language sql security invoker set search_path='' as $$
  select cf_order_private.place_cashier(p_request_id,p_phone,p_items,p_total_halalas,p_payment_method);
$$;
revoke all on function public.cf_place_cashier_order(uuid,text,jsonb,integer,text) from public,anon,authenticated;
grant execute on function public.cf_place_cashier_order(uuid,text,jsonb,integer,text) to authenticated;

-- Phone-less sales are still searchable by order number and included in sales totals.
create or replace function cf_order_private.search(p_filter jsonb,p_page integer,p_page_size integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  q text:=cf_order_private.normalize(p_filter->>'q'); item_q text:=cf_order_private.normalize(p_filter->>'item');
  status_filter text:=coalesce(p_filter->>'status',''); mode_filter text:=coalesce(p_filter->>'mode','');
  from_at timestamptz:=nullif(p_filter->>'from','')::timestamptz; to_at timestamptz:=nullif(p_filter->>'to','')::timestamptz;
  min_total bigint:=nullif(p_filter->>'min_total','')::bigint; max_total bigint:=nullif(p_filter->>'max_total','')::bigint;
  sort_by text:=coalesce(p_filter->>'sort','date_desc'); group_by text:=coalesce(p_filter->>'group_by','day');
  result jsonb;
begin
  perform cf_order_private.require_staff();
  if p_filter is null or jsonb_typeof(p_filter)<>'object' or p_page is null or p_page<1 or p_page>1000000 or p_page_size is null or p_page_size not between 1 and 100
    or status_filter not in ('','active','new','preparing','delivered') or mode_filter not in ('','table','car')
    or sort_by not in ('date_desc','date_asc','total_desc','total_asc') or group_by not in ('day','hour','status','mode')
    or char_length(p_filter->>'q')>100 or char_length(p_filter->>'item')>100
    or min_total<0 or max_total<0 or min_total>max_total or from_at>to_at then raise exception 'CF_FILTER_INVALID'; end if;
  with filtered as materialized (
    select o.*,case group_by when 'status' then o.status when 'mode' then o.mode
      when 'hour' then to_char(o.created_at at time zone 'Asia/Riyadh','HH24')
      else to_char(o.created_at at time zone 'Asia/Riyadh','YYYY-MM-DD') end as bucket
    from public.cf_orders o where
      (q='' or position(q in cf_order_private.normalize(o.number::text||' '||coalesce(o.phone,'')||' '||coalesce(o.plate,'')||' '||coalesce(o.car_model,'')))>0)
      and (item_q='' or exists(
        select 1 from jsonb_array_elements(o.items) i where position(item_q in cf_order_private.normalize(
          coalesce(i->>'name','')||' '||coalesce(i->>'crop_name','')||' '||
          coalesce((select string_agg((s->>'group_name')||' '||(s->>'name'),' ') from jsonb_array_elements(coalesce(i->'selections','[]')) s),'')
        ))>0))
      and (status_filter='' or o.status=status_filter or (status_filter='active' and o.status in ('new','preparing')))
      and (mode_filter='' or o.mode=mode_filter)
      and (from_at is null or o.created_at>=from_at) and (to_at is null or o.created_at<=to_at)
      and (min_total is null or o.total_halalas>=min_total) and (max_total is null or o.total_halalas<=max_total)
  ), ranked as (
    select f.*,row_number() over(order by
      case when sort_by='date_desc' then created_at end desc,
      case when sort_by='date_asc' then created_at end asc,
      case when sort_by='total_desc' then total_halalas end desc,
      case when sort_by='total_asc' then total_halalas end asc,
      case when sort_by in ('date_desc','total_desc') then number end desc,
      case when sort_by in ('date_asc','total_asc') then number end asc) as rank
    from filtered f
  ), buckets as (
    select bucket as key,count(*) as count,sum(total_halalas) as total_halalas,count(distinct phone) as phones
    from filtered group by bucket
  )
  select jsonb_build_object(
    'rows',coalesce((select jsonb_agg(to_jsonb(r)-'tracking_token'-'request_id'-'rank'-'bucket' order by rank)
      from ranked r where rank>(p_page::bigint-1)*p_page_size and rank<=p_page::bigint*p_page_size),'[]'),
    'summary',jsonb_build_object(
      'count',(select count(*) from filtered),'phones',(select count(distinct phone) from filtered),
      'total_halalas',(select coalesce(sum(total_halalas),0) from filtered),
      'units',(select coalesce(sum((item->>'quantity')::integer),0) from filtered f cross join lateral jsonb_array_elements(f.items) item)),
    'buckets',coalesce((select jsonb_agg(to_jsonb(b) order by key) from buckets b),'[]'),
    'latest_number',(select coalesce(max(number),0) from public.cf_orders),
    'new_count',(select count(*) from public.cf_orders where status='new')
  ) into result;
  return result;
end; $$;

commit;
