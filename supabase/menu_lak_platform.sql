begin;

alter table public.ml_stores drop constraint ml_stores_check1;
alter table public.ml_stores add constraint ml_store_live_links check (
  status = 'draft' or cinnamon_settings_id is null or (public_url is not null and admin_url is not null)
);
alter table public.ml_stores
  add column plan text not null default 'menu' check (plan in ('menu','orders','complete')),
  add column appearance jsonb not null default '{"color":"#254234"}',
  add column contact text not null default '' check (char_length(contact)<=500),
  add column catalog jsonb not null default '[]' check (jsonb_typeof(catalog)='array' and jsonb_array_length(catalog)<=300);
update public.ml_stores set plan='complete', public_url='https://cinnamon-flavor.menulak.site/',
  admin_url='https://cinnamon-flavor.menulak.site/admin/' where cinnamon_settings_id is true;

create table public.ml_sms_daily (
  store_id uuid not null references public.ml_stores(id) on delete cascade,
  usage_date date not null,
  used integer not null check (used between 0 and 1000000),
  updated_at timestamptz not null default now(),
  primary key(store_id,usage_date)
);
alter table public.ml_sms_daily enable row level security;
revoke all on public.ml_sms_daily from public, anon, authenticated;
grant select, insert, update on public.ml_sms_daily to service_role;

create schema if not exists ml_private;
revoke all on schema ml_private from public, anon, authenticated;
grant usage on schema ml_private to anon, authenticated;

create function ml_private.is_platform_admin()
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.ml_platform_admins where user_id=(select auth.uid()));
$$;

create function ml_private.can_manage(p_store uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select ml_private.is_platform_admin() or exists (
    select 1 from public.ml_stores s where s.id=p_store and (
      (s.cinnamon_settings_id is true and exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())))
      or exists(select 1 from public.ml_store_members m where m.store_id=p_store and m.user_id=(select auth.uid()) and m.role='owner')
    )
  );
$$;

create function ml_private.store_overview(p_start date, p_end date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare payload jsonb;
begin
  if auth.uid() is null then raise exception 'ML_FORBIDDEN'; end if;
  if p_start is null or p_end is null or p_end<p_start or p_end-p_start>366 then raise exception 'ML_INVALID_PERIOD'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',s.id,'name',s.name,'slug',s.slug,'kind',s.kind,'status',s.status,'plan',s.plan,
    'public_url',s.public_url,'admin_url',s.admin_url,'appearance',s.appearance,'contact',s.contact,'catalog',s.catalog,
    'legacy',s.cinnamon_settings_id is true,
    'owners',case when ml_private.is_platform_admin() then coalesce((
      select jsonb_agg(u.email order by u.email) from auth.users u
      where (exists(select 1 from public.ml_store_members m where m.store_id=s.id and m.user_id=u.id and m.role='owner')
        or (s.cinnamon_settings_id is true and exists(select 1 from public.cf_menu_owners c where c.user_id=u.id)))
    ),'[]'::jsonb) else '[]'::jsonb end,
    'members',(select count(*) from public.ml_store_members m where m.store_id=s.id) +
      case when s.cinnamon_settings_id is true then
        (select count(*) from public.cf_menu_staff) + (select count(*) from public.cf_menu_owners)
      else 0 end,
    'orders',case when s.cinnamon_settings_id is true then cf.orders end,
    'delivered',case when s.cinnamon_settings_id is true then cf.delivered end,
    'sales_halalas',case when s.cinnamon_settings_id is true then coalesce(cf.sales_halalas,0) end,
    'customers',case when s.cinnamon_settings_id is true then cf.customers end,
    'sms_used',sms.used,'sms_days',sms.days,
    'ordering_enabled',case when s.cinnamon_settings_id is true then cf_settings.ordering_enabled else false end,
    'car_orders_enabled',case when s.cinnamon_settings_id is true then cf_settings.car_orders_enabled else false end,
    'loyalty_enabled',case when s.cinnamon_settings_id is true then cf_settings.loyalty_enabled else false end
  ) order by s.created_at,s.id),'[]'::jsonb) into payload
  from public.ml_stores s
  left join public.cf_site_settings cf_settings on cf_settings.id=s.cinnamon_settings_id
  left join lateral (
    select count(*) orders,count(*) filter(where o.status='delivered') delivered,
      sum(o.total_halalas) filter(where o.status='delivered') sales_halalas,
      count(distinct o.phone) customers
    from public.cf_orders o
    where s.cinnamon_settings_id is true and o.source='web'
      and o.created_at >= (p_start::timestamp at time zone 'Asia/Riyadh')
      and o.created_at < ((p_end+1)::timestamp at time zone 'Asia/Riyadh')
  ) cf on true
  left join lateral (
    select sum(d.used) used,count(*) days from public.ml_sms_daily d
    where d.store_id=s.id and d.usage_date between p_start and p_end
  ) sms on true
  where ml_private.can_manage(s.id);

  return jsonb_build_object('platform_admin',ml_private.is_platform_admin(),'stores',payload);
