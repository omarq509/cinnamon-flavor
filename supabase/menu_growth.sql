begin;

alter table public.cf_menu_products
  add column offer_limit integer check (offer_limit is null or (offer_price is not null and offer_limit between 1 and 100000)),
  add column offer_revision uuid not null default gen_random_uuid();

create function cf_order_private.revise_offer()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if (old.offer_price,old.offer_start,old.offer_end,old.offer_days,old.offer_from,old.offer_through)
     is distinct from (new.offer_price,new.offer_start,new.offer_end,new.offer_days,new.offer_from,new.offer_through) then
    new.offer_revision := gen_random_uuid();
  end if;
  return new;
end; $$;
create trigger cf_revise_offer before update on public.cf_menu_products
for each row execute function cf_order_private.revise_offer();

create table cf_order_private.offer_units (
  product_id uuid not null references public.cf_menu_products(id) on delete cascade,
  revision uuid not null,
  window_day date not null,
  units integer not null check(units>0),
  primary key(product_id,revision,window_day)
);
alter table cf_order_private.offer_units enable row level security;

create function cf_order_private.offer_window(p public.cf_menu_products,p_at timestamptz)
returns date language sql stable security invoker set search_path='' as $$
  select case
    when p.offer_start is null and p.offer_days is null then coalesce(p.offer_from,date '0001-01-01')
    when p.offer_start > p.offer_end and local.local_hour < p.offer_end then local.local_day-1
    else local.local_day end
  from (select (p_at at time zone 'Asia/Riyadh')::date as local_day,(p_at at time zone 'Asia/Riyadh')::time as local_hour) local;
$$;

create function cf_order_private.offer_remaining()
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(p.id,greatest(p.offer_limit-coalesce(u.units,0),0)),'{}'::jsonb)
  from public.cf_menu_products p join public.cf_menu_categories c on c.id=p.category_id
  left join cf_order_private.offer_units u on u.product_id=p.id and u.revision=p.offer_revision
    and u.window_day=cf_order_private.offer_window(p,now())
  where p.visible and c.visible and p.offer_limit is not null;
$$;
create function public.cf_offer_remaining()
returns jsonb language sql stable security invoker set search_path='' as $$
  select cf_order_private.offer_remaining();
$$;

create table cf_order_private.menu_sources (
  code text primary key check(code ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  name text not null check(char_length(trim(name)) between 1 and 80)
);
create table cf_order_private.menu_source_visits (
  source text not null references cf_order_private.menu_sources(code),
  day date not null,
  visitor uuid not null,
  primary key(source,day,visitor)
);
alter table public.cf_orders add column menu_source text references cf_order_private.menu_sources(code);
alter table cf_order_private.menu_sources enable row level security;
alter table cf_order_private.menu_source_visits enable row level security;
insert into cf_order_private.menu_sources(code,name) values ('tables','الطاولات'),('instagram','إنستغرام'),('counter','الكاونتر');

create function cf_order_private.record_source_visit(p_source text,p_visitor uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_visitor is null or not exists(select 1 from cf_order_private.menu_sources where code=p_source) then return false; end if;
  insert into cf_order_private.menu_source_visits values(p_source,(now() at time zone 'Asia/Riyadh')::date,p_visitor)
    on conflict do nothing;
  return true;
end; $$;

create function cf_order_private.sources_report(p_days integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare since_at date; result jsonb;
begin
  perform cf_order_private.require_menu_owner();
  if p_days is null or p_days not in (7,30,90) then raise exception 'CF_DATE_RANGE'; end if;
  since_at := (now() at time zone 'Asia/Riyadh')::date-(p_days-1);
  with visits as (select source,count(*) as visits from cf_order_private.menu_source_visits where day>=since_at group by source),
    orders as (select menu_source,count(*) as orders from public.cf_orders
      where source='web' and created_at >= (since_at::timestamp at time zone 'Asia/Riyadh') group by menu_source),
    combined as (select s.code,s.name,coalesce(v.visits,0) as visits,coalesce(o.orders,0) as orders
      from cf_order_private.menu_sources s left join visits v on v.source=s.code left join orders o on o.menu_source=s.code
      union all select null,'مباشر أو دون مصدر',null,coalesce((select orders from orders where menu_source is null),0))
  select jsonb_agg(rows order by code nulls last) into result from combined rows;
  return result;
end; $$;

create function cf_order_private.save_menu_source(p_code text,p_name text)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform cf_order_private.require_menu_owner();
  if p_code is null or p_code !~ '^[a-z0-9][a-z0-9-]{0,39}$' or p_name is null or char_length(trim(p_name)) not between 1 and 80 then
    raise exception 'CF_SOURCE_INVALID';
  end if;
  insert into cf_order_private.menu_sources(code,name) values(p_code,trim(p_name)) on conflict(code) do update set name=excluded.name;
end; $$;


create function public.cf_record_menu_source(p_source text,p_visitor uuid)
returns boolean language sql security invoker set search_path='' as $$
  select cf_order_private.record_source_visit(p_source,p_visitor);
$$;

create function public.cf_menu_sources_report(p_days integer)
returns jsonb language sql security invoker set search_path='' as $$
  select cf_order_private.sources_report(p_days);
$$;

create function public.cf_save_menu_source(p_code text,p_name text)
returns void language sql security invoker set search_path='' as $$
  select cf_order_private.save_menu_source(p_code,p_name);
$$;


revoke all on function public.cf_record_menu_source(text,uuid),cf_order_private.record_source_visit(text,uuid) from public,anon,authenticated;
grant execute on function public.cf_record_menu_source(text,uuid),cf_order_private.record_source_visit(text,uuid) to anon,authenticated;
revoke all on function public.cf_menu_sources_report(integer),cf_order_private.sources_report(integer) from public,anon,authenticated;
grant execute on function public.cf_menu_sources_report(integer),cf_order_private.sources_report(integer) to authenticated;
revoke all on function public.cf_save_menu_source(text,text),cf_order_private.save_menu_source(text,text) from public,anon,authenticated;
grant execute on function public.cf_save_menu_source(text,text),cf_order_private.save_menu_source(text,text) to authenticated;
revoke all on function public.cf_offer_remaining(),cf_order_private.offer_remaining() from public,anon,authenticated;
grant execute on function public.cf_offer_remaining(),cf_order_private.offer_remaining() to anon,authenticated;
revoke all on function cf_order_private.offer_window(public.cf_menu_products,timestamptz),cf_order_private.revise_offer() from public,anon,authenticated;
commit;
