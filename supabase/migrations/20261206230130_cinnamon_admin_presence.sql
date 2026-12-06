-- One recent heartbeat per Cinnamon administration account.
create table cf_order_private.admin_presence (
  user_id uuid primary key references auth.users(id) on delete cascade,
  seen_at timestamptz not null
);
alter table cf_order_private.admin_presence enable row level security;
revoke all on cf_order_private.admin_presence from public, anon, authenticated, service_role;

create function cf_order_private.record_admin_presence()
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
begin
  if actor is null or not (
    exists (select 1 from public.cf_menu_owners where user_id = actor)
    or exists (select 1 from public.cf_menu_staff where user_id = actor)
  ) then
    raise exception using errcode = '42501', message = 'CF_FORBIDDEN';
  end if;

  insert into cf_order_private.admin_presence as presence (user_id, seen_at)
  values (actor, statement_timestamp())
  on conflict (user_id) do update set seen_at = excluded.seen_at
    where presence.seen_at <= excluded.seen_at - interval '20 seconds';
end;
$$;

create function cf_order_private.list_admin_presence()
returns table (email text, account_role text, seen_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.cf_menu_owners where user_id = (select auth.uid())) then
    raise exception using errcode = '42501', message = 'CF_FORBIDDEN';
  end if;

  return query
  select u.email::text,
    case when o.user_id is not null then 'owner' else 'staff' end,
    p.seen_at
  from cf_order_private.admin_presence p
  join auth.users u on u.id = p.user_id
  left join public.cf_menu_owners o on o.user_id = p.user_id
  left join public.cf_menu_staff s on s.user_id = p.user_id
  where p.seen_at > statement_timestamp() - interval '90 seconds'
    and (o.user_id is not null or s.user_id is not null)
  order by p.seen_at desc, p.user_id;
end;
$$;

create function public.cf_record_admin_presence()
returns void language sql security invoker set search_path = '' as $$
  select cf_order_private.record_admin_presence();
$$;

create function public.cf_list_admin_presence()
returns table (email text, account_role text, seen_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select * from cf_order_private.list_admin_presence();
$$;

revoke all on function cf_order_private.record_admin_presence(), cf_order_private.list_admin_presence(),
  public.cf_record_admin_presence(), public.cf_list_admin_presence() from public, anon, authenticated, service_role;
grant execute on function cf_order_private.record_admin_presence(), cf_order_private.list_admin_presence(),
  public.cf_record_admin_presence(), public.cf_list_admin_presence() to authenticated;
