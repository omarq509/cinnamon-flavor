begin;

create function ml_private.dashboard_tool_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array['orders-panel','invoices-panel','customers-panel','products-panel','categories-panel',
    'options-panel','availability-panel','loyalty-panel','cafe-contacts-panel','feedback-panel',
    'showcase-panel','website-settings-panel','menu-sources-panel','menu-weekly-panel',
    'menu-performance-panel','menu-audit-panel','staff-panel']::text[];
$$;

create table ml_private.dashboard_tool_locks (
  store_id uuid primary key references ml_private.store_access(store_id) on delete cascade,
  locked text[] not null check (locked <@ ml_private.dashboard_tool_keys() and array_position(locked,null) is null)
);
alter table ml_private.dashboard_tool_locks enable row level security;
revoke all on ml_private.dashboard_tool_locks from public,anon,authenticated;

create table ml_private.dashboard_upgrade_requests (
  store_id uuid references public.ml_stores(id) on delete cascade,
  tool text not null check (tool=any(ml_private.dashboard_tool_keys())),
  requested_at timestamptz not null default now(),
  primary key (store_id,tool)
);
alter table ml_private.dashboard_upgrade_requests enable row level security;
revoke all on ml_private.dashboard_upgrade_requests from public,anon,authenticated;

create function ml_private.dashboard_locks(p_store uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select a.locked from ml_private.dashboard_tool_locks a join public.ml_stores s on s.id=a.store_id
    where a.store_id=p_store and s.custom_plan
  ),'{}'::text[]);
$$;

create function ml_private.dashboard_locks_for_schema(p_schema text) returns text[]
language sql stable security definer set search_path = '' as $$
  select ml_private.dashboard_locks((
    select s.id from public.ml_stores s left join ml_private.menu_backends b on b.store_id=s.id
    where (p_schema='public' and s.cinnamon_settings_id is true) or b.menu_schema::text=p_schema
  ));
$$;

create function ml_private.dashboard_permission_allowed(p_owners regclass,p_permission text) returns boolean
language sql stable security definer set search_path = '' as $$
  select not coalesce((case p_permission
    when 'orders' then 'orders-panel' when 'invoices' then 'invoices-panel'
    when 'customer_admin' then 'customers-panel' when 'loyalty_view' then 'customers-panel'
    when 'loyalty_adjust' then 'customers-panel' when 'products' then 'products-panel'
    when 'categories' then 'categories-panel' when 'options' then 'options-panel'
    when 'availability' then 'availability-panel' when 'loyalty_settings' then 'loyalty-panel'
    when 'cafe_contacts' then 'cafe-contacts-panel' when 'feedback' then 'feedback-panel'
    when 'offers' then 'showcase-panel' when 'menu_settings' then 'website-settings-panel'
    when 'statistics_reset' then 'website-settings-panel' when 'menu_sources' then 'menu-sources-panel'
    when 'weekly_report' then 'menu-weekly-panel' when 'product_performance' then 'menu-performance-panel'
    when 'menu_audit' then 'menu-audit-panel'
  end)=any(ml_private.dashboard_locks_for_schema((
    select n.nspname::text from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.oid=p_owners
  ))),false);
$$;

-- The existing permissions gate both the order RPCs and Realtime RLS.
-- The provisioning routine copies this definition and substitutes the owners relation per tenant.
do $permissions$
declare item record; source text; anchor constant text := 'select coalesce(';
begin
  for item in
    select p.oid,n.nspname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where p.proname='cf_has_permission' and p.pronargs=1
      and (n.nspname='public' or n.nspname ~ '^(ml_menu_[0-9]+|mlm_[a-f0-9]{32})$')
  loop
    source:=pg_get_functiondef(item.oid);
    if position(anchor in source)=0 then raise exception 'Unsupported menu permission definition in %',item.nspname; end if;
    execute replace(source,anchor,format('select ml_private.dashboard_permission_allowed(to_regclass(%L),p_permission) and coalesce(',
      item.nspname || '.cf_menu_owners'));
  end loop;
end;
$permissions$;

