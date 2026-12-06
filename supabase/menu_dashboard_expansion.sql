begin;

alter table public.cf_site_settings
  add column loyalty_favorites_count integer not null default 3
    check (loyalty_favorites_count between 1 and 10);
grant update (loyalty_favorites_count) on public.cf_site_settings to authenticated;

alter table cf_order_private.menu_sources
  add column kind text not null default 'other' check (kind in ('table','counter','other'));
update cf_order_private.menu_sources set kind='table' where code='tables';
update cf_order_private.menu_sources set kind='counter' where code='counter';

create function cf_order_private.create_menu_source(p_kind text,p_name text)
returns text language plpgsql security definer set search_path='' as $$
declare new_code text;
begin
  perform cf_order_private.require_menu_owner();
  if p_kind is null or p_kind not in ('table','counter','other') or p_name is null
    or char_length(btrim(p_name)) not between 1 and 80 then raise exception 'CF_MENU_SOURCE'; end if;
  new_code := p_kind || '-' || replace(gen_random_uuid()::text,'-','');
  insert into cf_order_private.menu_sources(code,name,kind) values(new_code,btrim(p_name),p_kind);
  return new_code;
end; $$;

create function public.cf_create_menu_source(p_kind text,p_name text)
returns text language sql security invoker set search_path='' as $$
  select cf_order_private.create_menu_source(p_kind,p_name);
$$;
revoke all on function cf_order_private.create_menu_source(text,text),public.cf_create_menu_source(text,text) from public,anon,authenticated;
grant execute on function cf_order_private.create_menu_source(text,text),public.cf_create_menu_source(text,text) to authenticated;

create table cf_order_private.menu_campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  scope text not null check (scope in ('products','category','all')),
  product_ids uuid[] not null default '{}',
  category_id text references public.cf_menu_categories(id) on delete cascade,
  discount_bps integer not null check (discount_bps between 1 and 10000),
  starts_on date not null,
  ends_on date not null check (ends_on>=starts_on),
  enabled boolean not null default true,
  created_at timestamptz not null default clock_timestamp(),
  check (
    (scope='products' and cardinality(product_ids)>0 and category_id is null) or
    (scope='category' and cardinality(product_ids)=0 and category_id is not null) or
    (scope='all' and cardinality(product_ids)=0 and category_id is null)
  )
);
alter table cf_order_private.menu_campaigns enable row level security;

create function cf_order_private.create_menu_campaign(p_name text,p_scope text,p_products uuid[],p_category text,
  p_discount_bps integer,p_start date,p_end date)
returns uuid language plpgsql security definer set search_path='' as $$
declare new_id uuid;
begin
  perform cf_order_private.require_menu_owner();
  if p_name is null or char_length(btrim(p_name)) not between 1 and 80 or p_scope is null
    or p_scope not in ('products','category','all') or p_start is null or p_end is null or p_end<p_start
    or not isfinite(p_start) or not isfinite(p_end) or p_discount_bps is null or p_discount_bps not between 1 and 10000
    or p_products is null then raise exception 'CF_MENU_CAMPAIGN'; end if;
  if p_scope='products' and (cardinality(p_products)=0 or
    cardinality(p_products)<>(select count(*) from public.cf_menu_products where id=any(p_products))) then
    raise exception 'CF_MENU_CAMPAIGN';
  end if;
  if p_scope='category' and not exists(select 1 from public.cf_menu_categories where id=p_category) then
    raise exception 'CF_MENU_CAMPAIGN';
  end if;
  perform pg_advisory_xact_lock(24190,418);
  insert into cf_order_private.menu_campaigns(name,scope,product_ids,category_id,discount_bps,starts_on,ends_on)
    values(btrim(p_name),p_scope,p_products,p_category,p_discount_bps,p_start,p_end) returning id into new_id;
  return new_id;
end; $$;

