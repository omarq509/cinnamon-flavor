begin;

create table cf_order_private.staff_directory (
  user_id uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table cf_order_private.staff_directory enable row level security;
revoke all on cf_order_private.staff_directory from public,anon,authenticated;

insert into cf_order_private.staff_directory(user_id,added_at)
select s.user_id,s.created_at from public.cf_menu_staff s
where not exists(select 1 from public.cf_menu_owners o where o.user_id=s.user_id);

create or replace function cf_order_private.link_provisioned_staff() returns trigger
language plpgsql security definer set search_path='' as $$
declare provisioning_owner uuid := (new.raw_app_meta_data->>'cf_staff_provisioned_by')::uuid;
begin
  if not exists (
    select 1 from public.cf_menu_owners where user_id=provisioning_owner for key share
  ) then raise exception 'CF_FORBIDDEN'; end if;
  if nullif(btrim(new.email),'') is null or nullif(new.encrypted_password,'') is null or new.email_confirmed_at is null then
    raise exception 'CF_STAFF_ACCOUNT';
  end if;
  insert into cf_order_private.staff_directory(user_id) values(new.id);
  return new;
end; $$;

create function cf_order_private.staff_directory_entries() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform cf_order_private.require_menu_owner();
  return coalesce((
    select jsonb_agg(jsonb_build_object('id',u.id,'email',u.email,'enabled',s.user_id is not null)
      order by entries.added_at,u.email,u.id)
    from (
      select user_id,min(added_at) as added_at
      from (
        select user_id,added_at from cf_order_private.staff_directory
        union all select user_id,created_at from public.cf_menu_staff
      ) members group by user_id
    ) entries
    join auth.users u on u.id=entries.user_id
    left join public.cf_menu_staff s on s.user_id=u.id
    where not exists(select 1 from public.cf_menu_owners o where o.user_id=u.id)
  ),'[]'::jsonb);
end; $$;

create function cf_order_private.staff_directory_change(p_email text,p_action text) returns void
language plpgsql security definer set search_path='' as $$
declare target uuid;
begin
  perform cf_order_private.require_menu_owner();
  if p_action is null or p_action not in ('register','grant','revoke','remove') then
    raise exception 'CF_STAFF_ACTION';
  end if;
  select id into target from auth.users
  where lower(email)=lower(btrim(p_email)) and email_confirmed_at is not null
    and nullif(encrypted_password,'') is not null
  for update;
  if target is null then raise exception 'CF_STAFF_ACCOUNT'; end if;
  if exists(select 1 from public.cf_menu_owners where user_id=target) then raise exception 'CF_STAFF_OWNER'; end if;

  if p_action='register' then
    insert into cf_order_private.staff_directory(user_id) values(target) on conflict do nothing;
    return;
  end if;
  if not exists(select 1 from cf_order_private.staff_directory where user_id=target)
    and not exists(select 1 from public.cf_menu_staff where user_id=target) then raise exception 'CF_STAFF_ACCOUNT'; end if;

  if p_action='grant' then
    insert into public.cf_menu_staff(user_id) values(target) on conflict do nothing;
  else
    delete from public.cf_menu_staff where user_id=target;
    if p_action='remove' then
      delete from cf_order_private.staff_directory where user_id=target;
    else
      insert into cf_order_private.staff_directory(user_id) values(target) on conflict do nothing;
    end if;
  end if;
end; $$;

create function public.cf_staff_directory() returns jsonb
language sql stable set search_path='' as $$
  select cf_order_private.staff_directory_entries();
$$;
create function public.cf_change_staff_directory(p_email text,p_action text) returns void
language sql set search_path='' as $$
  select cf_order_private.staff_directory_change(p_email,p_action);
$$;

revoke all on function public.cf_staff_directory(),public.cf_change_staff_directory(text,text),
  cf_order_private.staff_directory_entries(),cf_order_private.staff_directory_change(text,text)
  from public,anon,authenticated;
grant execute on function public.cf_staff_directory(),public.cf_change_staff_directory(text,text),
  cf_order_private.staff_directory_entries(),cf_order_private.staff_directory_change(text,text)
  to authenticated;

commit;