create function ml_private.dashboard_tools_admin(p_store uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not ml_private.is_platform_admin() then raise insufficient_privilege using message='ML_FORBIDDEN'; end if;
  return jsonb_build_object('locked',ml_private.dashboard_locks(p_store),'requests',coalesce((
    select jsonb_agg(r.tool order by r.requested_at desc) from ml_private.dashboard_upgrade_requests r where r.store_id=p_store
  ),'[]'::jsonb));
end;
$$;

create function ml_private.set_dashboard_tools(p_store uuid,p_locked text[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not ml_private.is_platform_admin() then raise insufficient_privilege using message='ML_FORBIDDEN'; end if;
  perform 1 from public.ml_stores s where s.id=p_store and s.custom_plan for update;
  if not found then raise exception 'ML_CUSTOM_PLAN_REQUIRED'; end if;
  if p_locked is null or not (p_locked <@ ml_private.dashboard_tool_keys())
     or array_position(p_locked,null) is not null then raise exception 'ML_INVALID_DASHBOARD_TOOLS'; end if;
  if not exists(select 1 from ml_private.store_access where store_id=p_store) then raise exception 'ML_CUSTOM_PLAN_REQUIRED'; end if;
  insert into ml_private.dashboard_tool_locks(store_id,locked)
    values(p_store,array(select distinct t from unnest(p_locked) t order by t))
    on conflict(store_id) do update set locked=excluded.locked;
  delete from ml_private.dashboard_upgrade_requests where store_id=p_store and not (tool=any(p_locked));
  insert into public.ml_console_activity(store_id,actor,event) values(p_store,auth.uid(),'dashboard_tools');
end;
$$;

create function ml_private.dashboard_member(p_slug text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  store uuid;
  front text;
  back text;
  is_owner boolean;
  permissions text[];
  caller uuid := auth.uid();
begin
  if caller is null then raise insufficient_privilege using message='ML_FORBIDDEN'; end if;
  select s.id,case when s.cinnamon_settings_id is true then 'public' else b.menu_schema::text end,
    case when s.cinnamon_settings_id is true then 'cf_order_private' else b.internal_schema::text end
    into store,front,back
    from public.ml_stores s left join ml_private.menu_backends b on b.store_id=s.id
    where s.slug=p_slug and (s.cinnamon_settings_id is true or b.web_enabled);
  if front is null or back is null then raise insufficient_privilege using message='ML_FORBIDDEN'; end if;
  execute format('select exists(select 1 from %I.cf_menu_owners where user_id=$1)',front) into is_owner using caller;
  if not is_owner then
    execute format('select coalesce(d.permissions,array[''orders'']::text[]) from %I.cf_menu_staff s
      left join %I.staff_directory d using(user_id) where s.user_id=$1',front,back) into permissions using caller;
    if permissions is null then raise insufficient_privilege using message='ML_FORBIDDEN'; end if;
  end if;
  return jsonb_build_object('store',store,'locked',ml_private.dashboard_locks(store),'permissions',permissions);
end;
$$;

create function ml_private.request_dashboard_upgrade(p_slug text,p_tool text) returns void
language plpgsql security definer set search_path = '' as $$
declare access jsonb := ml_private.dashboard_member(p_slug);
  store uuid := (access->>'store')::uuid;
begin
  perform 1 from public.ml_stores where id=store for update;
  if p_tool is null or not (p_tool=any(ml_private.dashboard_locks(store))) then raise exception 'ML_TOOL_ALREADY_AVAILABLE'; end if;
  insert into ml_private.dashboard_upgrade_requests(store_id,tool) values(store,p_tool) on conflict do nothing;
end;
$$;

-- Preserve the existing host, draft, and operating-hours checks.
alter function ml_private.guard_menu_profile() rename to guard_menu_profile_before_dashboard_tools;
create function ml_private.guard_menu_profile() returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  headers jsonb := coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb;
  claims jsonb := coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb;
  route text := rtrim(split_part(coalesce(current_setting('request.path',true),''),'?',1),'/');
  verb text := current_setting('request.method',true);
  profile text := case when verb in ('GET','HEAD') then coalesce(headers->>'accept-profile','public')
    else coalesce(headers->>'content-profile','public') end;
  locked text[];
  tool text;
begin
  perform ml_private.guard_menu_profile_before_dashboard_tools();
  if auth.uid() is null or claims->>'role'='service_role' then return; end if;
  locked := ml_private.dashboard_locks_for_schema(profile);
  if cardinality(locked)=0 then return; end if;
  tool:=case
    when route in ('/rpc/cf_staff_directory','/rpc/cf_staff_list','/rpc/cf_set_staff_permissions','/rpc/cf_set_staff','/rpc/cf_change_staff_directory') then 'staff-panel'
    when route='/rpc/cf_weekly_menu_report' then 'menu-weekly-panel'
    when route='/rpc/cf_menu_performance' then 'menu-performance-panel'
    when route='/rpc/cf_menu_audit' then 'menu-audit-panel'
    when route in ('/rpc/cf_menu_sources_report','/rpc/cf_add_table_qr','/rpc/cf_create_menu_source','/rpc/cf_change_menu_source','/rpc/cf_save_menu_source') then 'menu-sources-panel'
    when route in ('/rpc/cf_search_customers','/rpc/cf_search_customers_sorted','/rpc/cf_save_customer','/rpc/cf_register_named_customer',
      '/rpc/cf_delete_customer','/rpc/cf_deduct_customer_points','/cf_customers','/cf_loyalty_deductions') then 'customers-panel'
    when route='/cf_customer_feedback' and verb<>'POST' then 'feedback-panel'
    when route in ('/rpc/cf_coupon_report','/rpc/cf_menu_campaigns_admin','/rpc/cf_create_menu_campaign','/rpc/cf_set_menu_campaign',
      '/rpc/cf_delete_menu_campaign','/cf_menu_coupons') then 'showcase-panel'
    when route in ('/rpc/cf_reset_statistics','/rpc/cf_get_menu_draft','/rpc/cf_save_menu_draft','/rpc/cf_publish_menu_draft') then 'website-settings-panel'
    when route in ('/rpc/cf_link_options','/rpc/cf_save_option_group') or
      (route='/cf_option_groups' and verb not in ('GET','HEAD')) then 'options-panel'
    when route in ('/rpc/cf_set_menu_availability','/rpc/cf_set_menu_sold_out') then 'availability-panel'
    when route='/cf_menu_categories' and verb not in ('GET','HEAD') then 'categories-panel'
    when route='/cf_menu_products' and verb in ('POST','DELETE') then 'products-panel'
    when route in ('/rpc/cf_advance_order','/rpc/cf_complete_order_with_loyalty','/rpc/cf_award_loyalty') then 'orders-panel'
  end;
  if tool=any(locked) or (route='/rpc/cf_search_orders' and locked @> array['orders-panel','invoices-panel']) then
    raise insufficient_privilege using message='ML_DASHBOARD_TOOL_LOCKED';
  end if;
end;
$$;

create function ml_private.enforce_dashboard_writes() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  locked text[] := ml_private.dashboard_locks_for_schema(tg_table_schema);
  changed text[];
  column_name text;
  tool text;
begin
  if cardinality(locked)=0 or auth.uid() is null then return new; end if;
  select coalesce(array_agg(n.key),'{}') into changed from jsonb_each(to_jsonb(new)) n
    where n.value is distinct from (to_jsonb(old)->n.key);
  foreach column_name in array changed loop
    if tg_table_name='cf_menu_products' then
      tool:=case
        when column_name='sold_out_until' then 'availability-panel'
        when column_name='option_group_ids' then 'options-panel'
        when column_name like 'offer_%' or column_name='show_offer_remaining' then 'showcase-panel'
        when column_name='loyalty_points_per_riyal' then 'loyalty-panel'
        else 'products-panel'
      end;
    else
      tool:=case
        when column_name like 'loyalty_%' then 'loyalty-panel'
        when column_name in ('offers_first','coupon_input_enabled') then 'showcase-panel'
        when column_name in ('whatsapp_phone','contact_phone','contact_email','website_url','google_maps_url','google_review_url',
          'tiktok_url','snapchat_url','instagram_url','twitter_url','telegram_url') then 'cafe-contacts-panel'
        else 'website-settings-panel'
      end;
    end if;
    if tool=any(locked) then
      if tg_table_name='cf_site_settings'
         and current_setting('ml.apply_store_package',true)='yes'
         and changed <@ array['ordering_enabled','car_orders_enabled','loyalty_enabled']
         and ml_private.is_platform_admin() then return new; end if;
      raise insufficient_privilege using message='ML_DASHBOARD_TOOL_LOCKED';
    end if;
  end loop;
  return new;
end;
$$;

do $write_gates$
declare front text;
begin
  for front in
    select tablename_schema from (select n.nspname as tablename_schema
      from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where c.relname='cf_site_settings' and c.relkind='r'
        and (n.nspname='public' or n.nspname ~ '^(ml_menu_[0-9]+|mlm_[a-f0-9]{32})$')) all_menus
  loop
    execute format('create trigger cf_dashboard_gate_products before update on %I.cf_menu_products
      for each row execute function ml_private.enforce_dashboard_writes()',front);
    execute format('create trigger cf_dashboard_gate_settings before update on %I.cf_site_settings
      for each row execute function ml_private.enforce_dashboard_writes()',front);
  end loop;
end;
$write_gates$;

-- Provisioning copies the generic write triggers from Cinnamon. The plan writer only
-- bypasses dashboard restrictions for the three managed operating flags.
do $platform_settings$
declare body text:=pg_get_functiondef('ml_private.set_store_access(uuid,text,jsonb)'::regprocedure);
  anchor constant text := 'if front is not null and to_regclass(format(''%I.cf_site_settings'',front)) is not null then';
  reset_anchor constant text := 'using settings.orders,settings.car,settings.loyalty;';
begin
  if position(anchor in body)=0 or position(reset_anchor in body)=0 then raise exception 'Package writer changed'; end if;
  body := replace(body,anchor,anchor || E'\n    perform set_config(''ml.apply_store_package'',''yes'',true);');
  execute replace(body,reset_anchor,reset_anchor || E'\n    perform set_config(''ml.apply_store_package'','''',true);');
end;
$platform_settings$;

-- A staff grant can also enter through the account-creation function's public wrapper.
do $staff_gate$
declare body text:=pg_get_functiondef('ml_private.enable_cafe_staff(text,text)'::regprocedure);
  anchor constant text := 'if not found or auth.uid() is null then raise insufficient_privilege using message=''ML_FORBIDDEN''; end if;';
begin
  if position(anchor in body)=0 then raise exception 'Staff writer changed'; end if;
  execute replace(body,anchor,anchor || '
    if ''staff-panel''=any(ml_private.dashboard_locks(backend.store_id)) then
      raise insufficient_privilege using message=''ML_DASHBOARD_TOOL_LOCKED'';
    end if;');
end;
$staff_gate$;

create function public.ml_dashboard_tools_admin(p_store uuid) returns jsonb
language sql stable set search_path = '' as $$ select ml_private.dashboard_tools_admin(p_store); $$;
create function public.ml_set_dashboard_tools(p_store uuid,p_locked text[]) returns void
language sql set search_path = '' as $$ select ml_private.set_dashboard_tools(p_store,p_locked); $$;
create function public.ml_dashboard_member(p_slug text) returns jsonb
language sql stable set search_path = '' as $$ select ml_private.dashboard_member(p_slug)-'store'; $$;
create function public.ml_request_dashboard_upgrade(p_slug text,p_tool text) returns void
language sql set search_path = '' as $$ select ml_private.request_dashboard_upgrade(p_slug,p_tool); $$;

revoke all on function ml_private.dashboard_tool_keys(),ml_private.dashboard_locks(uuid),ml_private.dashboard_locks_for_schema(text),
  ml_private.dashboard_permission_allowed(regclass,text),ml_private.enforce_dashboard_writes(),
  ml_private.guard_menu_profile_before_dashboard_tools(),ml_private.guard_menu_profile() from public,anon,authenticated;
grant execute on function ml_private.guard_menu_profile() to anon,authenticated,service_role,authenticator;
revoke all on function ml_private.dashboard_tools_admin(uuid),ml_private.set_dashboard_tools(uuid,text[]),
  ml_private.dashboard_member(text),ml_private.request_dashboard_upgrade(text,text),
  public.ml_dashboard_tools_admin(uuid),public.ml_set_dashboard_tools(uuid,text[]),
  public.ml_dashboard_member(text),public.ml_request_dashboard_upgrade(text,text) from public,anon,authenticated;
grant execute on function ml_private.dashboard_tools_admin(uuid),ml_private.set_dashboard_tools(uuid,text[]),
  ml_private.dashboard_member(text),ml_private.request_dashboard_upgrade(text,text),
  public.ml_dashboard_tools_admin(uuid),public.ml_set_dashboard_tools(uuid,text[]),
  public.ml_dashboard_member(text),public.ml_request_dashboard_upgrade(text,text) to authenticated;

notify pgrst,'reload schema';
notify pgrst,'reload config';
commit;
