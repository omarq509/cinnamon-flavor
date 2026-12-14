begin;

create table public.ml_platform_inbox (
  id uuid primary key,
  kind text not null check (kind in ('order', 'feedback')),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  email text not null check (char_length(email) <= 254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
  store_name text,
  store_kind text,
  slug text,
  plan text,
  billing text,
  category text,
  message text not null default '' check (char_length(message) <= 1500),
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  store_id uuid references public.ml_stores(id) on delete set null,
  constraint ml_platform_inbox_fields check (
    case kind
      when 'order' then
        store_name is not null and char_length(btrim(store_name)) between 1 and 120
        and store_kind is not null and store_kind in ('cafe', 'restaurant')
        and slug is not null and char_length(slug) between 1 and 63
        and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and slug not in ('www', 'admin', 'cinnamon-flavor')
        and plan is not null and plan in ('menu', 'orders', 'complete', 'custom')
        and billing is not null and billing in ('monthly', 'annual')
        and category is null
      when 'feedback' then
        category is not null and category in ('complaint', 'suggestion')
        and char_length(btrim(message)) > 0
        and num_nonnulls(store_name, store_kind, slug, plan, billing, store_id) = 0
      else false
    end
  )
);
create index ml_platform_inbox_queue on public.ml_platform_inbox (kind, processed_at desc, created_at desc, id desc);
create index ml_platform_inbox_store on public.ml_platform_inbox (store_id) where store_id is not null;

alter table public.ml_platform_inbox enable row level security;
revoke all on public.ml_platform_inbox from public, anon, authenticated;
grant insert (id, kind, name, email, store_name, store_kind, slug, plan, billing, category, message)
  on public.ml_platform_inbox to anon, authenticated;
grant select on public.ml_platform_inbox to authenticated;
grant update (processed_at, store_id) on public.ml_platform_inbox to authenticated;

create policy ml_inbox_submit on public.ml_platform_inbox for insert to anon, authenticated
  with check (processed_at is null and store_id is null);
create policy ml_inbox_admin_read on public.ml_platform_inbox for select to authenticated
  using (exists (select from public.ml_platform_admins where user_id = (select auth.uid())));
create policy ml_inbox_admin_process on public.ml_platform_inbox for update to authenticated
  using (exists (select from public.ml_platform_admins where user_id = (select auth.uid())))
  with check (exists (select from public.ml_platform_admins where user_id = (select auth.uid())));

create function public.ml_create_store_from_request(p_request uuid, p_data jsonb, p_custom jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  request_row public.ml_platform_inbox%rowtype;
  created_store uuid;
begin
  if not exists (select from public.ml_platform_admins where user_id = auth.uid()) then
    raise insufficient_privilege using message = 'ML_FORBIDDEN';
  end if;

  select * into request_row from public.ml_platform_inbox
    where id = p_request and kind = 'order' for update;
  if not found then
    raise exception 'ML_REQUEST_NOT_FOUND';
  end if;
  if request_row.processed_at is not null then
    raise exception 'ML_REQUEST_ALREADY_PROCESSED';
  end if;

  created_store := public.ml_create_store_with_access(p_data, p_custom);
  update public.ml_platform_inbox
    set store_id = created_store, processed_at = now()
    where id = p_request;
  return created_store;
end;
$$;
revoke all on function public.ml_create_store_from_request(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.ml_create_store_from_request(uuid, jsonb, jsonb) to authenticated;

commit;