create function cf_order_private.set_menu_campaign(p_id uuid,p_enabled boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform cf_order_private.require_menu_owner();
  if p_id is null or p_enabled is null then raise exception 'CF_MENU_CAMPAIGN'; end if;
  perform pg_advisory_xact_lock(24190,418);
  update cf_order_private.menu_campaigns set enabled=p_enabled where id=p_id;
  if not found then raise exception 'CF_MENU_CAMPAIGN'; end if;
end; $$;

create function cf_order_private.menu_campaigns_admin()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  perform cf_order_private.require_menu_owner();
  select coalesce(jsonb_agg(c order by created_at desc,id desc),'[]'::jsonb)
    into result from cf_order_private.menu_campaigns c;
  return result;
end; $$;

create function cf_order_private.product_campaign(p_product public.cf_menu_products,p_day date)
returns cf_order_private.menu_campaigns language sql stable security invoker set search_path='' as $$
  select c.* from cf_order_private.menu_campaigns c
  where c.enabled and p_day between c.starts_on and c.ends_on and
    (c.scope='all' or c.category_id=p_product.category_id or p_product.id=any(c.product_ids))
  order by case c.scope when 'products' then 0 when 'category' then 1 else 2 end,c.created_at desc,c.id desc
  limit 1;
$$;

create function cf_order_private.active_menu_campaigns()
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(p.id,jsonb_build_object(
    'id', c.id, 'name', c.name, 'discount_bps', c.discount_bps,
    'starts_on', c.starts_on, 'ends_on', c.ends_on)), '{}'::jsonb)
  from public.cf_menu_products p join public.cf_menu_categories pc on pc.id=p.category_id
  cross join lateral cf_order_private.product_campaign(p,(now() at time zone 'Asia/Riyadh')::date) c
  where p.visible and pc.visible and c.id is not null;
$$;

create function public.cf_create_menu_campaign(p_name text,p_scope text,p_products uuid[],p_category text,
  p_discount_bps integer,p_start date,p_end date)
returns uuid language sql security invoker set search_path='' as $$
  select cf_order_private.create_menu_campaign(p_name,p_scope,p_products,p_category,p_discount_bps,p_start,p_end);
$$;
create function public.cf_set_menu_campaign(p_id uuid,p_enabled boolean)
returns void language sql security invoker set search_path='' as $$
  select cf_order_private.set_menu_campaign(p_id,p_enabled);
$$;
create function public.cf_menu_campaigns_admin()
returns jsonb language sql stable security invoker set search_path='' as $$
  select cf_order_private.menu_campaigns_admin();
$$;
create function public.cf_active_menu_campaigns()
returns jsonb language sql stable security invoker set search_path='' as $$
  select cf_order_private.active_menu_campaigns();
$$;

revoke all on function cf_order_private.product_campaign(public.cf_menu_products,date) from public,anon,authenticated;
revoke all on function
  cf_order_private.create_menu_campaign(text,text,uuid[],text,integer,date,date),cf_order_private.set_menu_campaign(uuid,boolean),
  cf_order_private.menu_campaigns_admin(),public.cf_create_menu_campaign(text,text,uuid[],text,integer,date,date),
  public.cf_set_menu_campaign(uuid,boolean),public.cf_menu_campaigns_admin(),
  cf_order_private.active_menu_campaigns(),public.cf_active_menu_campaigns() from public,anon,authenticated;
grant execute on function
  cf_order_private.create_menu_campaign(text,text,uuid[],text,integer,date,date),cf_order_private.set_menu_campaign(uuid,boolean),
  cf_order_private.menu_campaigns_admin(),public.cf_create_menu_campaign(text,text,uuid[],text,integer,date,date),
  public.cf_set_menu_campaign(uuid,boolean),public.cf_menu_campaigns_admin() to authenticated;
grant execute on function cf_order_private.active_menu_campaigns(),public.cf_active_menu_campaigns() to anon,authenticated;

create or replace function public.cf_search_customers_sorted(p_query text,p_page integer,p_sort text)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  reset_at timestamptz := (select statistics_reset_at from public.cf_site_settings where id);
  result jsonb;
