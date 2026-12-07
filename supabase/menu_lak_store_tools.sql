begin;

create function ml_private.valid_logo(p_logo text)
returns boolean language plpgsql immutable set search_path='' as $$
declare image_bytes bytea;
begin
  if coalesce(p_logo,'')='' then return true; end if;
  if char_length(p_logo)<=1500 and p_logo ~ '^https://[^[:space:]]+$' then return true; end if;
  if char_length(p_logo)>72000 or p_logo !~ '^data:image/webp;base64,[A-Za-z0-9+/]+={0,2}$' then return false; end if;
  begin
    image_bytes := decode(split_part(p_logo,',',2),'base64');
  exception when invalid_parameter_value or invalid_text_representation then
    return false;
  end;
  return octet_length(image_bytes) >= 16
    and substring(image_bytes from 1 for 4)=convert_to('RIFF','UTF8')
    and substring(image_bytes from 9 for 4)=convert_to('WEBP','UTF8');
end;
$$;
revoke all on function ml_private.valid_logo(text) from public,anon,authenticated;

create table public.ml_deleted_store_activity (
  id bigint primary key default nextval('public.ml_console_activity_id_seq'::regclass),
  store_id uuid not null unique,
  store_name text not null,
  actor uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.ml_deleted_store_activity enable row level security;
revoke all on public.ml_deleted_store_activity from public,anon,authenticated;

create or replace function ml_private.console_snapshot(p_from date,p_to date)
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
        select * from (
          select e.id,e.event,e.created_at,s.id as store_id,s.name,
            case when ml_private.is_platform_admin() then u.email end as actor
          from public.ml_console_activity e join stores s on s.id=e.store_id and 'activity'=any(s.permissions)
          left join auth.users u on u.id=e.actor
          union all
          select d.id,'delete_store',d.created_at,d.store_id,d.store_name,u.email
          from public.ml_deleted_store_activity d left join auth.users u on u.id=d.actor
          where ml_private.is_platform_admin()
        ) entries
        where created_at >= (p_from::timestamp at time zone 'Asia/Riyadh')
          and created_at < ((p_to+1)::timestamp at time zone 'Asia/Riyadh')
        order by created_at desc,id desc limit 150
      ) a
    ),'[]'::jsonb)
  ) into result;
  return result;
end;
$$;

create or replace function ml_private.save_store(p_store uuid,p_name text,p_slug text,p_kind text,p_plan text,p_status text,
    p_appearance jsonb,p_contact text,p_catalog jsonb,p_owner text)
returns uuid language plpgsql security definer set search_path='' as $$
declare saved public.ml_stores%rowtype; new_owner uuid; product jsonb;
  platform_admin boolean := ml_private.is_platform_admin();
begin
  if not platform_admin and (p_store is null or not ml_private.can_manage(p_store) or nullif(btrim(p_owner),'') is not null) then
    raise exception 'ML_FORBIDDEN';
  end if;
  if p_name is null or char_length(btrim(p_name)) not between 1 and 120
    or p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(p_slug)>63
    or p_kind is null or p_kind not in ('cafe','restaurant')
    or p_plan is null or p_plan not in ('menu','orders','complete')
    or p_status is null or p_status not in ('draft','live')
    or p_appearance is null or coalesce(p_appearance->>'color','') !~ '^#[0-9a-fA-F]{6}$'
    or not ml_private.valid_logo(p_appearance->>'logo')
    or char_length(coalesce(p_contact,''))>500
    or jsonb_typeof(p_catalog) is distinct from 'array' then
      raise exception 'ML_INVALID_STORE';
  end if;
  if jsonb_array_length(p_catalog)>300 or octet_length(p_catalog::text)>150000 then raise exception 'ML_INVALID_CATALOG'; end if;
  for product in select value from jsonb_array_elements(p_catalog) loop
    if jsonb_typeof(product) is distinct from 'object'
      or char_length(btrim(coalesce(product->>'name',''))) not between 1 and 100
      or char_length(btrim(coalesce(product->>'category',''))) not between 1 and 70
      or coalesce(product->>'price','') !~ '^[0-9]{1,5}(\.[0-9]{1,2})?$'
      or char_length(coalesce(product->>'note',''))>250
      or char_length(coalesce(product->>'options',''))>300 then raise exception 'ML_INVALID_CATALOG'; end if;
  end loop;

  if nullif(btrim(p_owner),'') is not null then
    select u.id into new_owner from auth.users u where lower(u.email)=lower(btrim(p_owner)) and u.email_confirmed_at is not null;
    if not found then raise exception 'ML_OWNER_NOT_FOUND'; end if;
  end if;
  if p_store is null then
    insert into public.ml_stores(name,slug,kind,plan,status,appearance,contact,catalog)
      values(btrim(p_name),p_slug,p_kind,p_plan,p_status,p_appearance,coalesce(p_contact,''),p_catalog)
      returning * into saved;
  else
    select * into saved from public.ml_stores where id=p_store for update;
    if not found then raise exception 'ML_STORE_NOT_FOUND'; end if;
    if p_slug is distinct from saved.slug then raise exception 'ML_SLUG_FIXED'; end if;
    if not platform_admin and (p_plan is distinct from saved.plan or p_kind is distinct from saved.kind
      or p_status is distinct from saved.status or saved.cinnamon_settings_id is true) then raise exception 'ML_FORBIDDEN'; end if;
    if saved.cinnamon_settings_id is true then
      if p_status is distinct from saved.status or p_kind is distinct from saved.kind then raise exception 'ML_LEGACY_STORE'; end if;
      update public.ml_stores set name=btrim(p_name),plan=p_plan where id=saved.id;
    else
      update public.ml_stores set name=btrim(p_name),kind=p_kind,plan=p_plan,status=p_status,
        appearance=p_appearance,contact=coalesce(p_contact,''),catalog=p_catalog where id=saved.id;
    end if;
  end if;
  if new_owner is not null then
    insert into public.ml_store_members(store_id,user_id,role) values(saved.id,new_owner,'owner')
      on conflict(store_id,user_id) do update set role='owner';
  end if;
  return saved.id;
end;
$$;

create or replace function ml_private.console_write(p_store uuid,p_action text,p_data jsonb)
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
        or not ml_private.valid_logo(p_data->>'logo') then raise exception 'ML_INVALID_STORE'; end if;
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
    when 'delete_store' then
      if not admin or saved.cinnamon_settings_id is true then raise exception 'ML_FORBIDDEN'; end if;
      if p_data->>'slug' is distinct from saved.slug then raise exception 'ML_DELETE_CONFIRM'; end if;
      insert into public.ml_deleted_store_activity(store_id,store_name,actor) values(saved.id,saved.name,auth.uid());
      delete from public.ml_stores where id=saved.id;
      return saved.id;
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

commit;
