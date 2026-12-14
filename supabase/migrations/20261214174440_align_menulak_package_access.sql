begin;

create or replace function ml_private.dashboard_locks(p_store uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select array(
      select distinct tool from unnest(
        case when s.custom_plan then coalesce(manual.locked,'{}'::text[])
             when s.plan='menu' then array['availability-panel','showcase-panel','staff-panel','menu-weekly-panel','menu-performance-panel']
             when s.plan='orders' then array['staff-panel','menu-weekly-panel','menu-performance-panel']
             else '{}'::text[] end
        || case when not coalesce(access.orders,s.plan<>'menu') then array['orders-panel','invoices-panel'] else '{}'::text[] end
        || case when not coalesce(access.tables_enabled,s.plan='complete') or (not s.custom_plan and s.plan<>'complete')
                then array['table-qr-page'] else '{}'::text[] end
        || case when not coalesce(access.loyalty,s.plan='complete') then array['loyalty-panel'] else '{}'::text[] end
      ) as keys(tool) order by tool
    )
    from public.ml_stores s
    left join ml_private.store_access access on access.store_id=s.id
    left join ml_private.dashboard_tool_locks manual on manual.store_id=s.id
    where s.id=coalesce((select i.parent_store_id from ml_private.independent_branches i where i.profile_store_id=p_store),p_store)
  ),'{}'::text[]);
$$;

-- Reuse the current plan writer and its existing branch synchronization.
do $plan$
declare body text := pg_get_functiondef('ml_private.set_store_access(uuid,text,jsonb)'::regprocedure);
  prior constant text := 'when ''orders'' then settings := row(p_store,2,true,true,false,false);';
begin
  if strpos(body,prior)=0 then raise exception 'Unexpected Advanced plan configuration'; end if;
  execute replace(body,prior,'when ''orders'' then settings := row(p_store,1,true,false,false,false);');
end;
$plan$;

-- Keep any existing branch records. A downgrade with excess active branches
-- continues to use the normal branch-archive workflow before changing the limit.
do $existing$
begin
  if exists (
    select 1 from public.ml_stores s
    join ml_private.store_branches b on b.store_id=s.id and b.active
    where s.plan='orders' and not s.custom_plan
      and not exists (select from ml_private.independent_branches i where i.profile_store_id=s.id)
    group by s.id having count(*)>1
  ) then raise exception 'ML_BRANCH_LIMIT_EXISTING'; end if;
end;
$existing$;

update ml_private.store_access a set branch_limit=1, tables_enabled=false
from public.ml_stores s
where a.store_id=s.id and s.plan='orders' and not s.custom_plan
  and not exists (select from ml_private.independent_branches i where i.profile_store_id=s.id)
  and (a.branch_limit<>1 or a.tables_enabled);

-- A legacy table QR may have a code other than seat-*. Identify it from
-- the stored kind. Local orders without a table assignment remain available.
do $orders$
declare body text := pg_get_functiondef('ml_private.assign_order_branch()'::regprocedure);
  original_read constant text := 'into active_source using requested_code;';
  original_check constant text := 'if new.mode=''table'' and (new.table_number is not null or requested_code ~ ''^seat-'') and access.tables_enabled is false then';
begin
  if strpos(body,original_read)=0 or strpos(body,original_check)=0 then raise exception 'Unexpected table order definition'; end if;
  body := replace(body,'  active_source boolean;','  active_source boolean;' || chr(10) || '  table_source boolean;');
  body := replace(body,'''select active from %I.menu_sources where code=$1''','''select active, kind=''''table'''' from %I.menu_sources where code=$1''');
  body := replace(body,original_read,'into active_source,table_source using requested_code;');
  execute replace(body,original_check,
    'if access.tables_enabled is false and (table_source or requested_code ~ ''^seat-'' or (new.mode=''table'' and new.table_number is not null)) then');
end;
$orders$;

-- Keep basic QR reports working while withholding entries for locked table QRs.
-- New storefronts inherit the public template's report definition.
do $reports$
declare item record; body text;
  anchor constant text := 'left join orders o on o.menu_source=s.code';
begin
  for item in
    select p.oid,'public'::text as front from pg_proc p
      where p.oid='cf_order_private.sources_report(integer)'::regprocedure
    union
    select to_regprocedure(format('%I.sources_report(integer)',b.internal_schema)),b.menu_schema::text
      from ml_private.menu_backends b
      where to_regprocedure(format('%I.sources_report(integer)',b.internal_schema)) is not null
  loop
    body := pg_get_functiondef(item.oid);
    if strpos(body,anchor)=0 then raise exception 'Unexpected QR report definition in %',item.front; end if;
    execute replace(body,anchor,anchor || format(
      ' where s.kind is distinct from ''table'' or not (''table-qr-page''=any(ml_private.dashboard_locks_for_schema((
        select n.nspname::text from pg_class c join pg_namespace n on n.oid=c.relnamespace
        where c.oid=to_regclass(%L)
      ))))',format('%I.cf_menu_owners',item.front)));
  end loop;
end;
$reports$;

-- Loyalty data is reachable from the customers panel as well as the loyalty panel.
do $loyalty_permissions$
declare body text := pg_get_functiondef('ml_private.dashboard_permission_allowed(regclass,text)'::regprocedure);
  anchor constant text := 'select not coalesce';
begin
  if strpos(body,anchor)=0 then raise exception 'Unexpected dashboard permission definition'; end if;
  execute replace(body,anchor,
    'select (p_permission not in (''loyalty_view'',''loyalty_adjust'') or not (''loyalty-panel''=any(ml_private.dashboard_locks_for_schema((
      select n.nspname::text from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.oid=p_owners
    ))))) and not coalesce');
end;
$loyalty_permissions$;

commit;
