begin;

-- The checkout RPC already checks the platform admin role and updates one column.
-- Let that update through the menu's staff trigger without changing staff access.
do $update_guards$
declare
  guard_definition text;
  marker constant text := 'if tg_table_name=''cf_site_settings'' then';
  platform_allowance constant text := $allow$
    if current_user = 'postgres' then
      if ml_private.is_platform_admin()
        and (to_jsonb(new) - 'checkout_phone_verification_enabled') =
            (to_jsonb(old) - 'checkout_phone_verification_enabled') then
        return new;
      end if;
    end if;
$allow$;
  guard record;
begin
  for guard in
    select p.oid, n.nspname
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where p.proname='limit_staff_writes' and p.pronargs=0
      and (
        n.nspname='cf_order_private'
        or exists(select 1 from ml_private.menu_backends b where n.nspname=b.menu_schema::text || '_private')
      )
  loop
    guard_definition := pg_get_functiondef(guard.oid);
    if position(platform_allowance in guard_definition)>0 then continue; end if;
    if position(marker in guard_definition)=0 then
      raise exception 'Settings guard differs in %', guard.nspname;
    end if;
    execute replace(guard_definition,marker,marker || platform_allowance);
  end loop;
end
$update_guards$;

create function ml_private.console_sms_usage()
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(s.id,jsonb_build_object('today',sms.today,'total',sms.total)),'{}'::jsonb)
  from public.ml_stores s
  cross join lateral (
    select coalesce(sum(v.used),0) as total,
      coalesce(sum(v.used) filter (where v.usage_date=(statement_timestamp() at time zone 'Asia/Riyadh')::date),0) as today
    from public.ml_sms_daily v where v.store_id=s.id
  ) sms
  where 'reports'=any(ml_private.console_permissions(s.id));
$$;

revoke all on function ml_private.console_sms_usage() from public,anon,authenticated;
grant execute on function ml_private.console_sms_usage() to authenticated;

create or replace function public.ml_console_snapshot(p_from date,p_to date)
returns jsonb
language sql stable set search_path = ''
as $$
  select ml_private.console_snapshot(p_from,p_to) || jsonb_build_object(
    'web_stores',ml_private.console_web_store_ids(),'domain_jobs',ml_private.console_menu_domain_jobs(),
    'closing_schedules',ml_private.console_menu_closing_schedules(),
    'checkout_phone_verification',ml_private.console_checkout_phone_settings(),
    'sms_usage',ml_private.console_sms_usage());
$$;

select pg_notify('pgrst','reload schema');
commit;
