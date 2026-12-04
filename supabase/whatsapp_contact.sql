begin;

alter table public.cf_site_settings add column whatsapp_phone text
  check (whatsapp_phone is null or whatsapp_phone ~ '^[1-9][0-9]{6,14}$');
grant update (whatsapp_phone) on public.cf_site_settings to authenticated;

commit;
