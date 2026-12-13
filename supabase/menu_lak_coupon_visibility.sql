begin;
alter table public.cf_site_settings
  add column coupon_input_enabled boolean not null default true;
grant update (coupon_input_enabled) on public.cf_site_settings to authenticated;
do $tenants$
declare tenant record;
begin
  for tenant in select menu_schema::text as front from ml_private.menu_backends loop
    execute format('alter table %I.cf_site_settings add column coupon_input_enabled boolean not null default true',tenant.front);
    execute format('grant update (coupon_input_enabled) on %I.cf_site_settings to authenticated',tenant.front);
  end loop;
end;
$tenants$;
notify pgrst, 'reload schema';
commit;
