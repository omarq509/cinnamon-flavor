begin;

alter table public.ml_stores add column display_features jsonb not null default
  '{"prices":true,"options":true,"notes":true,"contact":true,"logo":true}';
alter table public.ml_stores add column custom_plan boolean not null default false;
alter table public.ml_store_members add column permissions text[]
  check (permissions <@ array['catalog','branding','reports','activity']::text[] and array_position(permissions,null) is null);

create table public.ml_console_activity (
  id bigint generated always as identity primary key,
  store_id uuid not null references public.ml_stores(id) on delete cascade,
  actor uuid references auth.users(id) on delete set null,
  event text not null,
  created_at timestamptz not null default now()
);
create index ml_console_activity_store_date on public.ml_console_activity(store_id,created_at desc,id desc);
alter table public.ml_console_activity enable row level security;
revoke all on public.ml_console_activity from public,anon,authenticated;

create function ml_private.console_permissions(p_store uuid)
returns text[] language sql stable security definer set search_path='' as $$
  select case when ml_private.is_platform_admin()
    then array['catalog','branding','reports','activity']::text[]
    when exists(select 1 from public.ml_stores s join public.cf_menu_owners o on o.user_id=auth.uid()
      where s.id=p_store and s.cinnamon_settings_id is true)
    then array['reports','activity']::text[]
    else coalesce((select coalesce(m.permissions,case when m.role='owner'
      then array['catalog','branding','reports','activity']::text[] else array[]::text[] end)
      from public.ml_store_members m where m.store_id=p_store and m.user_id=auth.uid()),array[]::text[])
  end;
$$;

