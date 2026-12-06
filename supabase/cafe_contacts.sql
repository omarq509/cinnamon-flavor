begin;

alter table public.cf_site_settings
  add column if not exists contact_phone varchar(16),
  add column if not exists contact_email varchar(254),
  add column if not exists website_url varchar(2048),
  add column if not exists tiktok_url varchar(2048),
  add column if not exists snapchat_url varchar(2048),
  add column if not exists instagram_url varchar(2048),
  add column if not exists twitter_url varchar(2048),
  add column if not exists telegram_url varchar(2048);

grant update (contact_phone, contact_email, website_url, tiktok_url, snapchat_url,
  instagram_url, twitter_url, telegram_url) on public.cf_site_settings to authenticated;

commit;
