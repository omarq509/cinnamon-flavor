begin;

alter table public.cf_menu_products
  add column sold_out_until timestamptz,
  add column offer_start time without time zone,
  add column offer_end time without time zone,
  add constraint cf_offer_schedule_valid check (
    (offer_start is null and offer_end is null) or
    (offer_price is not null and offer_start is not null and offer_end is not null and offer_start <> offer_end)
  );

create function cf_order_private.menu_effective_price(p_product public.cf_menu_products, p_at timestamptz)
returns numeric language sql stable security invoker set search_path='' as $$
  select case when p_product.offer_price is null then p_product.price
    when p_product.offer_start is null then p_product.offer_price
    when case when p_product.offer_start < p_product.offer_end
      then local.hour >= p_product.offer_start and local.hour < p_product.offer_end
      else local.hour >= p_product.offer_start or local.hour < p_product.offer_end end
    then p_product.offer_price else p_product.price end
  from (select (p_at at time zone 'Asia/Riyadh')::time as hour) local;
$$;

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


create function cf_order_private.set_menu_sold_out(p_id uuid, p_sold_out boolean)
returns timestamptz language plpgsql security definer set search_path='' as $$
declare until_at timestamptz;
begin
  perform cf_order_private.require_staff();
  if p_sold_out is null then raise exception 'CF_PRODUCT_INVALID'; end if;
  if p_sold_out then
    until_at := (date_trunc('day', clock_timestamp() at time zone 'Asia/Riyadh') + interval '1 day') at time zone 'Asia/Riyadh';
  end if;
  update public.cf_menu_products set sold_out_until=until_at where id=p_id and visible
    and exists(select 1 from public.cf_menu_categories c where c.id=category_id and c.visible);
  if not found then raise exception 'CF_ORDER_UNAVAILABLE'; end if;
  return until_at;
end; $$;

create function public.cf_set_menu_sold_out(p_id uuid,p_sold_out boolean)
returns timestamptz language sql security invoker set search_path='' as $$
  select cf_order_private.set_menu_sold_out(p_id,p_sold_out);
$$;

create table cf_order_private.menu_activity (
  product_id uuid not null,
  day date not null,
  visitor uuid not null,
  event text not null check (event in ('view','cart')),
  primary key(day,product_id,visitor,event)
);
alter table cf_order_private.menu_activity enable row level security;

create function cf_order_private.record_menu_activity(p_product uuid,p_visitor uuid,p_event text)
returns void language sql security definer set search_path='' as $$
  insert into cf_order_private.menu_activity(product_id,day,visitor,event)
  select p.id,(now() at time zone 'Asia/Riyadh')::date,p_visitor,p_event
  from public.cf_menu_products p join public.cf_menu_categories c on c.id=p.category_id
  where p.id=p_product and p.visible and c.visible and p_visitor is not null and p_event in ('view','cart')
  on conflict do nothing;
$$;

create function public.cf_record_menu_activity(p_product uuid,p_visitor uuid,p_event text)
returns void language sql security invoker set search_path='' as $$
  select cf_order_private.record_menu_activity(p_product,p_visitor,p_event);
$$;

create function cf_order_private.require_menu_owner()
returns void language plpgsql stable security invoker set search_path='' as $$
begin
  if not exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())) then
    raise exception 'CF_FORBIDDEN';
  end if;
end; $$;

