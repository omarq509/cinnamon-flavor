begin;

create table ml_private.independent_branches (
  branch_id uuid primary key references ml_private.store_branches(id),
  profile_store_id uuid unique not null references public.ml_stores(id),
  parent_store_id uuid not null references public.ml_stores(id)
);
alter table ml_private.independent_branches enable row level security;
revoke all on ml_private.independent_branches from public,anon,authenticated;

-- Internal storefront profiles are provisioned by the platform, but do not spend a storefront slot.
do $slots$
declare body text := pg_get_functiondef('ml_private.reserve_template_slot()'::regprocedure);
  anchor constant text := 'if new.cinnamon_settings_id is true then return new; end if;';
begin
  if strpos(body,anchor)=0 then raise exception 'ML_BRANCH_SLOT_CONFIGURATION'; end if;
  execute replace(body,anchor,anchor ||
    ' if current_setting(''ml.internal_branch_profile'',true)=new.id::text then return new; end if;');
end;
$slots$;

create function ml_private.copy_branch_table(p_from text,p_to text,p_table text) returns void
language plpgsql set search_path = '' as $$
declare cols text; vals text;
begin
  select string_agg(quote_ident(a.attname),',' order by a.attnum),
    string_agg(case when a.attname='image' then
      'case when src.image like ''storage:%'' then ''parent-storage:''||substr(src.image,9) else src.image end'
      else 'src.'||quote_ident(a.attname) end,',' order by a.attnum)
  into cols,vals
  from pg_attribute a join pg_attribute b on b.attname=a.attname and b.attrelid=to_regclass(format('%I.%I',p_to,p_table))
  where a.attrelid=to_regclass(format('%I.%I',p_from,p_table)) and a.attnum>0 and not a.attisdropped
    and not b.attisdropped and b.attidentity='' and b.attgenerated='';
  if cols is null then raise exception 'ML_BRANCH_CATALOG_UNAVAILABLE'; end if;
  execute format('insert into %I.%I (%s) select %s from %I.%I src',p_to,p_table,cols,vals,p_from,p_table);
end;
$$;

