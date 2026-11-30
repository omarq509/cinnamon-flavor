begin;

create schema if not exists cf_order_private;
revoke all on schema cf_order_private from public;
grant usage on schema cf_order_private to anon, authenticated;

create table if not exists public.cf_menu_crops (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (char_length(trim(name)) between 1 and 80),
  visible boolean not null default true
);
alter table public.cf_menu_crops enable row level security;
revoke all on public.cf_menu_crops from public, anon, authenticated;
grant select on public.cf_menu_crops to anon, authenticated;
grant insert, update on public.cf_menu_crops to authenticated;
drop policy if exists cf_crops_public on public.cf_menu_crops;
create policy cf_crops_public on public.cf_menu_crops for select to anon, authenticated
using (visible);
drop policy if exists cf_crops_owner on public.cf_menu_crops;
create policy cf_crops_owner on public.cf_menu_crops for all to authenticated
using (exists (select 1 from public.cf_menu_owners where user_id = (select auth.uid())))
with check (exists (select 1 from public.cf_menu_owners where user_id = (select auth.uid())));

insert into public.cf_menu_crops (id, name) values
  ('08a83311-842c-4566-b83c-8d15c9712896', 'محصول إثيوبي'),
  ('ec6b3e2f-3096-4bbf-80ac-8edca4d64af1', 'محصول يمني')
on conflict do nothing;

alter table public.cf_menu_products add column if not exists crop_ids uuid[];
update public.cf_menu_products
set crop_ids = case when category_id in ('hot', 'cold') and name = 'قهوة V60'
  then array(select id from public.cf_menu_crops where id in (
    '08a83311-842c-4566-b83c-8d15c9712896', 'ec6b3e2f-3096-4bbf-80ac-8edca4d64af1'
  ) order by id)
  else '{}'::uuid[]
end where crop_ids is null;
alter table public.cf_menu_products alter column crop_ids set default '{}'::uuid[];
alter table public.cf_menu_products alter column crop_ids set not null;

create table if not exists public.cf_orders (
  number bigint generated always as identity primary key,
  request_id uuid not null unique,
  tracking_token uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  mode text not null check (mode in ('table', 'car')),
  phone text not null check (phone ~ '^05[0-9]{8}$'),
  table_number integer,
  plate text,
  car_model text,
  status text not null default 'new' check (status in ('new', 'preparing', 'delivered')),
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  total_halalas integer not null check (total_halalas >= 0)
);
alter table public.cf_orders add column if not exists tracking_token uuid not null default gen_random_uuid();
create unique index if not exists cf_orders_tracking_token on public.cf_orders (tracking_token);
alter table public.cf_orders drop constraint if exists cf_order_pickup;
alter table public.cf_orders add constraint cf_order_pickup check (
    (mode = 'table' and (table_number is null or table_number between 1 and 999)
      and plate is null and car_model is null)
    or
    (mode = 'car' and table_number is null and plate is not null and car_model is not null
      and char_length(plate) between 2 and 20 and char_length(car_model) between 2 and 50)
);
create index if not exists cf_orders_status_number on public.cf_orders (status, number desc);
create index if not exists cf_orders_phone_created on public.cf_orders (phone, created_at desc);

alter table public.cf_orders enable row level security;
revoke all on public.cf_orders from public, anon, authenticated;
grant select on public.cf_orders to authenticated;
grant update (status) on public.cf_orders to authenticated;

drop policy if exists cf_orders_owner_read on public.cf_orders;
create policy cf_orders_owner_read on public.cf_orders for select to authenticated
using (exists (
  select 1 from public.cf_menu_owners where user_id = (select auth.uid())
));
drop policy if exists cf_orders_owner_update on public.cf_orders;
create policy cf_orders_owner_update on public.cf_orders for update to authenticated
using (exists (
  select 1 from public.cf_menu_owners where user_id = (select auth.uid())
))
with check (exists (
  select 1 from public.cf_menu_owners where user_id = (select auth.uid())
));

create or replace function cf_order_private.check_status()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not (
    (old.status = 'new' and new.status = 'preparing')
    or (old.status = 'preparing' and new.status = 'delivered')
  ) then
    raise exception 'CF_ORDER_STATUS';
  end if;
  return new;
end;
$$;
revoke all on function cf_order_private.check_status() from public, anon, authenticated;
drop trigger if exists cf_order_status_transition on public.cf_orders;
create trigger cf_order_status_transition before update of status on public.cf_orders
for each row execute function cf_order_private.check_status();

-- Supersede the earlier preview signature, which required a table number.
drop function if exists public.cf_place_order(uuid, text, text, integer, text, text, jsonb, integer);
drop function if exists cf_order_private.place(uuid, text, text, integer, text, text, jsonb, integer);

