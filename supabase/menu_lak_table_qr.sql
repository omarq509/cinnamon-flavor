begin;

create function cf_order_private.add_table_qr(p_count integer)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  last_number integer;
begin
  if auth.uid() is null or not (public.cf_has_permission('menu_sources') or exists (
    select 1 from public.cf_menu_owners where user_id=auth.uid()
  )) then
    raise insufficient_privilege using message = 'CF_FORBIDDEN';
  end if;
  if p_count is null or p_count not between 1 and 100 then
    raise check_violation using message = 'CF_TABLE_QR_COUNT';
  end if;
  -- A lock per cafe keeps numbering sequential even when two operators submit.
  perform pg_advisory_xact_lock(('cf_order_private.menu_sources'::regclass)::oid::bigint);
  select coalesce(max(substring(code from '^seat-([1-9][0-9]{0,2})-[0-9a-f]{16}$')::integer),0)
    into last_number from cf_order_private.menu_sources where kind='table';
  if last_number+p_count>999 then raise check_violation using message='CF_TABLE_QR_LIMIT'; end if;
  insert into cf_order_private.menu_sources(code,name,kind)
    select 'seat-' || n || '-' || left(replace(gen_random_uuid()::text,'-',''),16),'طاولة ' || n,'table'
    from generate_series(last_number+1,last_number+p_count) n;
  return p_count;
end;
$$;

create function public.cf_add_table_qr(p_count integer)
returns integer language sql set search_path = '' as $$
  select cf_order_private.add_table_qr(p_count);
$$;

create function cf_order_private.attribute_table_qr()
returns trigger language plpgsql security definer set search_path = '' as $$
declare number_from_code integer;
begin
  if new.source='web' and new.mode='table' and new.menu_source is not null then
    select substring(code from '^seat-([1-9][0-9]{0,2})-[0-9a-f]{16}$')::integer
      into number_from_code from cf_order_private.menu_sources
      where code=new.menu_source and active and kind='table';
    if number_from_code is not null then new.table_number := number_from_code; end if;
  end if;
  return new;
end;
$$;

revoke all on function cf_order_private.add_table_qr(integer),public.cf_add_table_qr(integer),
  cf_order_private.attribute_table_qr() from public,anon,authenticated;
grant execute on function cf_order_private.add_table_qr(integer),public.cf_add_table_qr(integer) to authenticated;

create trigger cf_order_table_qr before insert on public.cf_orders
for each row when (new.menu_source is not null) execute function cf_order_private.attribute_table_qr();

-- Existing tenants already have their own schema. Future tenants inherit
-- these functions, grants and the trigger from the Cinnamon source schema.
do $tenants$
declare
  tenant record;
  routine text;
begin
  for tenant in select menu_schema::text as front, internal_schema::text as back
    from ml_private.menu_backends
  loop
    foreach routine in array array['cf_order_private.add_table_qr(integer)',
      'cf_order_private.attribute_table_qr()', 'public.cf_add_table_qr(integer)'] loop
      execute replace(replace(pg_get_functiondef(routine::regprocedure),
        'cf_order_private.',format('%I.',tenant.back)), 'public.cf_',format('%I.cf_',tenant.front));
    end loop;
    execute format('revoke all on function %I.add_table_qr(integer), %I.cf_add_table_qr(integer), %I.attribute_table_qr() from public,anon,authenticated',
      tenant.back,tenant.front,tenant.back);
    execute format('grant execute on function %I.add_table_qr(integer), %I.cf_add_table_qr(integer) to authenticated',tenant.back,tenant.front);
    execute format('create trigger cf_order_table_qr before insert on %I.cf_orders for each row when (new.menu_source is not null) execute function %I.attribute_table_qr()',
      tenant.front,tenant.back);
  end loop;
end;
$tenants$;
notify pgrst, 'reload schema';
commit;
