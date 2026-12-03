begin;
create table if not exists public.cf_site_settings (
  id boolean primary key default true check (id),
  ordering_enabled boolean not null default true
);
insert into public.cf_site_settings(id,ordering_enabled) values(true,true) on conflict(id) do nothing;
alter table public.cf_site_settings enable row level security;
revoke all on public.cf_site_settings from public,anon,authenticated;
grant select on public.cf_site_settings to anon,authenticated;
grant update(ordering_enabled) on public.cf_site_settings to authenticated;
drop policy if exists cf_settings_read on public.cf_site_settings;
create policy cf_settings_read on public.cf_site_settings for select to anon,authenticated using(true);
drop policy if exists cf_settings_owner on public.cf_site_settings;
create policy cf_settings_owner on public.cf_site_settings for update to authenticated
using(exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())))
with check(exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())));

-- This insert guard also protects older clients and direct order RPC calls.
-- A shared row lock orders concurrent inserts and the owner's pause update.
create or replace function cf_order_private.check_ordering_enabled()
returns trigger language plpgsql security definer set search_path='' as $$
declare enabled boolean;
begin
  select ordering_enabled into enabled from public.cf_site_settings where id=true for share;
  if enabled is distinct from true then raise exception 'CF_ORDER_DISABLED'; end if;
  return new;
end; $$;
revoke all on function cf_order_private.check_ordering_enabled() from public,anon,authenticated;
drop trigger if exists cf_check_ordering_enabled on public.cf_orders;
create trigger cf_check_ordering_enabled before insert on public.cf_orders
for each row execute function cf_order_private.check_ordering_enabled();
commit;
