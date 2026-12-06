begin;

alter table public.cf_site_settings
  add column if not exists statistics_reset_at timestamptz not null default '-infinity';
alter table cf_order_private.menu_activity
  add column if not exists recorded_at timestamptz not null default '-infinity';
alter table cf_order_private.menu_source_visits
  add column if not exists recorded_at timestamptz not null default '-infinity';

create or replace function cf_order_private.reset_statistics()
returns timestamptz language plpgsql security definer set search_path='' as $$
declare reset_at timestamptz;
begin
  perform cf_order_private.require_menu_owner();
  update public.cf_site_settings
    set statistics_reset_at = greatest(statistics_reset_at, clock_timestamp())
    where id=true returning statistics_reset_at into strict reset_at;
  return reset_at;
end; $$;
revoke all on function cf_order_private.reset_statistics() from public,anon,authenticated;
grant execute on function cf_order_private.reset_statistics() to authenticated;

create or replace function public.cf_reset_statistics()
returns timestamptz language sql security invoker set search_path='' as $$
  select cf_order_private.reset_statistics();
$$;
revoke all on function public.cf_reset_statistics() from public,anon,authenticated;
grant execute on function public.cf_reset_statistics() to authenticated;

create or replace function cf_order_private.search(p_filter jsonb,p_page integer,p_page_size integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  q text:=cf_order_private.normalize(p_filter->>'q'); item_q text:=cf_order_private.normalize(p_filter->>'item');
  status_filter text:=coalesce(p_filter->>'status',''); mode_filter text:=coalesce(p_filter->>'mode','');
  from_at timestamptz:=nullif(p_filter->>'from','')::timestamptz; to_at timestamptz:=nullif(p_filter->>'to','')::timestamptz;
  min_total bigint:=nullif(p_filter->>'min_total','')::bigint; max_total bigint:=nullif(p_filter->>'max_total','')::bigint;
  sort_by text:=coalesce(p_filter->>'sort','date_desc'); group_by text:=coalesce(p_filter->>'group_by','day');
  reset_at timestamptz := (select statistics_reset_at from public.cf_site_settings where id);
  include_previous boolean := coalesce(p_filter->>'include_previous' = 'true',false);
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
      (include_previous or o.created_at >= reset_at) and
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
    'new_count',(select count(*) from public.cf_orders where status='new' and created_at>=reset_at),
    'previous_open_count',(select count(*) from public.cf_orders where status in ('new','preparing') and created_at<reset_at),
    'statistics_reset_at',nullif(reset_at,'-infinity')
  ) into result;
  return result;
end; $$;

create or replace function public.cf_search_customers(p_query text default '',p_page integer default 1)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  reset_at timestamptz := (select statistics_reset_at from public.cf_site_settings where id);
  result jsonb;
begin
  if not exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())) then
    raise exception 'CF_FORBIDDEN';
  end if;
  if p_query is null or p_query !~ '^[0-9]{0,10}$' or p_page is null or p_page < 1 then
    raise exception 'CF_CUSTOMER_INVALID';
  end if;

  with activity as (
    select phone,
      min(created_at) filter(where created_at>=reset_at) as first_order,
      max(created_at) filter(where created_at>=reset_at) as last_order,
      count(*) filter(where created_at>=reset_at) as order_count,
      count(*) filter(where mode='table' and status='delivered' and created_at>=reset_at) as completed_local,
      count(*) filter(where mode='table' and status='delivered') as lifetime_local,
      sum(loyalty_earned::bigint-loyalty_spent)::bigint as loyalty_balance
    from public.cf_orders where phone like '%'||p_query||'%' group by phone
  ), records as (
    select coalesce(a.phone,c.phone) as phone, a.first_order,a.last_order,c.created_at as registered_at,c.name,
      coalesce(a.order_count,0) as order_count,coalesce(a.completed_local,0) as completed_local,
      coalesce(a.loyalty_balance,0) as loyalty_balance,
      coalesce(c.car_enabled_manually,false) as car_enabled_manually,
      coalesce(c.car_enabled_manually,false)
        or coalesce(a.lifetime_local,0) >= (select car_min_local_orders from public.cf_site_settings where id) as car_eligible
    from activity a full join (select * from public.cf_customers where phone like '%'||p_query||'%') c using(phone)
  ), page as (
    select * from records order by first_order asc nulls last,registered_at asc nulls last,phone
    limit 25 offset (p_page::bigint-1)*25
  )
  select jsonb_build_object('count',(select count(*) from records),'active_count',(select count(*) from records where order_count>0 or registered_at>=reset_at),
    'statistics_reset_at',nullif(reset_at,'-infinity'),'rows',
    coalesce(jsonb_agg(to_jsonb(page) order by first_order asc nulls last,registered_at asc nulls last,phone),'[]'::jsonb))
  into result from page;
  return result;
end; $$;

create or replace function cf_order_private.record_menu_activity(p_product uuid,p_visitor uuid,p_event text)
returns void language sql security definer set search_path='' as $$
  insert into cf_order_private.menu_activity(product_id,day,visitor,event,recorded_at)
  select p.id,(now() at time zone 'Asia/Riyadh')::date,p_visitor,p_event,statement_timestamp()
  from public.cf_menu_products p join public.cf_menu_categories c on c.id=p.category_id
  where p.id=p_product and p.visible and c.visible and p_visitor is not null and p_event in ('view','cart')
  on conflict (day,product_id,visitor,event) do update set recorded_at=excluded.recorded_at
  where cf_order_private.menu_activity.recorded_at <
    (select statistics_reset_at from public.cf_site_settings where id);
