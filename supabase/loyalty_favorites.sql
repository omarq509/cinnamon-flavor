begin;
alter table public.cf_site_settings add column loyalty_favorites_enabled boolean not null default true;
grant update (loyalty_favorites_enabled) on public.cf_site_settings to authenticated;
commit;
