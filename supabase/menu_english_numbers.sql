begin;
alter table public.cf_site_settings add column menu_english_numbers boolean not null default false;
grant update (menu_english_numbers) on public.cf_site_settings to authenticated;
commit;