end;
$$;
create function public.ml_store_overview(p_start date,p_end date)
returns jsonb language sql stable set search_path='' as $$
  select ml_private.store_overview(p_start,p_end);
$$;

create function ml_private.save_store(p_store uuid,p_name text,p_slug text,p_kind text,p_plan text,p_status text,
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
    or (coalesce(p_appearance->>'logo','') <> '' and (char_length(p_appearance->>'logo')>1500
       or p_appearance->>'logo' !~ '^https://[^[:space:]]+$'))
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

create function public.ml_save_store(p_store uuid,p_name text,p_slug text,p_kind text,p_plan text,p_status text,
 p_appearance jsonb,p_contact text,p_catalog jsonb,p_owner text)
returns uuid language sql set search_path='' as $$
  select ml_private.save_store(p_store,p_name,p_slug,p_kind,p_plan,p_status,p_appearance,p_contact,p_catalog,p_owner);
$$;

create function ml_private.record_sms_usage(p_store uuid,p_date date,p_used integer)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not ml_private.is_platform_admin() then raise exception 'ML_FORBIDDEN'; end if;
  if p_date is null or p_date>(now() at time zone 'Asia/Riyadh')::date
     or p_used is null or p_used not between 0 and 1000000 then raise exception 'ML_INVALID_USAGE'; end if;
  insert into public.ml_sms_daily(store_id,usage_date,used) values(p_store,p_date,p_used)
    on conflict(store_id,usage_date) do update set used=excluded.used,updated_at=now();
end;
$$;
create function public.ml_record_sms_usage(p_store uuid,p_date date,p_used integer)
returns void language sql set search_path='' as $$
  select ml_private.record_sms_usage(p_store,p_date,p_used);
$$;

create function ml_private.public_menu(p_slug text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('name',s.name,'kind',s.kind,'appearance',s.appearance,'contact',s.contact,'catalog',s.catalog,
    'public_url',case when s.cinnamon_settings_id is true then s.public_url end)
  from public.ml_stores s
  where s.slug=p_slug and (s.status='live' or ml_private.can_manage(s.id));
$$;
create function public.ml_public_menu(p_slug text)
returns jsonb language sql stable set search_path='' as $$
  select ml_private.public_menu(p_slug);
$$;

revoke all on all functions in schema ml_private from public,anon,authenticated;
revoke all on function public.ml_store_overview(date,date),
 public.ml_save_store(uuid,text,text,text,text,text,jsonb,text,jsonb,text),
 public.ml_record_sms_usage(uuid,date,integer),public.ml_public_menu(text)
 from public,anon,authenticated;
grant execute on function ml_private.store_overview(date,date),public.ml_store_overview(date,date),
 ml_private.save_store(uuid,text,text,text,text,text,jsonb,text,jsonb,text),
 public.ml_save_store(uuid,text,text,text,text,text,jsonb,text,jsonb,text),
 ml_private.record_sms_usage(uuid,date,integer),public.ml_record_sms_usage(uuid,date,integer)
 to authenticated;
grant execute on function ml_private.public_menu(text),public.ml_public_menu(text) to anon,authenticated;

commit;
