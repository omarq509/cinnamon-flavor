begin;

create table ml_private.store_access (
  store_id uuid primary key references public.ml_stores(id) on delete cascade,
  branch_limit integer not null check (branch_limit between 1 and 50),
  orders boolean not null,
  tables_enabled boolean not null,
  car boolean not null,
  loyalty boolean not null,
  check (orders or not (tables_enabled or car or loyalty))
);

create table ml_private.store_branches (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.ml_stores(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  is_default boolean not null default false,
  active boolean not null default true,
  source_code text unique,
  unique (store_id, name),
  check (is_default = (source_code is null)),
  check (not is_default or active)
);
create unique index ml_one_default_branch on ml_private.store_branches (store_id) where is_default;

create table ml_private.branch_tables (
  branch_id uuid not null references ml_private.store_branches(id) on delete cascade,
  table_number integer not null check (table_number between 1 and 999),
  source_code text not null unique,
  primary key (branch_id, table_number)
);

alter table ml_private.store_access enable row level security;
alter table ml_private.store_branches enable row level security;
alter table ml_private.branch_tables enable row level security;
revoke all on ml_private.store_access, ml_private.store_branches, ml_private.branch_tables from public, anon, authenticated;

insert into ml_private.store_branches (store_id, name, is_default)
select id, 'الفرع الرئيسي', true from public.ml_stores;

create function ml_private.add_default_branch() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into ml_private.store_branches (store_id, name, is_default)
  values (new.id, 'الفرع الرئيسي', true);
  return new;
end;
$$;
create trigger ml_add_default_branch after insert on public.ml_stores
for each row execute function ml_private.add_default_branch();

create function ml_private.branch_backend(p_store uuid) returns text
language sql stable set search_path = '' as $$
  select case when s.cinnamon_settings_id is true then 'cf_order_private' else b.internal_schema::text end
  from public.ml_stores s left join ml_private.menu_backends b on b.store_id=s.id
  where s.id=p_store;
$$;

create function ml_private.set_store_access(p_store uuid, p_plan text, p_custom jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  settings ml_private.store_access%rowtype;
  front text;
begin
  if auth.uid() is null or not ml_private.is_platform_admin() then
    raise insufficient_privilege using message='ML_FORBIDDEN';
  end if;
  perform 1 from public.ml_stores where id=p_store for update;
  if not found then raise exception 'ML_STORE_NOT_FOUND'; end if;

  settings.store_id := p_store;
  case p_plan
    when 'menu' then settings := row(p_store,1,false,false,false,false);
    when 'orders' then settings := row(p_store,2,true,true,false,false);
    when 'complete' then settings := row(p_store,3,true,true,true,true);
    when 'custom' then
      if jsonb_typeof(p_custom->'branch_limit') is distinct from 'number'
        or coalesce(p_custom->>'branch_limit','') !~ '^[0-9]{1,2}$'
        or exists(select 1 from unnest(array['orders','tables','car','loyalty']) k
          where jsonb_typeof(p_custom->k) is distinct from 'boolean') then
        raise exception 'ML_INVALID_FEATURES';
      end if;
      settings := row(p_store,(p_custom->>'branch_limit')::integer,(p_custom->>'orders')::boolean,
        (p_custom->>'tables')::boolean,(p_custom->>'car')::boolean,(p_custom->>'loyalty')::boolean);
      if settings.branch_limit not between 1 and 50 or
        (not settings.orders and (settings.tables_enabled or settings.car or settings.loyalty)) then
        raise exception 'ML_INVALID_FEATURES';
      end if;
    else raise exception 'ML_INVALID_FEATURES';
  end case;

  if (select count(*) from ml_private.store_branches where store_id=p_store and active) > settings.branch_limit then
    raise exception 'ML_BRANCH_LIMIT_EXISTING';
  end if;

  insert into ml_private.store_access values (settings.*)
  on conflict (store_id) do update set branch_limit=excluded.branch_limit,
    orders=excluded.orders, tables_enabled=excluded.tables_enabled, car=excluded.car, loyalty=excluded.loyalty;

  update public.ml_stores
  set plan=case when p_plan='custom' then plan else p_plan end, custom_plan=(p_plan='custom')
  where id=p_store;

  select case when s.cinnamon_settings_id is true then 'public' else b.menu_schema::text end
    into front from public.ml_stores s left join ml_private.menu_backends b on b.store_id=s.id where s.id=p_store;
  if front is not null and to_regclass(format('%I.cf_site_settings',front)) is not null then
    execute format('update %I.cf_site_settings set ordering_enabled=$1,car_orders_enabled=$2,
      loyalty_enabled=$3 where id', front) using settings.orders,settings.car,settings.loyalty;
  end if;
  insert into public.ml_console_activity(store_id,actor,event)
    values(p_store,auth.uid(),'plan');
end;
$$;

create function ml_private.read_store_access(p_store uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
begin
  if auth.uid() is null or not ml_private.is_platform_admin() then
    raise insufficient_privilege using message='ML_FORBIDDEN';
  end if;
  select jsonb_build_object(
    'plan', case when s.custom_plan then 'custom' else s.plan end,
    'access', (select to_jsonb(a)-'store_id' from ml_private.store_access a where a.store_id=s.id),
    'branches', coalesce((select jsonb_agg(
      jsonb_build_object('id',b.id,'name',b.name,'is_default',b.is_default,'active',b.active,'source_code',b.source_code,
        'tables',coalesce((select jsonb_agg(to_jsonb(t)-'branch_id' order by t.table_number)
          from ml_private.branch_tables t where t.branch_id=b.id),'[]'::jsonb))
      order by b.is_default desc,b.name) from ml_private.store_branches b where b.store_id=s.id),'[]'::jsonb))
    into result from public.ml_stores s where s.id=p_store;
  return result;
end;
$$;

create function ml_private.add_store_branch(p_store uuid,p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  access_limit integer;
  backend text;
  branch uuid := gen_random_uuid();
  code text := 'branch-' || replace(branch::text,'-','');
  clean_name text := btrim(p_name);
begin
  if auth.uid() is null or not ml_private.is_platform_admin() then
    raise insufficient_privilege using message='ML_FORBIDDEN';
  end if;
  perform 1 from public.ml_stores where id=p_store for update;
  if not found then raise exception 'ML_STORE_NOT_FOUND'; end if;
  if coalesce(char_length(clean_name),0) not between 1 and 80 then raise exception 'ML_BRANCH_NAME'; end if;
  select branch_limit into access_limit from ml_private.store_access where store_id=p_store;
  if (select count(*) from ml_private.store_branches where store_id=p_store and active) >= coalesce(access_limit,1) then
    raise exception 'ML_BRANCH_LIMIT';
  end if;
  backend := ml_private.branch_backend(p_store);
  if backend is null or to_regclass(format('%I.menu_sources',backend)) is null then raise exception 'ML_BRANCH_BACKEND'; end if;
  insert into ml_private.store_branches(id,store_id,name,source_code) values(branch,p_store,clean_name,code);
  execute format('insert into %I.menu_sources(code,name,kind) values($1,$2,''other'')',backend) using code,clean_name;
  return branch;
end;
$$;

create function ml_private.add_store_table(p_store uuid,p_branch uuid,p_number integer) returns text
language plpgsql security definer set search_path = '' as $$
declare
  backend text;
  branch_name text;
  existing text;
  code text := 'seat-' || p_number::text || '-' || substr(replace(gen_random_uuid()::text,'-',''),1,16);
begin
  if auth.uid() is null or not ml_private.is_platform_admin() then
    raise insufficient_privilege using message='ML_FORBIDDEN';
  end if;
  perform 1 from public.ml_stores where id=p_store for update;
  select name into branch_name from ml_private.store_branches where id=p_branch and store_id=p_store and active;
  if not found or p_number is null or p_number not between 1 and 999 then raise exception 'ML_INVALID_TABLE'; end if;
  if not exists(select 1 from ml_private.store_access where store_id=p_store and tables_enabled) then
    raise exception 'ML_TABLES_DISABLED';
  end if;
  backend := ml_private.branch_backend(p_store);
  if backend is null or to_regclass(format('%I.menu_sources',backend)) is null then raise exception 'ML_BRANCH_BACKEND'; end if;
  select source_code into existing from ml_private.branch_tables where branch_id=p_branch and table_number=p_number;
  if existing is not null then return existing; end if;
  if exists(select 1 from ml_private.store_branches where id=p_branch and is_default) then
    execute format('select s.code from %I.menu_sources s
      where s.kind=''table'' and s.active and s.code like $1
        and not exists(select 1 from ml_private.branch_tables t where t.source_code=s.code)
      order by s.code limit 1',backend)
      into existing using 'seat-' || p_number || '-%';
  end if;
  if existing is null then
    execute format('insert into %I.menu_sources(code,name,kind) values($1,$2,''table'')',backend)
      using code,left('طاولة ' || p_number || ' · ' || branch_name,80);
  else
    code := existing;
  end if;
  insert into ml_private.branch_tables(branch_id,table_number,source_code) values(p_branch,p_number,code);
  return code;
end;
$$;

create function ml_private.change_store_branch(p_store uuid,p_branch uuid,p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  branch ml_private.store_branches%rowtype;
  backend text;
  access_limit integer;
begin
  if auth.uid() is null or not ml_private.is_platform_admin() then
    raise insufficient_privilege using message='ML_FORBIDDEN';
  end if;
  perform 1 from public.ml_stores where id=p_store for update;
  select * into branch from ml_private.store_branches where id=p_branch and store_id=p_store;
  if not found or branch.is_default or p_active is null then raise exception 'ML_INVALID_BRANCH'; end if;
  if branch.active=p_active then return; end if;
  if p_active then
    select branch_limit into access_limit from ml_private.store_access where store_id=p_store;
    if (select count(*) from ml_private.store_branches where store_id=p_store and active) >= coalesce(access_limit,1) then
      raise exception 'ML_BRANCH_LIMIT';
    end if;
  end if;
  backend := ml_private.branch_backend(p_store);
  if backend is null then raise exception 'ML_BRANCH_BACKEND'; end if;
  update ml_private.store_branches set active=p_active where id=p_branch;
  execute format('update %I.menu_sources set active=$1 where code=$2 or code in
    (select source_code from ml_private.branch_tables where branch_id=$3)',backend)
    using p_active,branch.source_code,p_branch;
end;
$$;

create function ml_private.enforce_table_package() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind='table' and new.active and exists(
    select 1 from ml_private.store_access where store_id=tg_argv[0]::uuid and not tables_enabled
  ) then raise exception 'ML_TABLES_DISABLED'; end if;
  return new;
end;
$$;

create function ml_private.enforce_site_package() returns trigger
language plpgsql security definer set search_path = '' as $$
declare access ml_private.store_access%rowtype;
begin
  select * into access from ml_private.store_access where store_id=tg_argv[0]::uuid;
  if not found then return new; end if;
  if (new.ordering_enabled and not access.orders) or (new.car_orders_enabled and not access.car)
    or (new.loyalty_enabled and not access.loyalty) then raise exception 'ML_FEATURE_NOT_INCLUDED'; end if;
  return new;
end;
$$;

create function ml_private.assign_order_branch() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  store uuid := tg_argv[0]::uuid;
  backend text := tg_argv[1];
  access ml_private.store_access%rowtype;
  branch ml_private.store_branches%rowtype;
  requested_code text := nullif(current_setting('cf.menu_source',true),'');
  active_source boolean;
  seat integer;
begin
  select * into access from ml_private.store_access where store_id=store;
  if new.source='web' then
    if access.orders is false or (new.mode='car' and access.car is false) then raise exception 'CF_ORDER_DISABLED'; end if;
    if requested_code is not null then
      execute format('select active from %I.menu_sources where code=$1',backend)
        into active_source using requested_code;
      if requested_code ~ '^(branch-|seat-)' and (active_source is distinct from true or exists (
        select 1 from ml_private.branch_tables t join ml_private.store_branches b on b.id=t.branch_id
        where b.store_id=store and t.source_code=requested_code and not b.active
      )) then
        raise exception 'CF_ORDER_SOURCE_INVALID';
      end if;
    end if;
    if new.mode='table' and (new.table_number is not null or requested_code ~ '^seat-') and access.tables_enabled is false then
      raise exception 'CF_ORDER_TABLES_DISABLED';
    end if;
    if new.mode='table' and active_source then
      select t.table_number, b.id into seat, branch.id from ml_private.branch_tables t
      join ml_private.store_branches b on b.id=t.branch_id
      where t.source_code=requested_code and b.store_id=store and b.active;
      if found then new.table_number := seat; end if;
    end if;
    if branch.id is null and active_source then
      select b.id into branch.id from ml_private.store_branches b
      where b.store_id=store and b.source_code=requested_code and b.active;
      if branch.id is null and new.mode='car' then
        select b.id into branch.id from ml_private.branch_tables t
        join ml_private.store_branches b on b.id=t.branch_id
        where t.source_code=requested_code and b.store_id=store and b.active;
      end if;
    end if;
  end if;
  if branch.id is null then
    select b.id into strict branch.id from ml_private.store_branches b where b.store_id=store and b.is_default;
  end if;
  if requested_code ~ '^branch-' and not exists (
    select 1 from ml_private.store_branches b where b.id=branch.id and b.source_code=requested_code) then
    raise exception 'CF_ORDER_SOURCE_INVALID';
  end if;
  new.branch_id := branch.id;
  select b.name into strict new.branch_name from ml_private.store_branches b where b.id=branch.id;
  return new;
end;
$$;

create function ml_private.install_store_branch_support(p_store uuid,p_front text,p_back text) returns void
language plpgsql set search_path = '' as $$
declare
  branch uuid;
  qualified_orders text := format('%I.cf_orders',p_front);
  guard_oid regprocedure := to_regprocedure(format('%I.limit_staff_writes()',p_back));
  guard_def text;
  settings_branch constant text := 'if tg_table_name=''cf_site_settings'' then';
  platform_package_guard constant text := $guard$
    if current_user = 'postgres' and ml_private.is_platform_admin()
      and (to_jsonb(new) - array['ordering_enabled','car_orders_enabled','loyalty_enabled']::text[])
        = (to_jsonb(old) - array['ordering_enabled','car_orders_enabled','loyalty_enabled']::text[]) then
      return new;
    end if;
  $guard$;
begin
  select id into strict branch from ml_private.store_branches where store_id=p_store and is_default;
  if to_regclass(qualified_orders) is null or guard_oid is null then raise exception 'ML_BRANCH_BACKEND'; end if;
  guard_def := pg_get_functiondef(guard_oid);
  if position(platform_package_guard in guard_def)=0 then
    if position(settings_branch in guard_def)=0 then raise exception 'ML_BRANCH_BACKEND'; end if;
    execute replace(guard_def,settings_branch,settings_branch || platform_package_guard);
  end if;
  execute format('alter table %s add column if not exists branch_id uuid',qualified_orders);
  execute format('alter table %s add column if not exists branch_name text',qualified_orders);
  execute format('update %s set branch_id=$1,branch_name=$2 where branch_id is null',qualified_orders)
    using branch,(select name from ml_private.store_branches where id=branch);
  execute format('alter table %s alter column branch_name set not null',qualified_orders);
  execute format('alter table %s alter column branch_id set not null',qualified_orders);
  execute format('create index if not exists ml_orders_branch_number on %s(branch_id,number desc)',qualified_orders);
  execute format('alter table %I.cf_site_settings add column if not exists coupon_input_enabled boolean not null default true',p_front);
  execute format('grant select (coupon_input_enabled) on %I.cf_site_settings to anon,authenticated',p_front);
  execute format('drop trigger if exists ml_z_assign_order_branch on %s',qualified_orders);
  execute format('create trigger ml_z_assign_order_branch before insert on %s for each row execute function ml_private.assign_order_branch(%L,%L)',
    qualified_orders,p_store,p_back);
  execute format('drop trigger if exists ml_enforce_site_package on %I.cf_site_settings',p_front);
  execute format('create trigger ml_enforce_site_package before update of ordering_enabled,car_orders_enabled,loyalty_enabled on %I.cf_site_settings
    for each row execute function ml_private.enforce_site_package(%L)',p_front,p_store);
  execute format('drop trigger if exists ml_enforce_table_package on %I.menu_sources',p_back);
  execute format('create trigger ml_enforce_table_package before insert on %I.menu_sources
    for each row execute function ml_private.enforce_table_package(%L)',p_back,p_store);
end;
$$;

do $$
declare backend record;
begin
  for backend in
    select s.id,'public'::text as front,'cf_order_private'::text as back from public.ml_stores s where s.cinnamon_settings_id is true
    union all
    select b.store_id,b.menu_schema::text,b.internal_schema::text from ml_private.menu_backends b
  loop
    perform ml_private.install_store_branch_support(backend.id,backend.front,backend.back);
  end loop;
end;
$$;

create function ml_private.install_new_store_branch_support() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform ml_private.install_store_branch_support(new.store_id,new.menu_schema::text,new.internal_schema::text);
  return new;
end;
$$;
create trigger ml_install_branch_support after insert on ml_private.menu_backends
for each row execute function ml_private.install_new_store_branch_support();

create function public.ml_create_store_with_access(p_data jsonb,p_custom jsonb) returns uuid
language plpgsql set search_path = '' as $$
declare store uuid;
begin
  store := public.ml_console_write(null,'identity',p_data);
  perform ml_private.set_store_access(store,p_data->>'plan',p_custom);
  return store;
end;
$$;

create function public.ml_store_access(p_store uuid) returns jsonb
language sql stable set search_path = '' as $$ select ml_private.read_store_access(p_store); $$;
create function public.ml_set_store_access(p_store uuid,p_plan text,p_custom jsonb) returns void
language sql set search_path = '' as $$ select ml_private.set_store_access(p_store,p_plan,p_custom); $$;
create function public.ml_add_store_branch(p_store uuid,p_name text) returns uuid
language sql set search_path = '' as $$ select ml_private.add_store_branch(p_store,p_name); $$;
create function public.ml_change_store_branch(p_store uuid,p_branch uuid,p_active boolean) returns void
language sql set search_path = '' as $$ select ml_private.change_store_branch(p_store,p_branch,p_active); $$;
create function public.ml_add_store_table(p_store uuid,p_branch uuid,p_number integer) returns text
language sql set search_path = '' as $$ select ml_private.add_store_table(p_store,p_branch,p_number); $$;

revoke all on function ml_private.add_default_branch(),ml_private.branch_backend(uuid),
  ml_private.enforce_site_package(),ml_private.enforce_table_package(),ml_private.assign_order_branch(),ml_private.install_new_store_branch_support(),
  ml_private.install_store_branch_support(uuid,text,text) from public,anon,authenticated;
revoke all on function ml_private.read_store_access(uuid),ml_private.set_store_access(uuid,text,jsonb),
  ml_private.add_store_branch(uuid,text),ml_private.add_store_table(uuid,uuid,integer),ml_private.change_store_branch(uuid,uuid,boolean),
  public.ml_create_store_with_access(jsonb,jsonb),public.ml_store_access(uuid),public.ml_set_store_access(uuid,text,jsonb),
  public.ml_add_store_branch(uuid,text),public.ml_add_store_table(uuid,uuid,integer),public.ml_change_store_branch(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function ml_private.read_store_access(uuid),ml_private.set_store_access(uuid,text,jsonb),
  ml_private.add_store_branch(uuid,text),ml_private.add_store_table(uuid,uuid,integer),ml_private.change_store_branch(uuid,uuid,boolean),
  public.ml_create_store_with_access(jsonb,jsonb),public.ml_store_access(uuid),public.ml_set_store_access(uuid,text,jsonb),
  public.ml_add_store_branch(uuid,text),public.ml_add_store_table(uuid,uuid,integer),public.ml_change_store_branch(uuid,uuid,boolean) to authenticated;

select pg_notify('pgrst','reload schema');
commit;
