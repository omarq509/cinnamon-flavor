-- Install after Cinnamon Flavor's existing Supabase schema.
-- The existing store keeps its current settings, catalog and authorization paths.
set local lock_timeout = '3s';

create table public.ml_stores (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (
    char_length(slug) between 1 and 63
    and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
  ),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  kind text not null check (kind in ('cafe', 'restaurant')),
  status text not null default 'draft' check (status in ('draft', 'live')),
  public_url text check (public_url is null or public_url ~ '^https://[^[:space:]]+$'),
  admin_url text check (admin_url is null or admin_url ~ '^https://[^[:space:]]+$'),
  cinnamon_settings_id boolean unique references public.cf_site_settings(id),
  created_at timestamptz not null default now(),
  check (
    cinnamon_settings_id is null
    or (cinnamon_settings_id is true and slug = 'cinnamon-flavor' and kind = 'cafe')
  ),
  -- Keep new entries in draft until they have their own operational backend.
  check (status = 'draft' or (
    cinnamon_settings_id is true and public_url is not null and admin_url is not null
  ))
);

create table public.ml_platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table public.ml_store_members (
  store_id uuid not null references public.ml_stores(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'staff')),
  primary key (store_id, user_id)
);
create index ml_store_members_user_store_idx on public.ml_store_members(user_id, store_id);

alter table public.ml_stores enable row level security;
alter table public.ml_platform_admins enable row level security;
alter table public.ml_store_members enable row level security;

revoke all on public.ml_stores, public.ml_platform_admins, public.ml_store_members
  from public, anon, authenticated, service_role;
grant select on public.ml_stores, public.ml_platform_admins, public.ml_store_members to authenticated;
grant select, insert, update, delete on
  public.ml_stores, public.ml_platform_admins, public.ml_store_members to service_role;

create policy ml_platform_admin_self on public.ml_platform_admins for select to authenticated
  using (user_id = (select auth.uid()));

create policy ml_store_member_self on public.ml_store_members for select to authenticated
  using (user_id = (select auth.uid()));

create policy ml_store_read on public.ml_stores for select to authenticated
  using (
    exists (select 1 from public.ml_platform_admins a where a.user_id = (select auth.uid()))
    or (
      cinnamon_settings_id is true
      and (
        exists (select 1 from public.cf_menu_owners o where o.user_id = (select auth.uid()))
        or exists (select 1 from public.cf_menu_staff s where s.user_id = (select auth.uid()))
      )
    )
    or (
      cinnamon_settings_id is null
      and id in (select m.store_id from public.ml_store_members m where m.user_id = (select auth.uid()))
    )
  );

-- The Cinnamon role is read from the existing account tables so revocations take effect immediately.
create view public.ml_my_stores with (security_invoker = true) as
select s.id, s.slug, s.name, s.kind, s.status, s.public_url, s.admin_url,
  case
    when s.cinnamon_settings_id is true and o.user_id is not null then 'owner'
    when s.cinnamon_settings_id is true and st.user_id is not null then 'staff'
    when s.cinnamon_settings_id is null then m.role
  end as store_role,
  a.user_id is not null as is_platform_admin
from public.ml_stores s
left join public.ml_platform_admins a on a.user_id = (select auth.uid())
left join public.ml_store_members m
  on s.cinnamon_settings_id is null and m.store_id = s.id and m.user_id = (select auth.uid())
left join public.cf_menu_owners o on s.cinnamon_settings_id is true and o.user_id = (select auth.uid())
left join public.cf_menu_staff st on s.cinnamon_settings_id is true and st.user_id = (select auth.uid());

-- Keep the original settings row as the source of truth for the menu and the platform.
create view public.ml_cinnamon_store_settings with (security_invoker = true) as
select s.id as store_id,
  cf.brand_settings, cf.ordering_enabled, cf.car_orders_enabled, cf.car_min_local_orders,
  cf.cashier_shifts_enabled, cf.menu_english_numbers, cf.offers_first,
  cf.loyalty_enabled, cf.loyalty_halalas_per_100, cf.loyalty_points_per_riyal,
  cf.loyalty_self_service_enabled, cf.loyalty_favorites_enabled, cf.loyalty_favorites_count,
  cf.loyalty_bonus_multiplier, cf.loyalty_bonus_start, cf.loyalty_bonus_end,
  cf.loyalty_bonus_every, cf.statistics_reset_at,
  cf.whatsapp_phone, cf.contact_phone, cf.contact_email, cf.website_url,
  cf.tiktok_url, cf.snapchat_url, cf.instagram_url, cf.twitter_url, cf.telegram_url, cf.google_review_url
from public.ml_my_stores m
join public.ml_stores s on s.id = m.id
join public.cf_site_settings cf on cf.id = s.cinnamon_settings_id
where m.is_platform_admin or m.store_role = 'owner';

revoke all on public.ml_my_stores, public.ml_cinnamon_store_settings from public, anon, authenticated, service_role;
grant select on public.ml_my_stores, public.ml_cinnamon_store_settings to authenticated;

insert into public.ml_stores (slug, name, kind, status, public_url, admin_url, cinnamon_settings_id)
values (
  'cinnamon-flavor', 'سينامون فليفر', 'cafe', 'live',
  'https://omarq509.github.io/cinnamon-flavor/',
  'https://omarq509.github.io/cinnamon-flavor/admin/',
  true
);
