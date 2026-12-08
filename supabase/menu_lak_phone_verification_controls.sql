begin;

create function ml_private.console_checkout_phone(p_store uuid,p_enabled boolean)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  menu_schema text;
  enabled boolean;
  updated integer;
begin
  if not ml_private.is_platform_admin() then
    raise insufficient_privilege using message='ML_FORBIDDEN';
  end if;
  select case when s.cinnamon_settings_id is true then 'public' else b.menu_schema::text end
    into menu_schema
    from public.ml_stores s left join ml_private.menu_backends b on b.store_id=s.id
    where s.id=p_store;
  if menu_schema is null then return null; end if;
  if p_enabled is not null then
    execute format('update %I.cf_site_settings set checkout_phone_verification_enabled=$1
                      where id and checkout_phone_verification_enabled is distinct from $1',menu_schema)
      using p_enabled;
    get diagnostics updated = row_count;
    if updated > 0 then
      perform ml_private.console_audit(p_store,'features');
    end if;
  end if;
  execute format('select checkout_phone_verification_enabled from %I.cf_site_settings where id',menu_schema)
    into enabled;
  return enabled;
end;
$$;

create function ml_private.console_checkout_phone_settings()
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare settings jsonb;
begin
  if not ml_private.is_platform_admin() then return '{}'::jsonb; end if;
  select jsonb_object_agg(s.id,ml_private.console_checkout_phone(s.id,null))
    into settings from public.ml_stores s;
  return coalesce(settings,'{}'::jsonb);
end;
$$;

create function public.ml_set_checkout_phone_verification(p_store uuid,p_enabled boolean)
returns boolean
language sql
set search_path = ''
as $$ select ml_private.console_checkout_phone(p_store,p_enabled); $$;

create or replace function public.ml_console_snapshot(p_from date,p_to date)
returns jsonb
language sql stable set search_path = ''
as $$
  select ml_private.console_snapshot(p_from,p_to) || jsonb_build_object(
    'web_stores',ml_private.console_web_store_ids(),'domain_jobs',ml_private.console_menu_domain_jobs(),
    'closing_schedules',ml_private.console_menu_closing_schedules(),
    'checkout_phone_verification',ml_private.console_checkout_phone_settings());
$$;

revoke all on function ml_private.console_checkout_phone(uuid,boolean),
  ml_private.console_checkout_phone_settings(),public.ml_set_checkout_phone_verification(uuid,boolean)
  from public,anon,authenticated;
grant execute on function ml_private.console_checkout_phone(uuid,boolean),
  ml_private.console_checkout_phone_settings(),public.ml_set_checkout_phone_verification(uuid,boolean)
  to authenticated;

select pg_notify('pgrst','reload schema');
commit;
