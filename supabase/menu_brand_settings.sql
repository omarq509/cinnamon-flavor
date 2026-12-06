begin;

alter table public.cf_site_settings
  add column if not exists brand_settings jsonb not null default '{}'::jsonb
    check (jsonb_typeof(brand_settings) = 'object');

grant update (brand_settings) on public.cf_site_settings to authenticated;

commit;
