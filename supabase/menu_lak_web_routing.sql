begin;

alter table ml_private.menu_backends add column if not exists web_enabled boolean not null default false;

create function ml_private.menu_runtime(p_slug text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('slug',s.slug,'name',s.name,'schema',b.menu_schema,
    'imageBucket',b.image_bucket,'published',s.status='live')
  from public.ml_stores s join ml_private.menu_backends b on b.store_id=s.id
  where s.slug=p_slug and b.web_enabled;
$$;
revoke all on function ml_private.menu_runtime(text) from public,anon,authenticated;
grant execute on function ml_private.menu_runtime(text) to anon,authenticated;

create function public.ml_menu_runtime(p_slug text)
returns jsonb language sql stable set search_path = '' as $$
  select ml_private.menu_runtime(p_slug);
$$;
revoke all on function public.ml_menu_runtime(text) from public,anon,authenticated;
grant execute on function public.ml_menu_runtime(text) to anon,authenticated;

create function ml_private.console_web_store_ids()
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(b.store_id),'{}'::uuid[])
  from ml_private.menu_backends b
  where b.web_enabled and cardinality(ml_private.console_permissions(b.store_id))>0;
$$;
revoke all on function ml_private.console_web_store_ids() from public,anon,authenticated;
grant execute on function ml_private.console_web_store_ids() to authenticated;

create or replace function public.ml_console_snapshot(p_from date,p_to date)
returns jsonb language sql stable set search_path = '' as $$
  select ml_private.console_snapshot(p_from,p_to)
    || jsonb_build_object('web_stores',ml_private.console_web_store_ids());
$$;

-- Public endpoints on the original site continue to use the public profile.
create function ml_private.guard_menu_profile()
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  headers jsonb := coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb;
  claims jsonb := coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb;
  profile text;
  tenant_status text;
  is_member boolean;
begin
  foreach profile in array array[headers->>'accept-profile',headers->>'content-profile'] loop
    if profile is null or profile !~ '^(ml_menu_[0-9]+|mlm_[a-f0-9]{32})$' then continue; end if;
    select s.status into tenant_status from ml_private.menu_backends b
      join public.ml_stores s on s.id=b.store_id where b.menu_schema=profile and b.web_enabled;
    if not found then raise insufficient_privilege using message='ML_MENU_UNAVAILABLE'; end if;
    if tenant_status='live' or claims->>'role'='service_role' then continue; end if;
    if auth.uid() is null then raise insufficient_privilege using message='ML_MENU_UNAVAILABLE'; end if;
    execute format('select exists (select 1 from %1$I.cf_menu_owners where user_id=$1)
                         or exists (select 1 from %1$I.cf_menu_staff where user_id=$1)', profile)
      into is_member using auth.uid();
    if not is_member then raise insufficient_privilege using message='ML_MENU_UNAVAILABLE'; end if;
  end loop;
end;
$$;
revoke all on function ml_private.guard_menu_profile() from public,anon,authenticated,service_role;
grant usage on schema ml_private to service_role;
grant execute on function ml_private.guard_menu_profile() to authenticator,anon,authenticated,service_role;

-- Only explicitly enabled stores join the deployed Data API. Retain the project's original profiles.
create function ml_private.sync_menu_web_profiles()
returns trigger language plpgsql security definer set search_path = '' as $$
declare item record; profiles text;
begin
  for item in select menu_schema,internal_schema from ml_private.menu_backends where web_enabled loop
    execute format('grant usage on schema %I, %I to anon',item.menu_schema,item.internal_schema);
  end loop;
  select concat_ws(',','public,graphql_public',string_agg(menu_schema::text,',' order by menu_schema))
    into profiles from ml_private.menu_backends where web_enabled;
  execute format('alter role authenticator set pgrst.db_schemas = %L',profiles);
  perform pg_notify('pgrst','reload config');
  perform pg_notify('pgrst','reload schema');
  return null;
end;
$$;
revoke all on function ml_private.sync_menu_web_profiles() from public,anon,authenticated;
create trigger ml_menu_web_profiles_changed
  after insert or update of web_enabled or delete on ml_private.menu_backends
  for each statement execute function ml_private.sync_menu_web_profiles();

do $$
begin
  if exists (
    select 1 from pg_db_role_setting s join pg_roles r on r.oid=s.setrole
    cross join lateral unnest(s.setconfig) setting
    where r.rolname='authenticator' and setting like 'pgrst.db_pre_request=%'
      and setting <> 'pgrst.db_pre_request=ml_private.guard_menu_profile'
  ) then raise exception 'An existing Data API guard must be preserved'; end if;
end;
$$;
alter role authenticator set pgrst.db_pre_request = 'ml_private.guard_menu_profile';
select pg_notify('pgrst','reload config');
select pg_notify('pgrst','reload schema');

commit;