create function ml_private.open_independent_branch(p_store uuid,p_branch uuid,p_copy boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  branch ml_private.store_branches%rowtype;
  source_front text;
  source_back text;
  front text;
  back text;
  child uuid := gen_random_uuid();
  existing uuid;
  table_name text;
  access ml_private.store_access%rowtype;
  parent public.ml_stores%rowtype;
  previous_sub text;
  previous_claims text;
  existing_image_check text;
begin
  if auth.uid() is null or not ml_private.is_platform_admin() then raise insufficient_privilege using message='ML_FORBIDDEN'; end if;
  select * into parent from public.ml_stores where id=p_store for update;
  if not found or exists(select 1 from ml_private.independent_branches where profile_store_id=p_store) then
    raise exception 'ML_STORE_NOT_FOUND';
  end if;
  select * into branch from ml_private.store_branches where id=p_branch and store_id=p_store and active and not is_default;
  if not found then raise exception 'ML_INVALID_BRANCH'; end if;
  select profile_store_id into existing from ml_private.independent_branches where branch_id=p_branch;
  if found then return existing; end if;
  if parent.cinnamon_settings_id is true then raise exception 'ML_BRANCH_SHARED_HOST_REQUIRED'; end if;
  select b.menu_schema::text,b.internal_schema::text into source_front,source_back
    from ml_private.menu_backends b where b.store_id=p_store and b.web_enabled;
  if not found then raise exception 'ML_BRANCH_BACKEND'; end if;

  perform set_config('ml.internal_branch_profile',child::text,true);
  insert into public.ml_stores(id,name,slug,kind,status,plan,custom_plan,appearance)
  values(child,branch.name,'branch-'||replace(child::text,'-',''),parent.kind,'live',
    parent.plan,parent.custom_plan,parent.appearance);
  perform set_config('ml.internal_branch_profile','',true);

  execute format('insert into public.ml_store_members(store_id,user_id,role)
    select $1,user_id,''owner'' from %I.cf_menu_owners order by user_id limit 1',source_front) using child;
  perform ml_private.provision_menu_backend(child);
  select b.menu_schema::text,b.internal_schema::text into strict front,back from ml_private.menu_backends b where b.store_id=child;

  -- This initialization copies the selected catalog and settings under the already-authorized platform operation.
  -- It does not grant the platform administrator a cafe staff role.
  previous_sub := current_setting('request.jwt.claim.sub',true);
  previous_claims := current_setting('request.jwt.claims',true);
  perform set_config('request.jwt.claim.sub','',true);
  perform set_config('request.jwt.claims','{}',true);

  select pg_get_expr(c.conbin,c.conrelid) into existing_image_check from pg_constraint c
    where c.conrelid=to_regclass(format('%I.cf_menu_products',front)) and c.conname='cf_menu_products_image_check';
  if existing_image_check is null then raise exception 'ML_BRANCH_CATALOG_UNAVAILABLE'; end if;
  execute format('alter table %I.cf_menu_products drop constraint cf_menu_products_image_check,
    add constraint cf_menu_products_image_check check ((%s) or image ~ %L)',
    front,existing_image_check,'^parent-storage:[0-9a-f-]{36}\.webp$');
  if coalesce(p_copy,false) then
    foreach table_name in array array['cf_menu_categories','cf_option_groups','cf_menu_crops','cf_menu_products'] loop
      perform ml_private.copy_branch_table(source_front,front,table_name);
    end loop;
  end if;

  -- Carry over existing table codes so printed QR codes continue to work.
  execute format('insert into %I.menu_sources(code,name,kind,active)
    select m.code,m.name,m.kind,m.active from %I.menu_sources m
    join ml_private.branch_tables t on t.source_code=m.code where t.branch_id=$1
    on conflict(code) do nothing',back,source_back) using branch.id;
  update ml_private.store_branches set name=branch.name where store_id=child and is_default;
  select * into access from ml_private.store_access where store_id=p_store;
  if found then
    insert into ml_private.store_access(store_id,branch_limit,orders,tables_enabled,car,loyalty)
    values(child,1,access.orders,access.tables_enabled,access.car,access.loyalty);
  end if;
  execute format('update %I.cf_site_settings dst set
    brand_settings=(select coalesce(jsonb_object_agg(e.key,case when jsonb_typeof(e.value)=''string'' and (e.value #>> ''{}'') like ''storage:%%''
      then to_jsonb(''parent-storage:''||(substr(e.value #>> ''{}'',9))) else e.value end),''{}''::jsonb)
      from %I.cf_site_settings src cross join lateral jsonb_each(src.brand_settings) e where src.id),
    ordering_enabled=(select ordering_enabled from %I.cf_site_settings where id),
    car_orders_enabled=(select car_orders_enabled from %I.cf_site_settings where id),
    loyalty_enabled=(select loyalty_enabled from %I.cf_site_settings where id)
    where dst.id',front,source_front,source_front,source_front,source_front);
  perform set_config('request.jwt.claim.sub',coalesce(previous_sub,''),true);
  perform set_config('request.jwt.claims',coalesce(previous_claims,''),true);
  insert into ml_private.independent_branches(branch_id,profile_store_id,parent_store_id) values(branch.id,child,p_store);
  update public.ml_stores set status=parent.status,menu_closes_on=parent.menu_closes_on where id=child;
  update ml_private.menu_backends set web_enabled=true where store_id=child;
  return child;
end;
$$;

create function public.ml_open_independent_branch(p_store uuid,p_branch uuid,p_copy boolean) returns uuid
language sql set search_path = '' as $$ select ml_private.open_independent_branch(p_store,p_branch,p_copy); $$;

do $hide_profiles$
declare body text:=pg_get_functiondef('ml_private.menu_runtime(text)'::regprocedure);
  anchor constant text:='where s.slug=p_slug and b.web_enabled';
begin
  if strpos(body,anchor)=0 then raise exception 'ML_BRANCH_RUNTIME_CONFIGURATION'; end if;
  execute replace(body,anchor,anchor || ' and not exists (
    select 1 from ml_private.independent_branches i where i.profile_store_id=s.id)');
end;
$hide_profiles$;

create function ml_private.branch_runtime(p_slug text,p_branch uuid,p_source text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('slug',s.slug,'profileSlug',child.slug,'name',b.name,
    'branchName',b.name,'branchId',b.id,'schema',cb.menu_schema,'imageBucket',cb.image_bucket,
    'parentImageBucket',pb.image_bucket,'published',s.status='live' and b.active,
    'closed',not b.active or ml_private.menu_date_has_passed(s.menu_closes_on),
    'templateRelease',slot.release)
  from public.ml_stores s
  join ml_private.menu_backends pb on pb.store_id=s.id and pb.web_enabled
  join ml_private.independent_branches ib on ib.parent_store_id=s.id
  join ml_private.store_branches b on b.id=ib.branch_id
  join public.ml_stores child on child.id=ib.profile_store_id
  join ml_private.menu_backends cb on cb.store_id=child.id and cb.web_enabled
  left join ml_private.template_slots slot on slot.store_id=s.id
  where s.slug=p_slug and (b.id=p_branch or (p_branch is null and p_source is not null and
    (p_source=b.source_code or exists(select 1 from ml_private.branch_tables q where q.branch_id=b.id and q.source_code=p_source))))
  limit 1;
$$;
create function public.ml_branch_runtime(p_slug text,p_branch uuid,p_source text) returns jsonb
language sql stable set search_path = '' as $$ select ml_private.branch_runtime(p_slug,p_branch,p_source); $$;

create or replace function ml_private.dashboard_locks(p_store uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select a.locked from ml_private.dashboard_tool_locks a join public.ml_stores s on s.id=a.store_id
    where a.store_id=coalesce((select i.parent_store_id from ml_private.independent_branches i where i.profile_store_id=p_store),p_store)
      and s.custom_plan
  ),'{}'::text[]);
$$;

create function ml_private.copy_independent_table_source() returns trigger
language plpgsql security definer set search_path = '' as $$
declare original text; target text;
begin
  select parent_backend.internal_schema::text, child.internal_schema::text into original,target
  from ml_private.independent_branches i join ml_private.menu_backends child on child.store_id=i.profile_store_id
  join ml_private.menu_backends parent_backend on parent_backend.store_id=i.parent_store_id where i.branch_id=new.branch_id;
  if found then
    execute format('insert into %I.menu_sources(code,name,kind,active)
      select code,name,kind,active from %I.menu_sources where code=$1
      on conflict(code) do nothing',target,original) using new.source_code;
  end if;
  return new;
end;
$$;
create trigger ml_sync_independent_table_source after insert on ml_private.branch_tables
for each row execute function ml_private.copy_independent_table_source();

do $upgrade$
declare body text:=pg_get_functiondef('ml_private.request_dashboard_upgrade(text,text)'::regprocedure);
  anchor constant text:='perform 1 from public.ml_stores where id=store for update;';
begin
  if strpos(body,anchor)=0 then raise exception 'ML_BRANCH_UPGRADE_CONFIGURATION'; end if;
  execute replace(body,anchor,'store := coalesce((select parent_store_id from ml_private.independent_branches where profile_store_id=store),store); '||anchor);
end;
$upgrade$;

create function ml_private.sync_branch_package_flags() returns trigger
language plpgsql security definer set search_path = '' as $$
declare item record;
begin
  for item in select b.menu_schema::text as front, i.profile_store_id from ml_private.independent_branches i
    join ml_private.menu_backends b on b.store_id=i.profile_store_id where i.parent_store_id=new.store_id
  loop
    insert into ml_private.store_access(store_id,branch_limit,orders,tables_enabled,car,loyalty)
    values(item.profile_store_id,1,new.orders,new.tables_enabled,new.car,new.loyalty)
    on conflict(store_id) do update set orders=excluded.orders,tables_enabled=excluded.tables_enabled,car=excluded.car,loyalty=excluded.loyalty;
    perform set_config('ml.apply_store_package','yes',true);
    execute format('update %I.cf_site_settings set ordering_enabled=ordering_enabled and $1,
      car_orders_enabled=car_orders_enabled and $2,loyalty_enabled=loyalty_enabled and $3 where id',item.front)
      using new.orders,new.car,new.loyalty;
    perform set_config('ml.apply_store_package','',true);
  end loop;
  return new;
end;
$$;
create trigger ml_sync_branch_packages after insert or update on ml_private.store_access
for each row execute function ml_private.sync_branch_package_flags();

create function ml_private.independent_branch_availability() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.ml_stores child set status=case when new.active then parent.status else 'draft' end,
    menu_closes_on=parent.menu_closes_on
  from ml_private.independent_branches i join public.ml_stores parent on parent.id=i.parent_store_id
  where i.branch_id=new.id and child.id=i.profile_store_id;
  return new;
end;
$$;
create trigger ml_independent_branch_active after update of active on ml_private.store_branches
for each row when (old.active is distinct from new.active) execute function ml_private.independent_branch_availability();

create function ml_private.propagate_branch_publication() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.ml_stores child set status=case when b.active then new.status else 'draft' end,menu_closes_on=new.menu_closes_on
  from ml_private.independent_branches i join ml_private.store_branches b on b.id=i.branch_id
  where i.parent_store_id=new.id and child.id=i.profile_store_id;
  return new;
end;
$$;
create trigger ml_independent_parent_active after update of status,menu_closes_on on public.ml_stores
for each row when (old.status is distinct from new.status or old.menu_closes_on is distinct from new.menu_closes_on)
execute function ml_private.propagate_branch_publication();

create function ml_private.branch_choices(p_slug text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare profile public.ml_stores%rowtype; root public.ml_stores%rowtype;
  front text; caller uuid:=auth.uid(); can_manage boolean;
begin
  if caller is null then raise insufficient_privilege using message='ML_FORBIDDEN'; end if;
  select * into profile from public.ml_stores where slug=p_slug;
  if not found then raise insufficient_privilege using message='ML_FORBIDDEN'; end if;
  select s.* into root from public.ml_stores s where s.id=coalesce((
    select parent_store_id from ml_private.independent_branches where profile_store_id=profile.id),profile.id);
  select case when root.cinnamon_settings_id then 'public' else b.menu_schema::text end
  into front from public.ml_stores s left join ml_private.menu_backends b on b.store_id=s.id where s.id=root.id;
  if front is null then return '[]'::jsonb; end if;
  execute format('select exists(select 1 from %I.cf_menu_owners where user_id=$1)',front) into can_manage using caller;
  if not can_manage then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',case when b.is_default then null else b.id end,'name',b.name)
    order by b.is_default desc,b.name)
    from ml_private.store_branches b left join ml_private.independent_branches i on i.branch_id=b.id
    where b.store_id=root.id and b.active and (b.is_default or i.profile_store_id is not null)),'[]'::jsonb);
end;
$$;
create function public.ml_my_branch_choices(p_slug text) returns jsonb
language sql stable set search_path = '' as $$ select ml_private.branch_choices(p_slug); $$;

create function ml_private.independent_branch_report(p_store uuid,p_from date,p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  item record; counts jsonb; rows jsonb := '[]'::jsonb;
  root_front text;
begin
  if auth.uid() is null or not ('reports'=any(ml_private.console_permissions(p_store))) then
    raise insufficient_privilege using message='ML_FORBIDDEN';
  end if;
  if p_from is null or p_to is null or p_to<p_from or p_to-p_from>365 then raise exception 'ML_INVALID_PERIOD'; end if;
  select case when s.cinnamon_settings_id then 'public' else b.menu_schema::text end
  into root_front from public.ml_stores s left join ml_private.menu_backends b on b.store_id=s.id where s.id=p_store;
  if root_front is null then return rows; end if;

  for item in select b.id,b.name,b.active,child.menu_schema::text as front from ml_private.store_branches b
      left join ml_private.independent_branches i on i.branch_id=b.id
      left join ml_private.menu_backends child on child.store_id=i.profile_store_id where b.store_id=p_store
      order by b.is_default desc,b.name
  loop
    execute format('with sale as (
      select status,total_halalas,items from %I.cf_orders where branch_id=$3
        and created_at>=($1::timestamp at time zone ''Asia/Riyadh'') and created_at<(($2+1)::timestamp at time zone ''Asia/Riyadh'')
      %s
      ), products as (
        select i->>''name'' as name,sum((i->>''quantity'')::integer) as units
        from sale o cross join lateral jsonb_array_elements(o.items) i
        where i->>''name'' is not null and (i->>''quantity'') ~ ''^[0-9]{1,6}$''
        group by i->>''name'' order by units desc,i->>''name''
      ) select jsonb_build_object(''orders'',count(*),''delivered'',count(*) filter(where status=''delivered''),
        ''waiting'',count(*) filter(where status=''new''),
        ''halalas'',coalesce(sum(total_halalas) filter(where status=''delivered''),0),
        ''products'',coalesce((select jsonb_agg(to_jsonb(p) order by p.units desc,p.name) from products p),''[]''::jsonb)) from sale',
      root_front,case when item.front is null then '' else format('union all
        select status,total_halalas,items from %I.cf_orders where created_at>=($1::timestamp at time zone ''Asia/Riyadh'')
        and created_at<(($2+1)::timestamp at time zone ''Asia/Riyadh'')',item.front) end)
      into counts using p_from,p_to,item.id;
    rows:=rows||jsonb_build_array(counts||jsonb_build_object('id',item.id,'name',item.name,'active',item.active));
  end loop;
  return rows;
end;
$$;
create function public.ml_independent_branch_report(p_store uuid,p_from date,p_to date) returns jsonb
language sql stable set search_path = '' as $$ select ml_private.independent_branch_report(p_store,p_from,p_to); $$;

create function ml_private.merge_independent_branch_series(p_store uuid,p_base jsonb,p_from date,p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  item record;
  all_days jsonb := coalesce(p_base,'[]'::jsonb);
  report jsonb;
  output jsonb;
begin
  for item in select b.menu_schema,b.store_id from ml_private.independent_branches i
    join ml_private.menu_backends b on b.store_id=i.profile_store_id where i.parent_store_id=p_store
  loop
    report:=ml_private.store_order_report(item.menu_schema,p_from,p_to);
    all_days:=all_days || coalesce(report->'series','[]'::jsonb);
  end loop;
  select coalesce(jsonb_agg(to_jsonb(d) order by d.day),'[]'::jsonb) into output from (
    select j->>'day' as day,sum((j->>'web')::bigint) as web,sum((j->>'cashier')::bigint) as cashier,
      sum((j->>'delivered')::bigint) as delivered,sum((j->>'halalas')::bigint) as halalas,sum((j->>'sms')::bigint) as sms
    from jsonb_array_elements(all_days) j where j->>'day' is not null group by j->>'day'
  ) d;
  return output;
end;
$$;

-- Do not add the internal profiles to the platform's list of businesses or the consolidated overview.
do $listing$
declare body text:=pg_get_functiondef('public.ml_console_snapshot(date,date)'::regprocedure);
  anchor constant text:='for entry in select value from jsonb_array_elements(result->''stores'') loop';
begin
  if strpos(body,anchor)=0 then raise exception 'ML_BRANCH_REPORT_CONFIGURATION'; end if;
  body := replace(body,anchor,anchor || ' if exists(select 1 from ml_private.independent_branches
    where profile_store_id=(entry->>''id'')::uuid) then continue; end if;');
  execute replace(body,'stores := stores || jsonb_build_array(entry);',
    'if entry->''permissions'' ? ''reports'' and exists(select 1 from ml_private.independent_branches where parent_store_id=(entry->>''id'')::uuid) then
      entry:=jsonb_set(entry,''{series}'',ml_private.merge_independent_branch_series((entry->>''id'')::uuid,entry->''series'',p_from,p_to));
    end if; stores := stores || jsonb_build_array(entry);');
end;
$listing$;

do $access$
declare body text:=pg_get_functiondef('ml_private.read_store_access(uuid)'::regprocedure);
  anchor constant text:='''source_code'',b.source_code,';
begin
  if strpos(body,anchor)=0 then raise exception 'ML_BRANCH_ACCESS_CONFIGURATION'; end if;
  execute replace(body,anchor,anchor || ' ''independent'',exists(select 1 from ml_private.independent_branches where branch_id=b.id),');
end;
$access$;

revoke all on function ml_private.copy_branch_table(text,text,text),ml_private.sync_branch_package_flags(),
  ml_private.independent_branch_availability(),ml_private.propagate_branch_publication(),ml_private.copy_independent_table_source(),
  ml_private.merge_independent_branch_series(uuid,jsonb,date,date) from public,anon,authenticated;
revoke all on function ml_private.open_independent_branch(uuid,uuid,boolean),public.ml_open_independent_branch(uuid,uuid,boolean),
  ml_private.branch_runtime(text,uuid,text),public.ml_branch_runtime(text,uuid,text),
  ml_private.branch_choices(text),public.ml_my_branch_choices(text),ml_private.independent_branch_report(uuid,date,date),
  public.ml_independent_branch_report(uuid,date,date) from public,anon,authenticated;
grant execute on function ml_private.branch_runtime(text,uuid,text),public.ml_branch_runtime(text,uuid,text) to anon,authenticated;
grant execute on function ml_private.open_independent_branch(uuid,uuid,boolean),public.ml_open_independent_branch(uuid,uuid,boolean),
  ml_private.branch_choices(text),public.ml_my_branch_choices(text),ml_private.independent_branch_report(uuid,date,date),
  public.ml_independent_branch_report(uuid,date,date) to authenticated;

notify pgrst,'reload schema';
commit;