create function cf_order_private.menu_performance(p_days integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare since_at date; result jsonb;
begin
  perform cf_order_private.require_menu_owner();
  if p_days is null or p_days not in (7,30,90) then raise exception 'CF_DATE_RANGE'; end if;
  since_at := (now() at time zone 'Asia/Riyadh')::date - (p_days - 1);
  with activity as (
    select product_id, count(*) filter(where event='view') as views, count(*) filter(where event='cart') as carts
    from cf_order_private.menu_activity where day >= since_at group by product_id
  ), orders as (
    select item->>'product_id' as product_id, count(distinct o.number) as orders
    from public.cf_orders o cross join lateral jsonb_array_elements(o.items) item
    where o.source='web' and o.created_at >= (since_at::timestamp at time zone 'Asia/Riyadh')
    group by item->>'product_id'
  ), report as (
    select p.id,p.name,c.name as category,coalesce(a.views,0) as views,coalesce(a.carts,0) as carts,coalesce(o.orders,0) as orders
    from public.cf_menu_products p join public.cf_menu_categories c on c.id=p.category_id
    left join activity a on a.product_id=p.id left join orders o on o.product_id=p.id::text
  )
  select coalesce(jsonb_agg(report order by views desc,orders desc,name,id),'[]'::jsonb) into result from report;
  return result;
end; $$;

create function public.cf_menu_performance(p_days integer)
returns jsonb language sql stable security invoker set search_path='' as $$
  select cf_order_private.menu_performance(p_days);
$$;

create table cf_order_private.menu_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  entity text not null,
  label text not null,
  action text not null,
  actor text,
  changes jsonb not null
);
alter table cf_order_private.menu_audit enable row level security;

create function cf_order_private.audit_menu_change()
returns trigger language plpgsql security definer set search_path='' as $$
declare before_row jsonb; after_row jsonb; diff jsonb; label text; category text;
begin
  before_row := coalesce(to_jsonb(old),'{}'::jsonb);
  after_row := coalesce(to_jsonb(new),'{}'::jsonb);
  select jsonb_object_agg(k,jsonb_build_object('from',before_row->k,'to',after_row->k)) into diff
  from jsonb_object_keys(before_row || after_row) as t(k)
  where k in ('name','price','offer_price','offer_start','offer_end','sold_out_until',
    'note','image','category_id','position','visible','option_group_ids','mode','required','min_select','max_select','choices')
    and (before_row->k is distinct from after_row->k);
  if diff is not null then
    label := coalesce(after_row->>'name',before_row->>'name','');
    if tg_table_name='cf_menu_products' then
      select name into category from public.cf_menu_categories
      where id=coalesce(after_row->>'category_id',before_row->>'category_id');
      if category is not null then label := label || ' · ' || category; end if;
    end if;
    insert into cf_order_private.menu_audit(entity,label,action,actor,changes)
    values(tg_table_name,label,tg_op,
      (select email from auth.users where id=(select auth.uid())),diff);
  end if;
  return null;
end; $$;

create trigger cf_menu_product_audit after insert or update or delete on public.cf_menu_products
for each row execute function cf_order_private.audit_menu_change();
create trigger cf_menu_category_audit after insert or update or delete on public.cf_menu_categories
for each row execute function cf_order_private.audit_menu_change();
create trigger cf_menu_options_audit after insert or update or delete on public.cf_option_groups
for each row execute function cf_order_private.audit_menu_change();

create function cf_order_private.menu_audit_page(p_before bigint)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  perform cf_order_private.require_menu_owner();
  select coalesce(jsonb_agg(r order by id desc),'[]'::jsonb) into result
  from (select * from cf_order_private.menu_audit where p_before is null or id < p_before order by id desc limit 31) r;
  return result;
end; $$;

create function public.cf_menu_audit(p_before bigint default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  select cf_order_private.menu_audit_page(p_before);
$$;

revoke all on function cf_order_private.menu_effective_price(public.cf_menu_products,timestamptz),
  cf_order_private.set_menu_sold_out(uuid,boolean),public.cf_set_menu_sold_out(uuid,boolean),
  cf_order_private.record_menu_activity(uuid,uuid,text),public.cf_record_menu_activity(uuid,uuid,text),
  cf_order_private.require_menu_owner(),cf_order_private.menu_performance(integer),public.cf_menu_performance(integer),
  cf_order_private.audit_menu_change(),cf_order_private.menu_audit_page(bigint),public.cf_menu_audit(bigint)
  from public,anon,authenticated;
grant execute on function cf_order_private.record_menu_activity(uuid,uuid,text),public.cf_record_menu_activity(uuid,uuid,text) to anon,authenticated;
grant execute on function cf_order_private.set_menu_sold_out(uuid,boolean),public.cf_set_menu_sold_out(uuid,boolean),
  cf_order_private.menu_performance(integer),public.cf_menu_performance(integer),
  cf_order_private.menu_audit_page(bigint),public.cf_menu_audit(bigint) to authenticated;
commit;
