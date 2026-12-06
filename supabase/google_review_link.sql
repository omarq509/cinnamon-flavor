begin;

alter table public.cf_site_settings add column google_review_url varchar(2048);
grant update (google_review_url) on public.cf_site_settings to authenticated;

commit;
