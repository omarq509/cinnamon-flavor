begin;

alter table cf_order_private.menu_sources add column active boolean not null default true;
create index if not exists cf_orders_menu_source_idx on public.cf_orders(menu_source) where menu_source is not null;

create function cf_order_private.change_menu_source(p_code text,p_restore boolean)
returns text language plpgsql security definer set search_path='' as $$
begin
  perform cf_order_private.require_menu_owner();
  if p_restore is null then raise exception 'CF_MENU_SOURCE'; end if;
  perform 1 from cf_order_private.menu_sources where code=p_code for update;
  if not found then raise exception 'CF_MENU_SOURCE'; end if;

  if p_restore then
    update cf_order_private.menu_sources set active=true where code=p_code;
    return 'restored';
  end if;
  if exists(select 1 from cf_order_private.menu_source_visits where source=p_code)
    or exists(select 1 from public.cf_orders where menu_source=p_code) then
    update cf_order_private.menu_sources set active=false where code=p_code;
    return 'archived';
  end if;
  delete from cf_order_private.menu_sources where code=p_code;
  return 'deleted';
end; $$;

create function public.cf_change_menu_source(p_code text,p_restore boolean)
returns text language sql security invoker set search_path='' as $$
  select cf_order_private.change_menu_source(p_code,p_restore);
$$;
revoke all on function cf_order_private.change_menu_source(text,boolean),public.cf_change_menu_source(text,boolean) from public,anon,authenticated;
grant execute on function cf_order_private.change_menu_source(text,boolean),public.cf_change_menu_source(text,boolean) to authenticated;

create or replace function cf_order_private.record_source_visit(p_source text,p_visitor uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_visitor is null then return false; end if;
  perform 1 from cf_order_private.menu_sources where code=p_source and active for share;
  if not found then return false; end if;
  insert into cf_order_private.menu_source_visits(source,day,visitor,recorded_at)
    values(p_source,(now() at time zone 'Asia/Riyadh')::date,p_visitor,statement_timestamp())
    on conflict (source,day,visitor) do update set recorded_at=excluded.recorded_at
    where cf_order_private.menu_source_visits.recorded_at <
      (select statistics_reset_at from public.cf_site_settings where id);
  return true;
end; $$;

-- Lock the source while attributing a new order so removal cannot race with attribution.
create function cf_order_private.check_active_menu_source()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.menu_source is not null then
    perform 1 from cf_order_private.menu_sources where code=new.menu_source and active for share;
    if not found then new.menu_source := null; end if;
  end if;
  return new;
end; $$;
revoke all on function cf_order_private.check_active_menu_source() from public,anon,authenticated;
create trigger cf_order_active_menu_source before insert on public.cf_orders
for each row when (new.menu_source is not null) execute function cf_order_private.check_active_menu_source();

create or replace function cf_order_private.sources_report(p_days integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare since_at date; result jsonb;
  reset_at timestamptz := (select statistics_reset_at from public.cf_site_settings where id);
begin
  perform cf_order_private.require_menu_owner();
  if p_days is null or p_days not in (7,30,90) then raise exception 'CF_DATE_RANGE'; end if;
  since_at := (now() at time zone 'Asia/Riyadh')::date-(p_days-1);
  with visits as (
    select source,count(*) as visits from cf_order_private.menu_source_visits
    where day>=since_at and recorded_at>=reset_at group by source
  ), orders as (
    select menu_source,count(*) as orders from public.cf_orders
    where source='web' and created_at>=reset_at and created_at>=(since_at::timestamp at time zone 'Asia/Riyadh')
    group by menu_source
  ), combined as (
    select s.code,s.name,s.kind,s.active,
      exists(select 1 from cf_order_private.menu_source_visits where source=s.code)
        or exists(select 1 from public.cf_orders where menu_source=s.code) as has_history,
      coalesce(v.visits,0) as visits,coalesce(o.orders,0) as orders
    from cf_order_private.menu_sources s left join visits v on v.source=s.code left join orders o on o.menu_source=s.code
    union all select null,'مباشر أو دون مصدر',null,true,false,null,
      coalesce((select orders from orders where menu_source is null),0)
  )
  select jsonb_agg(rows order by code nulls last) into result from combined rows;
  return result;
end; $$;

commit;