$$;

create or replace function cf_order_private.record_source_visit(p_source text,p_visitor uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_visitor is null or not exists(select 1 from cf_order_private.menu_sources where code=p_source) then return false; end if;
  insert into cf_order_private.menu_source_visits(source,day,visitor,recorded_at)
    values(p_source,(now() at time zone 'Asia/Riyadh')::date,p_visitor,statement_timestamp())
    on conflict (source,day,visitor) do update set recorded_at=excluded.recorded_at
    where cf_order_private.menu_source_visits.recorded_at <
      (select statistics_reset_at from public.cf_site_settings where id);
  return true;
end; $$;

create or replace function cf_order_private.menu_performance(p_days integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare since_at date; result jsonb;
  reset_at timestamptz := (select statistics_reset_at from public.cf_site_settings where id);
begin
  perform cf_order_private.require_menu_owner();
  if p_days is null or p_days not in (7,30,90) then raise exception 'CF_DATE_RANGE'; end if;
  since_at := (now() at time zone 'Asia/Riyadh')::date - (p_days - 1);
  with activity as (
    select product_id, count(*) filter(where event='view') as views, count(*) filter(where event='cart') as carts
    from cf_order_private.menu_activity where day >= since_at and recorded_at >= reset_at group by product_id
  ), orders as (
    select item->>'product_id' as product_id, count(distinct o.number) as orders
    from public.cf_orders o cross join lateral jsonb_array_elements(o.items) item
    where o.source='web' and o.created_at >= reset_at and o.created_at >= (since_at::timestamp at time zone 'Asia/Riyadh')
    group by item->>'product_id'
  ), report as (
    select p.id,p.name,c.name as category,coalesce(a.views,0) as views,coalesce(a.carts,0) as carts,coalesce(o.orders,0) as orders
    from public.cf_menu_products p join public.cf_menu_categories c on c.id=p.category_id
    left join activity a on a.product_id=p.id left join orders o on o.product_id=p.id::text
  )
  select coalesce(jsonb_agg(report order by views desc,orders desc,name,id),'[]'::jsonb) into result from report;
  return result;
end; $$;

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
    combined as (select s.code,s.name,coalesce(v.visits,0) as visits,coalesce(o.orders,0) as orders
      from cf_order_private.menu_sources s left join visits v on v.source=s.code left join orders o on o.menu_source=s.code
      union all select null,'مباشر أو دون مصدر',null,coalesce((select orders from orders where menu_source is null),0))
  select jsonb_agg(rows order by code nulls last) into result from combined rows;
  return result;
end; $$;

create or replace function cf_order_private.weekly_menu_report(p_offset integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare from_day date; to_day date; result jsonb;
  reset_at timestamptz := (select statistics_reset_at from public.cf_site_settings where id);
begin
  perform cf_order_private.require_menu_owner();
  if p_offset is null or p_offset not between 0 and 52 then raise exception 'CF_DATE_RANGE'; end if;
  from_day := (now() at time zone 'Asia/Riyadh')::date;
  from_day := from_day-extract(dow from from_day)::integer-(p_offset*7);
  to_day := from_day+7;
  with orders as materialized (select number,items,created_at,created_at >= (from_day::timestamp at time zone 'Asia/Riyadh') as current_week
    from public.cf_orders where source='web' and created_at >= reset_at and created_at >= ((from_day-7)::timestamp at time zone 'Asia/Riyadh')
      and created_at < (to_day::timestamp at time zone 'Asia/Riyadh')),
  lines as materialized (select o.number,o.current_week,(o.created_at at time zone 'Asia/Riyadh')::date as day,
    item->>'product_id' as id, item->>'name' as name, (item->>'quantity')::integer as units,
    coalesce((item->>'offer_units')::integer,0) as offer_units,
    item->>'offer_revision' as revision,(item->>'base_halalas')::integer as offer_price_halalas from orders o cross join lateral jsonb_array_elements(o.items) item),
  top_products as (select id,(array_agg(name order by day desc,number desc))[1] as name,sum(units) as units,count(distinct number) as orders
    from lines where current_week group by id order by units desc,orders desc,id limit 10),
  offers as (select id,revision,offer_price_halalas,(array_agg(name order by day desc,number desc))[1] as name,
      count(distinct number) filter(where current_week) as orders,count(distinct number) filter(where not current_week) as prior_orders,
      coalesce(sum(offer_units) filter(where current_week),0) as units
    from lines where offer_units>0 group by id,revision,offer_price_halalas order by orders desc,prior_orders desc,id,revision),
  days as (select day,count(*) as orders from (select (created_at at time zone 'Asia/Riyadh')::date as day from orders) d group by day),
  daily as (select from_day+i as day,coalesce(d.orders,0) as orders,coalesce(prev.orders,0) as prior_orders
    from generate_series(0,6) g(i) left join days d on d.day=from_day+i left join days prev on prev.day=from_day+i-7)
  select jsonb_build_object('start',from_day,'end',to_day-1,
    'orders',(select count(*) from orders where current_week),'prior_orders',(select count(*) from orders where not current_week),
    'products',coalesce((select jsonb_agg(top_products order by units desc,orders desc,id) from top_products),'[]'::jsonb),
    'offers',coalesce((select jsonb_agg(offers order by orders desc,prior_orders desc,id,revision) from offers),'[]'::jsonb),
    'days',(select jsonb_agg(daily order by day) from daily)) into result;
  return result;
end; $$;

commit;
