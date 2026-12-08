begin;

-- Preserve the primary owner already linked to the cafe dashboard.
update public.ml_store_members m set role='staff'
from public.ml_stores s, ml_private.menu_backends b
where s.slug='omar' and b.store_id=s.id and m.store_id=s.id and m.role='owner'
  and exists(select 1 from public.ml_store_members o join auth.users u on u.id=o.user_id
    where o.store_id=s.id and o.role='owner' and lower(u.email)='wcoffeebusiness@gmail.com' and o.user_id<>m.user_id);

create unique index ml_one_owner_per_store on public.ml_store_members(store_id) where role='owner';

do $seed$
declare definition text:=pg_get_functiondef('ml_private.provision_menu_backend(uuid)'::regprocedure);
  old_seed constant text:='union select user_id from public.ml_platform_admins';
begin
  if position(old_seed in definition)=0 then raise exception 'Menu owner seed changed'; end if;
  execute replace(definition,old_seed,'');
end
$seed$;

create function ml_private.select_store_owner(p_store uuid,p_email text)
returns void language plpgsql security definer set search_path='' as $$
declare target uuid; menu_schema text;
begin
  if not ml_private.is_platform_admin() then raise insufficient_privilege using message='ML_FORBIDDEN'; end if;
  perform 1 from public.ml_stores where id=p_store and cinnamon_settings_id is null for update;
  if not found then raise exception 'ML_FORBIDDEN'; end if;
  select id into target from auth.users where
    (case when nullif(btrim(p_email),'') is null then id=auth.uid() else lower(email)=lower(btrim(p_email)) end)
    and email_confirmed_at is not null and nullif(encrypted_password,'') is not null;
  if not found then raise exception 'ML_OWNER_NOT_FOUND'; end if;

  update public.ml_store_members set role='staff' where store_id=p_store and role='owner' and user_id<>target;
  insert into public.ml_store_members(store_id,user_id,role,permissions)
    values(p_store,target,'owner',null)
    on conflict(store_id,user_id) do update set role='owner',permissions=null;
  select b.menu_schema::text into menu_schema from ml_private.menu_backends b where b.store_id=p_store;
  if menu_schema is not null then
    execute format('delete from %I.cf_menu_owners where user_id<>$1',menu_schema) using target;
    execute format('delete from %I.cf_menu_staff where user_id=$1',menu_schema) using target;
    execute format('insert into %I.cf_menu_owners(user_id) values($1) on conflict do nothing',menu_schema) using target;
  end if;
end;
$$;

create function ml_private.enable_cafe_staff(p_slug text,p_email text)
returns void language plpgsql security definer set search_path='' as $$
declare backend ml_private.menu_backends%rowtype;
begin
  select b.* into backend from ml_private.menu_backends b join public.ml_stores s on s.id=b.store_id
    where s.slug=p_slug and b.web_enabled for update of s;
  if not found or auth.uid() is null then raise insufficient_privilege using message='ML_FORBIDDEN'; end if;
  -- Both actions independently check the authenticated caller against this cafe's owner.
  execute format('select %I.staff_directory_change($1,$2)',backend.internal_schema) using p_email,'register';
  execute format('select %I.staff_directory_change($1,$2)',backend.internal_schema) using p_email,'grant';
end;
$$;

create function public.ml_enable_cafe_staff(p_slug text,p_email text)
returns void language sql set search_path='' as $$
  select ml_private.enable_cafe_staff(p_slug,p_email);
$$;

create function ml_private.protect_store_owner(p_store uuid,p_data jsonb)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not ml_private.is_platform_admin() then raise insufficient_privilege using message='ML_FORBIDDEN'; end if;
  perform 1 from public.ml_stores where id=p_store for update;
  if exists(select 1 from public.ml_store_members m join auth.users u on u.id=m.user_id
      where m.store_id=p_store and m.role='owner' and
      (m.user_id::text=p_data->>'id' or lower(u.email)=lower(btrim(p_data->>'email')))) then
    raise exception 'ML_PRIMARY_OWNER';
  end if;
end;
$$;

create or replace function public.ml_console_write(p_store uuid,p_action text,p_data jsonb)
returns uuid language plpgsql set search_path='' as $$
declare saved_store uuid;
begin
  if p_action='set_owner' then
    perform ml_private.select_store_owner(p_store,p_data->>'email');
    return p_store;
  end if;
  if p_action='grant_member' and p_data->>'role'='owner' then
    perform ml_private.select_store_owner(p_store,p_data->>'email');
    return p_store;
  end if;
  if p_action in ('grant_member','revoke_member') then
    perform ml_private.protect_store_owner(p_store,p_data);
  end if;
  saved_store:=ml_private.console_write(p_store,p_action,p_data);
  if p_action='identity' then
    if p_store is null then perform ml_private.select_store_owner(saved_store,p_data->>'owner_email'); end if;
    if p_data ? 'menu_closes_on' then
      perform ml_private.set_menu_closing_date(saved_store,nullif(p_data->>'menu_closes_on','')::date);
    end if;
  end if;
  return saved_store;
end;
$$;

revoke all on function ml_private.select_store_owner(uuid,text),ml_private.enable_cafe_staff(text,text),
  public.ml_enable_cafe_staff(text,text),ml_private.protect_store_owner(uuid,jsonb) from public,anon,authenticated;
grant execute on function ml_private.select_store_owner(uuid,text),ml_private.enable_cafe_staff(text,text),
  public.ml_enable_cafe_staff(text,text),ml_private.protect_store_owner(uuid,jsonb) to authenticated;

select pg_notify('pgrst','reload schema');
commit;
