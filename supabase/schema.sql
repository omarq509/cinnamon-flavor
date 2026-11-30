-- Cinnamon Flavor: namespaced objects; safe to run in a shared project.
-- Create the owner account through Supabase Auth before granting its UUID an owner row.
begin;
create table if not exists public.cf_menu_owners (
  user_id uuid primary key references auth.users(id) on delete cascade
);
create table if not exists public.cf_menu_categories (
  id text primary key default gen_random_uuid()::text,
  name text not null check (length(trim(name)) between 1 and 80),
  position integer not null default 0 check (position >= 0),
  visible boolean not null default true
);
create table if not exists public.cf_menu_products (
  id uuid primary key default gen_random_uuid(),
  category_id text not null references public.cf_menu_categories(id) on delete restrict,
  name text not null check (length(trim(name)) between 1 and 100),
  note text check (note is null or char_length(note) <= 250),
  price numeric(10,2) not null check (price >= 0 and price <= 99999),
  image text check (image is null or image ~ '^(local:[a-z0-9-]+\.webp|storage:[a-f0-9-]+\.webp)$'),
  position integer not null default 0 check (position >= 0),
  visible boolean not null default true
);
create index if not exists cf_products_category_position on public.cf_menu_products(category_id,position);
alter table public.cf_menu_owners enable row level security;
alter table public.cf_menu_categories enable row level security;
alter table public.cf_menu_products enable row level security;
revoke all on public.cf_menu_owners from anon, authenticated;
revoke all on public.cf_menu_categories from anon, authenticated;
revoke all on public.cf_menu_products from anon, authenticated;
grant select on public.cf_menu_owners to authenticated;
grant all on public.cf_menu_owners,public.cf_menu_categories,public.cf_menu_products to service_role;
grant select on public.cf_menu_categories,public.cf_menu_products to anon;
grant select, insert, update, delete on public.cf_menu_categories,public.cf_menu_products to authenticated;
drop policy if exists cf_owner_self on public.cf_menu_owners;
create policy cf_owner_self on public.cf_menu_owners for select to authenticated using (user_id=(select auth.uid()));
drop policy if exists cf_categories_public on public.cf_menu_categories;
create policy cf_categories_public on public.cf_menu_categories for select to anon, authenticated using (visible);
drop policy if exists cf_categories_owner on public.cf_menu_categories;
create policy cf_categories_owner on public.cf_menu_categories for all to authenticated
using (exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())))
with check (exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())));
drop policy if exists cf_products_public on public.cf_menu_products;
create policy cf_products_public on public.cf_menu_products for select to anon, authenticated
using (visible and exists(select 1 from public.cf_menu_categories c where c.id=category_id and c.visible));
drop policy if exists cf_products_owner on public.cf_menu_products;
create policy cf_products_owner on public.cf_menu_products for all to authenticated
using (exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())))
with check (exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())));
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('cf-menu-images','cf-menu-images',true,2097152,array['image/webp'])
on conflict (id) do nothing;
drop policy if exists cf_images_insert on storage.objects;
create policy cf_images_insert on storage.objects for insert to authenticated
with check (bucket_id='cf-menu-images' and name ~ '^[a-f0-9-]+\.webp$'
  and exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())));
drop policy if exists cf_images_select on storage.objects;
create policy cf_images_select on storage.objects for select to authenticated
using (bucket_id='cf-menu-images' and exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())));
drop policy if exists cf_images_delete on storage.objects;
create policy cf_images_delete on storage.objects for delete to authenticated
using (bucket_id='cf-menu-images' and exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())));
commit;