-- Guest RPCs expose validated order creation and a minimal status lookup.
create or replace function cf_order_private.place(
  p_request_id uuid, p_mode text, p_phone text,
  p_plate text, p_car_model text, p_items jsonb, p_total_halalas integer
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result_number bigint;
  saved_phone text;
  result_token uuid;
  order_items jsonb;
  order_total bigint;
  distinct_items integer;
  available_items integer;
  units bigint;
begin
  if p_request_id is null or p_phone is null or p_phone !~ '^05[0-9]{8}$'
    or p_mode is null or p_mode not in ('table', 'car') then
    raise exception 'CF_ORDER_DETAILS';
  end if;

  if (p_mode = 'table' and (p_plate is not null or p_car_model is not null))
    or (p_mode = 'car' and (p_plate is null or p_car_model is null
      or char_length(trim(p_plate)) not between 2 and 20 or char_length(trim(p_car_model)) not between 2 and 50)) then
    raise exception 'CF_ORDER_DETAILS';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_request_id::text, 17));
  select number, phone, tracking_token into result_number, saved_phone, result_token
  from public.cf_orders where request_id = p_request_id;
  if found then
    if saved_phone <> p_phone then raise exception 'CF_ORDER_DETAILS'; end if;
    return jsonb_build_object('number', result_number, 'token', result_token);
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'CF_ORDER_ITEMS';
  end if;
  if jsonb_array_length(p_items) not between 1 and 30 then
    raise exception 'CF_ORDER_ITEMS';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) item
    where jsonb_typeof(item) <> 'object'
      or coalesce(item->>'product_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or (item->>'crop_id' is not null and item->>'crop_id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
      or jsonb_typeof(item->'quantity') is distinct from 'number'
      or coalesce(item->>'quantity', '') !~ '^([1-9]|1[0-9]|20)$'
  ) then
    raise exception 'CF_ORDER_ITEMS';
  end if;

  with requested as (
    select (item->>'product_id')::uuid as product_id, (item->>'crop_id')::uuid as crop_id,
      (item->>'quantity')::integer as quantity
    from jsonb_array_elements(p_items) item
  ), priced as (
    select r.product_id, r.crop_id, r.quantity, p.name, crop.name as crop_name,
      (p.price * 100)::integer as unit_halalas
    from requested r
    join public.cf_menu_products p on p.id = r.product_id and p.visible
    join public.cf_menu_categories c on c.id = p.category_id and c.visible
    left join public.cf_menu_crops crop on crop.id = r.crop_id and crop.visible and crop.id = any(p.crop_ids)
    where (cardinality(p.crop_ids) = 0 and r.crop_id is null)
      or crop.id is not null
  )
  select (select count(distinct (product_id, crop_id)) from requested), count(*),
    coalesce(sum(quantity), 0), coalesce(sum(unit_halalas::bigint * quantity), 0),
    jsonb_agg(jsonb_build_object(
      'product_id', product_id, 'name', name, 'crop_id', crop_id, 'crop_name', crop_name,
      'quantity', quantity, 'unit_halalas', unit_halalas
    ) order by name, product_id, crop_name, crop_id)
  into distinct_items, available_items, units, order_total, order_items
  from priced;

  if distinct_items <> jsonb_array_length(p_items) or units > 50 then
    raise exception 'CF_ORDER_ITEMS';
  end if;
  if available_items <> distinct_items then raise exception 'CF_ORDER_UNAVAILABLE'; end if;
  if p_total_halalas is distinct from order_total then raise exception 'CF_ORDER_PRICE_CHANGED'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_phone, 19));
  if (
    select count(*) from public.cf_orders
    where phone = p_phone and created_at > now() - interval '1 minute'
  ) >= 4 then
    raise exception 'CF_ORDER_RATE';
  end if;

  insert into public.cf_orders (request_id, mode, phone, plate, car_model, items, total_halalas)
  values (p_request_id, p_mode, p_phone, trim(p_plate), trim(p_car_model), order_items, order_total)
  returning number, tracking_token into result_number, result_token;
  return jsonb_build_object('number', result_number, 'token', result_token);
end;
$$;

revoke all on function cf_order_private.place(uuid, text, text, text, text, jsonb, integer)
from public, anon, authenticated;
grant execute on function cf_order_private.place(uuid, text, text, text, text, jsonb, integer)
to anon, authenticated;

create or replace function public.cf_place_order(
  p_request_id uuid, p_mode text, p_phone text,
  p_plate text, p_car_model text, p_items jsonb, p_total_halalas integer
)
returns jsonb language sql security invoker set search_path = '' as $$
  select cf_order_private.place(p_request_id, p_mode, p_phone,
    p_plate, p_car_model, p_items, p_total_halalas);
$$;
revoke all on function public.cf_place_order(uuid, text, text, text, text, jsonb, integer)
from public, anon, authenticated;
grant execute on function public.cf_place_order(uuid, text, text, text, text, jsonb, integer)
to anon, authenticated;

create or replace function cf_order_private.track(p_token uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('number', number, 'status', status)
  from public.cf_orders where tracking_token = p_token;
$$;
revoke all on function cf_order_private.track(uuid) from public, anon, authenticated;
grant execute on function cf_order_private.track(uuid) to anon, authenticated;

create or replace function public.cf_track_order(p_token uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select cf_order_private.track(p_token);
$$;
revoke all on function public.cf_track_order(uuid) from public, anon, authenticated;
grant execute on function public.cf_track_order(uuid) to anon, authenticated;

do $$
begin
  if exists(select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'cf_orders'
    ) then
    alter publication supabase_realtime add table public.cf_orders;
  end if;
end;
$$;
commit;