-- Legacy endpoints require the capabilities of their combined screen.
create or replace function ml_private.can_manage(p_store uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select ml_private.is_platform_admin() or
    array['catalog','branding','reports']::text[] <@ ml_private.console_permissions(p_store)
    or exists(select 1 from public.ml_stores s join public.cf_menu_owners o on o.user_id=auth.uid()
      where s.id=p_store and s.cinnamon_settings_id is true);
$$;

create function ml_private.console_audit(p_store uuid,p_event text)
returns void language sql security definer set search_path='' as $$
  insert into public.ml_console_activity(store_id,actor,event) values(p_store,auth.uid(),p_event);
$$;

create function ml_private.console_sms_audit()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' then
    perform ml_private.console_audit(new.store_id,'sms');
  elsif new.used is distinct from old.used then
    perform ml_private.console_audit(new.store_id,'sms');
  end if;
  return new;
end;
$$;
create trigger ml_console_sms_recorded after insert or update of used on public.ml_sms_daily
for each row execute function ml_private.console_sms_audit();

-- Keep the menu response compatible with both published clients.
create or replace function ml_private.public_menu(p_slug text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('name',s.name,'kind',s.kind,'appearance',
    case when (s.display_features->>'logo')::boolean then s.appearance else s.appearance-'logo' end,
    'contact',case when (s.display_features->>'contact')::boolean then s.contact else '' end,
    'catalog',case when s.display_features @> '{"prices":true,"notes":true,"options":true}' then s.catalog
      else coalesce((select jsonb_agg(
        item - array_remove(array[
          case when not (s.display_features->>'prices')::boolean then 'price' end,
          case when not (s.display_features->>'notes')::boolean then 'note' end,
          case when not (s.display_features->>'options')::boolean then 'options' end],null)
        order by pos) from jsonb_array_elements(s.catalog) with ordinality x(item,pos)),'[]'::jsonb) end,
    'public_url',case when s.cinnamon_settings_id is true then s.public_url end)
  from public.ml_stores s
  where s.slug=p_slug and (s.status='live' or ml_private.is_platform_admin() or ml_private.console_permissions(s.id) && array['catalog','branding']::text[]);
$$;

create function ml_private.console_snapshot(p_from date,p_to date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if auth.uid() is null then raise exception 'ML_FORBIDDEN'; end if;
  if p_from is null or p_to is null or p_to<p_from or p_to-p_from>365 then raise exception 'ML_INVALID_PERIOD'; end if;
  with available as materialized (
    select s.*, ml_private.console_permissions(s.id) as permissions
    from public.ml_stores s
  ), stores as materialized (
    select * from available where cardinality(permissions)>0
  ), daily_orders as materialized (
    select (o.created_at at time zone 'Asia/Riyadh')::date as day,
      count(*) filter(where o.source='web') as web,
      count(*) filter(where o.source='cashier') as cashier,
      count(*) filter(where o.status='delivered') as delivered,
      coalesce(sum(o.total_halalas) filter(where o.status='delivered'),0) as halalas
    from public.cf_orders o
    where exists(select 1 from stores where cinnamon_settings_id is true and 'reports'=any(permissions))
      and o.created_at >= (p_from::timestamp at time zone 'Asia/Riyadh')
      and o.created_at < ((p_to+1)::timestamp at time zone 'Asia/Riyadh')
    group by 1
  )
  select jsonb_build_object(
    'admin',ml_private.is_platform_admin(),
    'stores',coalesce((select jsonb_agg(
      jsonb_build_object('id',s.id,'name',s.name,'slug',s.slug,'kind',s.kind,'status',s.status,'plan',case when s.custom_plan then 'custom' else s.plan end,
        'permissions',s.permissions,'legacy',s.cinnamon_settings_id is true,'created_at',s.created_at,
        'public_url',s.public_url,'admin_url',s.admin_url,'features',s.display_features,
        'appearance',case when 'branding'=any(s.permissions) then s.appearance end,
        'contact',case when 'branding'=any(s.permissions) then s.contact end,
        'catalog',case when 'catalog'=any(s.permissions) then s.catalog end,
        'operations',case when s.cinnamon_settings_id is true then jsonb_build_object(
          'orders',cfg.ordering_enabled,'car',cfg.car_orders_enabled,'loyalty',cfg.loyalty_enabled,
          'verification',cfg.checkout_phone_verification_enabled
        ) end,
        'customers',case when s.cinnamon_settings_id is true and 'reports'=any(s.permissions) then (
          select count(distinct o.phone) from public.cf_orders o where o.created_at >= (p_from::timestamp at time zone 'Asia/Riyadh')
            and o.created_at < ((p_to+1)::timestamp at time zone 'Asia/Riyadh')
        ) end,
        'members',case when ml_private.is_platform_admin() then coalesce((
          select jsonb_agg(jsonb_build_object('id',m.user_id,'email',u.email,'role',m.role,
            'permissions',coalesce(m.permissions,case when m.role='owner'
              then array['catalog','branding','reports','activity']::text[] else array[]::text[] end))
            order by u.email)
          from public.ml_store_members m join auth.users u on u.id=m.user_id where m.store_id=s.id
        ),'[]'::jsonb) end,
        'series',case when 'reports'=any(s.permissions) then coalesce((
          select jsonb_agg(jsonb_build_object('day',d.day,'web',o.web,'cashier',o.cashier,
            'delivered',o.delivered,'halalas',o.halalas,'sms',v.used) order by d.day)
          from (select p_from+i as day from generate_series(0,p_to-p_from) i) d
          left join daily_orders o on s.cinnamon_settings_id is true and o.day=d.day
          left join public.ml_sms_daily v on v.store_id=s.id and v.usage_date=d.day
        ),'[]'::jsonb) end
      ) order by s.created_at,s.id)
      from stores s left join public.cf_site_settings cfg on cfg.id=s.cinnamon_settings_id),'[]'::jsonb),
    'activity',coalesce((
      select jsonb_agg(to_jsonb(a) order by a.created_at desc,a.id desc) from (
        select e.id,e.event,e.created_at,s.id as store_id,s.name,
          case when ml_private.is_platform_admin() then u.email end as actor
        from public.ml_console_activity e join stores s on s.id=e.store_id and 'activity'=any(s.permissions)
        left join auth.users u on u.id=e.actor
        where e.created_at >= (p_from::timestamp at time zone 'Asia/Riyadh')
          and e.created_at < ((p_to+1)::timestamp at time zone 'Asia/Riyadh')
        order by e.created_at desc,e.id desc limit 150
      ) a
    ),'[]'::jsonb)
  ) into result;
  return result;
end;
$$;

create function public.ml_console_snapshot(p_from date,p_to date)
returns jsonb language sql stable set search_path='' as $$
  select ml_private.console_snapshot(p_from,p_to);
$$;

create function ml_private.console_write(p_store uuid,p_action text,p_data jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare saved public.ml_stores%rowtype; item jsonb; value jsonb;
  admin boolean := ml_private.is_platform_admin();
  capabilities text[] := ml_private.console_permissions(p_store);
  target uuid; permissions text[]; result uuid := p_store;
begin
  if auth.uid() is null or jsonb_typeof(p_data) is distinct from 'object' then raise exception 'ML_FORBIDDEN'; end if;
  if p_store is not null then
    select * into saved from public.ml_stores where id=p_store for update;
    if not found then raise exception 'ML_FORBIDDEN'; end if;
    capabilities := ml_private.console_permissions(p_store);
    if not admin and cardinality(capabilities)=0 then raise exception 'ML_FORBIDDEN'; end if;
  elsif p_action is distinct from 'identity' or not admin then raise exception 'ML_FORBIDDEN';
  end if;

  case p_action
    when 'identity' then
      if not admin then raise exception 'ML_FORBIDDEN'; end if;
      result := ml_private.save_store(p_store,p_data->>'name',p_data->>'slug',p_data->>'kind',
        case when p_data->>'plan'='custom' then coalesce(saved.plan,'menu') else p_data->>'plan' end,
        p_data->>'status',coalesce(saved.appearance,'{"color":"#254234"}'::jsonb),
        coalesce(saved.contact,''),coalesce(saved.catalog,'[]'::jsonb),'');
      update public.ml_stores set custom_plan=p_data->>'plan'='custom' where id=result;
    when 'branding' then
      if saved.cinnamon_settings_id is true or not ('branding'=any(capabilities)) then raise exception 'ML_FORBIDDEN'; end if;
      if coalesce(p_data->>'color','') !~ '^#[0-9a-fA-F]{6}$'
        or char_length(coalesce(p_data->>'contact',''))>500
        or (coalesce(p_data->>'logo','')<>'' and (char_length(p_data->>'logo')>1500
          or p_data->>'logo' !~ '^https://[^[:space:]]+$')) then raise exception 'ML_INVALID_STORE'; end if;
      update public.ml_stores set appearance=jsonb_build_object('color',p_data->>'color','logo',p_data->>'logo'),
        contact=coalesce(p_data->>'contact','') where id=p_store;
    when 'catalog' then
      if saved.cinnamon_settings_id is true or not ('catalog'=any(capabilities)) then raise exception 'ML_FORBIDDEN'; end if;
      value := p_data->'items';
      if jsonb_typeof(value) is distinct from 'array' then raise exception 'ML_INVALID_CATALOG'; end if;
      if jsonb_array_length(value)>300 or octet_length(value::text)>150000 then raise exception 'ML_INVALID_CATALOG'; end if;
      for item in select v from jsonb_array_elements(value) as x(v) loop
        if jsonb_typeof(item) is distinct from 'object'
          or char_length(btrim(coalesce(item->>'name',''))) not between 1 and 100
          or char_length(btrim(coalesce(item->>'category',''))) not between 1 and 70
          or coalesce(item->>'price','') !~ '^[0-9]{1,5}(\.[0-9]{1,2})?$'
          or char_length(coalesce(item->>'note',''))>250
          or char_length(coalesce(item->>'options',''))>300 then raise exception 'ML_INVALID_CATALOG'; end if;
      end loop;
      update public.ml_stores set catalog=value where id=p_store;
    when 'features' then
      if not admin then raise exception 'ML_FORBIDDEN'; end if;
      if saved.cinnamon_settings_id is true then
        if exists(select 1 from unnest(array['orders','car','loyalty']) k where jsonb_typeof(p_data->k) is distinct from 'boolean')
          then raise exception 'ML_INVALID_FEATURES'; end if;
        update public.cf_site_settings set ordering_enabled=(p_data->>'orders')::boolean,
          car_orders_enabled=(p_data->>'car')::boolean,loyalty_enabled=(p_data->>'loyalty')::boolean where id=true;
      else
        if exists(select 1 from unnest(array['prices','options','notes','contact','logo']) k
          where jsonb_typeof(p_data->k) is distinct from 'boolean') then raise exception 'ML_INVALID_FEATURES'; end if;
        update public.ml_stores set display_features=jsonb_build_object(
          'prices',p_data->'prices','options',p_data->'options','notes',p_data->'notes',
          'contact',p_data->'contact','logo',p_data->'logo') where id=p_store;
      end if;
    when 'grant_member' then
      if not admin or saved.cinnamon_settings_id is true then raise exception 'ML_FORBIDDEN'; end if;
      select u.id into target from auth.users u where lower(u.email)=lower(btrim(p_data->>'email'))
        and u.email_confirmed_at is not null;
      if not found then raise exception 'ML_OWNER_NOT_FOUND'; end if;
      if nullif(p_data->>'role','') is null or p_data->>'role' not in ('owner','staff')
        or jsonb_typeof(p_data->'permissions') is distinct from 'array' then raise exception 'ML_INVALID_PERMISSIONS'; end if;
      select coalesce(array_agg(distinct p),array[]::text[]) into permissions
      from jsonb_array_elements_text(p_data->'permissions') as names(p);
      if not (permissions <@ array['catalog','branding','reports','activity']::text[])
        or array_position(permissions,null) is not null then raise exception 'ML_INVALID_PERMISSIONS'; end if;
      insert into public.ml_store_members(store_id,user_id,role,permissions) values(p_store,target,p_data->>'role',permissions)
        on conflict(store_id,user_id) do update set role=excluded.role,permissions=excluded.permissions;
    when 'revoke_member' then
      if not admin or saved.cinnamon_settings_id is true then raise exception 'ML_FORBIDDEN'; end if;
      delete from public.ml_store_members where store_id=p_store and user_id=(p_data->>'id')::uuid;
      if not found then raise exception 'ML_MEMBER_NOT_FOUND'; end if;
    else raise exception 'ML_FORBIDDEN';
  end case;
  perform ml_private.console_audit(result,case when p_action='identity' and p_store is null then 'created' else p_action end);
  return result;
end;
$$;

create function public.ml_console_write(p_store uuid,p_action text,p_data jsonb)
returns uuid language sql set search_path='' as $$
  select ml_private.console_write(p_store,p_action,p_data);
$$;

revoke all on function ml_private.console_permissions(uuid),ml_private.console_audit(uuid,text),
  ml_private.console_sms_audit(),ml_private.console_snapshot(date,date),ml_private.console_write(uuid,text,jsonb),
  public.ml_console_snapshot(date,date),public.ml_console_write(uuid,text,jsonb)
  from public,anon,authenticated;
grant execute on function ml_private.console_snapshot(date,date),ml_private.console_write(uuid,text,jsonb),
  public.ml_console_snapshot(date,date),public.ml_console_write(uuid,text,jsonb) to authenticated;

commit;