begin
  if not exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())) then
    raise exception 'CF_FORBIDDEN';
  end if;
  if p_query is null or p_query !~ '^[0-9]{0,10}$' or p_page is null or p_page < 1 or p_sort is null or p_sort not in ('first','points','orders','sales') then
    raise exception 'CF_CUSTOMER_INVALID';
  end if;

  with activity as (
    select phone,
      min(created_at) filter(where created_at>=reset_at) as first_order,
      max(created_at) filter(where created_at>=reset_at) as last_order,
      count(*) filter(where created_at>=reset_at) as order_count,
      count(*) filter(where mode='table' and status='delivered' and created_at>=reset_at) as completed_local,
      count(*) filter(where mode='table' and status='delivered') as lifetime_local,
      sum(total_halalas) filter(where status='delivered' and created_at>=reset_at) as delivered_halalas,
      sum(loyalty_earned::bigint-loyalty_spent)::bigint as loyalty_balance
    from public.cf_orders where phone like '%'||p_query||'%' group by phone
  ), records as (
    select coalesce(a.phone,c.phone) as phone, a.first_order,a.last_order,c.created_at as registered_at,c.name,
      coalesce(a.order_count,0) as order_count,coalesce(a.completed_local,0) as completed_local,
      coalesce(a.loyalty_balance,0) as loyalty_balance,
      coalesce(a.delivered_halalas,0) as delivered_halalas,
      coalesce(c.car_enabled_manually,false) as car_enabled_manually,
      coalesce(c.car_enabled_manually,false)
        or coalesce(a.lifetime_local,0) >= (select car_min_local_orders from public.cf_site_settings where id) as car_eligible
    from activity a full join (select * from public.cf_customers where phone like '%'||p_query||'%') c using(phone)
  ), ranked as (
    select records.*,row_number() over(order by
      case p_sort when 'points' then loyalty_balance when 'orders' then order_count when 'sales' then delivered_halalas end desc,
      first_order asc nulls last,registered_at asc nulls last,phone) as rank
    from records
  ), page as (
    select * from ranked order by rank limit 25 offset (p_page::bigint-1)*25
  )
  select jsonb_build_object('count',(select count(*) from records),'active_count',(select count(*) from records where order_count>0 or registered_at>=reset_at),
    'statistics_reset_at',nullif(reset_at,'-infinity'),'rows',
    coalesce(jsonb_agg(to_jsonb(page)-'rank' order by rank),'[]'::jsonb))
  into result from page;
  return result;
end; $$;
revoke all on function public.cf_search_customers_sorted(text,integer,text) from public,anon,authenticated;
grant execute on function public.cf_search_customers_sorted(text,integer,text) to authenticated;

create or replace function public.cf_search_customers(p_query text default '',p_page integer default 1)
returns jsonb language sql stable security invoker set search_path='' as $$
  select public.cf_search_customers_sorted(p_query,p_page,'first');
$$;

create or replace function cf_order_private.sources_report(p_days integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare since_at date; result jsonb;
  reset_at timestamptz := (select statistics_reset_at from public.cf_site_settings where id);
begin
  perform cf_order_private.require_menu_owner();
  if p_days is null or p_days not in (7,30,90) then raise exception 'CF_DATE_RANGE'; end if;
  since_at := (now() at time zone 'Asia/Riyadh')::date-(p_days-1);
  with visits as (select source,count(*) as visits from cf_order_private.menu_source_visits where day>=since_at and recorded_at>=reset_at group by source),
    orders as (select menu_source,count(*) as orders from public.cf_orders
      where source='web' and created_at >= reset_at and created_at >= (since_at::timestamp at time zone 'Asia/Riyadh') group by menu_source),
    combined as (select s.code,s.name,s.kind,coalesce(v.visits,0) as visits,coalesce(o.orders,0) as orders
      from cf_order_private.menu_sources s left join visits v on v.source=s.code left join orders o on o.menu_source=s.code
      union all select null,'مباشر أو دون مصدر',null,null,coalesce((select orders from orders where menu_source is null),0))
  select jsonb_agg(rows order by code nulls last) into result from combined rows;
  return result;
end; $$;

create or replace function cf_order_private.record_order(
  p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,p_items jsonb,p_total_halalas integer,
  p_source text,p_payment_method text
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  existing public.cf_orders%rowtype; line jsonb; product public.cf_menu_products%rowtype; grp public.cf_option_groups%rowtype;
  campaign cf_order_private.menu_campaigns%rowtype; campaign_revision uuid;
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
  perform pg_advisory_xact_lock_shared(24190,418);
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
    campaign_revision:=null;
    if base=regular_base then
      select * into campaign from cf_order_private.product_campaign(product,(now_at at time zone 'Asia/Riyadh')::date);
      if campaign.id is not null then
        base:=round(regular_base*(10000-campaign.discount_bps)/10000.0)::bigint;
        campaign_revision:=campaign.id;
      end if;
    end if;
    offer_qty:=case when base<regular_base then line_qty else 0 end;
    if offer_qty>0 and campaign_revision is null and product.offer_limit is not null then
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
      'line_halalas',line_total,'regular_unit_halalas',regular_unit,'offer_units',offer_qty,
      'offer_revision',case when offer_qty>0 then coalesce(campaign_revision,product.offer_revision) end,'selections',selections));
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

commit;
