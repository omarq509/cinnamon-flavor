begin;

alter table public.ml_stores add column if not exists menu_closes_on date;

create function ml_private.menu_date_has_passed(p_close_on date)
returns boolean
language sql stable set search_path = ''
as $$
  select coalesce(p_close_on <= (statement_timestamp() at time zone 'Asia/Riyadh')::date, false);
$$;

create function ml_private.set_menu_closing_date(p_store uuid,p_close_on date)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not ml_private.is_platform_admin() then
    raise insufficient_privilege using message='ML_FORBIDDEN';
  end if;
  if p_close_on is not null and not isfinite(p_close_on) then
    raise check_violation using message='ML_INVALID_CLOSE_DATE';
  end if;
  update public.ml_stores
    set menu_closes_on=p_close_on
    where id=p_store and cinnamon_settings_id is null;
  if not found then raise check_violation using message='ML_CLOSING_UNAVAILABLE'; end if;
end;
$$;

create or replace function public.ml_console_write(p_store uuid,p_action text,p_data jsonb)
returns uuid
language plpgsql set search_path = ''
as $$
declare saved_store uuid;
begin
  saved_store := ml_private.console_write(p_store,p_action,p_data);
  if p_action='identity' and p_data ? 'menu_closes_on' then
    perform ml_private.set_menu_closing_date(saved_store,nullif(p_data->>'menu_closes_on','')::date);
  end if;
  return saved_store;
end;
$$;

create function ml_private.console_menu_closing_schedules()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_object_agg(s.id,jsonb_build_object(
    'date',s.menu_closes_on,'closed',ml_private.menu_date_has_passed(s.menu_closes_on)
  )),'{}'::jsonb)
  from public.ml_stores s
  where s.menu_closes_on is not null and s.cinnamon_settings_id is null
    and cardinality(ml_private.console_permissions(s.id))>0;
$$;

create or replace function public.ml_console_snapshot(p_from date,p_to date)
returns jsonb
language sql stable set search_path = ''
as $$
  select ml_private.console_snapshot(p_from,p_to) || jsonb_build_object(
    'web_stores',ml_private.console_web_store_ids(),'domain_jobs',ml_private.console_menu_domain_jobs(),
    'closing_schedules',ml_private.console_menu_closing_schedules());
$$;

create or replace function ml_private.menu_runtime(p_slug text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('slug',s.slug,'name',s.name,'schema',b.menu_schema,
    'imageBucket',b.image_bucket,'published',s.status='live',
    'closed',s.status='live' and ml_private.menu_date_has_passed(s.menu_closes_on))
  from public.ml_stores s join ml_private.menu_backends b on b.store_id=s.id
  where s.slug=p_slug and b.web_enabled;
$$;

create or replace function ml_private.public_menu(p_slug text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('name',s.name,'kind',s.kind,'appearance',
    case when (s.display_features->>'logo')::boolean then s.appearance else s.appearance-'logo' end,
    'contact',case when (s.display_features->>'contact')::boolean then s.contact else '' end,
    'catalog',case when s.display_features @> '{"prices":true,"notes":true,"options":true}' then s.catalog
      else coalesce((select jsonb_agg(
        item - array_remove(array[
          case when not (s.display_features->>'prices')::boolean then 'price' end,
          case when not (s.display_features->>'notes')::boolean then 'note' end,
          case when not (s.display_features->>'options')::boolean then 'options' end],null)
        order by pos) from jsonb_array_elements(s.catalog) with ordinality x(item,pos)),'[]'::jsonb) end,
    'public_url',case when s.cinnamon_settings_id is true then s.public_url end)
  from public.ml_stores s
  where s.slug=p_slug and (
    (s.status='live' and not ml_private.menu_date_has_passed(s.menu_closes_on))
    or ml_private.is_platform_admin() or ml_private.console_permissions(s.id) && array['catalog','branding']::text[]
  );
$$;

create or replace function ml_private.guard_menu_profile()
returns void
language plpgsql stable security definer set search_path = ''
as $$
declare
  headers jsonb := coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb;
  claims jsonb := coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb;
  request_path text := split_part(coalesce(current_setting('request.path',true),''),'?',1);
  profile text;
  tenant_status text;
  closed boolean;
  is_member boolean;
begin
  foreach profile in array array[headers->>'accept-profile',headers->>'content-profile'] loop
    if profile is null or profile !~ '^(ml_menu_[0-9]+|mlm_[a-f0-9]{32})$' then continue; end if;
    select s.status,ml_private.menu_date_has_passed(s.menu_closes_on) into tenant_status,closed
      from ml_private.menu_backends b join public.ml_stores s on s.id=b.store_id
      where b.menu_schema=profile and b.web_enabled;
    if not found then raise insufficient_privilege using message='ML_MENU_UNAVAILABLE'; end if;
    if closed and request_path in (
      '/rpc/cf_place_order','/rpc/cf_place_menu_order','/rpc/cf_place_named_order',
      '/rpc/cf_place_order_with_loyalty_request','/rpc/cf_place_premium_menu_order'
    ) then
      raise insufficient_privilege using message='ML_MENU_CLOSED';
    end if;
    if claims->>'role'='service_role' or (tenant_status='live' and (not closed or request_path='/rpc/cf_track_order')) then continue; end if;
    if auth.uid() is null then
      raise insufficient_privilege using message=case when closed then 'ML_MENU_CLOSED' else 'ML_MENU_UNAVAILABLE' end;
    end if;
    execute format('select exists (select 1 from %1$I.cf_menu_owners where user_id=$1)
                         or exists (select 1 from %1$I.cf_menu_staff where user_id=$1)',profile)
      into is_member using auth.uid();
    if not is_member then
      raise insufficient_privilege using message=case when closed then 'ML_MENU_CLOSED' else 'ML_MENU_UNAVAILABLE' end;
    end if;
  end loop;
end;
$$;

revoke all on function ml_private.menu_date_has_passed(date),ml_private.set_menu_closing_date(uuid,date),
  ml_private.console_menu_closing_schedules() from public,anon,authenticated;
grant execute on function ml_private.set_menu_closing_date(uuid,date),ml_private.console_menu_closing_schedules() to authenticated;

select pg_notify('pgrst','reload schema');
commit;
