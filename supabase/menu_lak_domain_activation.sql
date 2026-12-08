begin;

alter table ml_private.menu_backends
  add column if not exists domain_attempt uuid,
  add column if not exists domain_started_at timestamptz,
  add column if not exists domain_error text;

create function ml_private.begin_menu_domain(p_store uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  store_record record;
  attempt uuid;
begin
  if not ml_private.is_platform_admin() then
    raise insufficient_privilege using message = 'ML_FORBIDDEN';
  end if;

  select s.slug, s.status, b.web_enabled, b.domain_attempt, b.domain_started_at
    into store_record
    from public.ml_stores s join ml_private.menu_backends b on b.store_id=s.id
    where s.id=p_store and s.cinnamon_settings_id is null
      and b.menu_schema::text ~ '^(ml_menu_[0-9]+|mlm_[a-f0-9]{32})$'
    for update of s,b;

  if not found then raise no_data_found using message = 'ML_DOMAIN_STORE'; end if;
  if store_record.web_enabled then return jsonb_build_object('state','ready'); end if;
  if store_record.status <> 'draft' then raise check_violation using message = 'ML_DOMAIN_DRAFT'; end if;
  if store_record.slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     or char_length(store_record.slug)>63
     or store_record.slug in ('admin','www','cinnamon-flavor') then
    raise check_violation using message = 'ML_DOMAIN_SLUG';
  end if;
  if store_record.domain_attempt is not null
     and store_record.domain_started_at > clock_timestamp() - interval '60 seconds' then
    return jsonb_build_object('state','working');
  end if;

  attempt := gen_random_uuid();
  update ml_private.menu_backends
    set domain_attempt=attempt, domain_started_at=clock_timestamp(), domain_error=null
    where store_id=p_store;
  return jsonb_build_object('state','working','attempt',attempt,'slug',store_record.slug);
end;
$$;

create function ml_private.finish_menu_domain(p_store uuid,p_attempt uuid,p_error text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare store_record record;
begin
  if not ml_private.is_platform_admin() then
    raise insufficient_privilege using message = 'ML_FORBIDDEN';
  end if;
  if p_error is not null and p_error not in ('ML_DOMAIN_CONFLICT','ML_DOMAIN_PENDING','ML_DOMAIN_FAILED','ML_DOMAIN_CONFIG') then
    raise check_violation using message = 'ML_DOMAIN_INVALID_RESULT';
  end if;

  select s.status, b.domain_attempt into store_record
    from public.ml_stores s join ml_private.menu_backends b on b.store_id=s.id
    where s.id=p_store and s.cinnamon_settings_id is null
    for update of s,b;
  if not found or store_record.domain_attempt is distinct from p_attempt or p_attempt is null then
    return false;
  end if;

  if store_record.status <> 'draft' then
    p_error := 'ML_DOMAIN_DRAFT';
  end if;

  if p_error is null then
    update ml_private.menu_backends
      set web_enabled=true, domain_attempt=null, domain_started_at=null, domain_error=null
      where store_id=p_store;
  else
    update ml_private.menu_backends
      set domain_attempt=null, domain_started_at=null, domain_error=p_error
      where store_id=p_store;
  end if;
  return p_error is null;
end;
$$;

create function ml_private.console_menu_domain_jobs()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(b.store_id,jsonb_build_object(
    'state',case
      when b.domain_attempt is not null and b.domain_started_at>now() - interval '60 seconds' then 'working'
      when b.domain_error is not null or b.domain_attempt is not null then 'failed'
      else 'pending' end,
    'error',coalesce(b.domain_error,case
      when b.domain_attempt is not null and b.domain_started_at<=now() - interval '60 seconds'
      then 'ML_DOMAIN_PENDING' end)
  )),'{}'::jsonb)
  from ml_private.menu_backends b join public.ml_stores s on s.id=b.store_id
  where ml_private.is_platform_admin() and s.cinnamon_settings_id is null and not b.web_enabled;
$$;

create function public.ml_begin_menu_domain(p_store uuid)
returns jsonb language sql set search_path = '' as $$
  select ml_private.begin_menu_domain(p_store);
$$;

create function public.ml_finish_menu_domain(p_store uuid,p_attempt uuid,p_error text)
returns boolean language sql set search_path = '' as $$
  select ml_private.finish_menu_domain(p_store,p_attempt,p_error);
$$;

revoke all on function ml_private.begin_menu_domain(uuid), ml_private.finish_menu_domain(uuid,uuid,text),
  ml_private.console_menu_domain_jobs(), public.ml_begin_menu_domain(uuid), public.ml_finish_menu_domain(uuid,uuid,text)
  from public,anon,authenticated;
grant execute on function ml_private.begin_menu_domain(uuid), ml_private.finish_menu_domain(uuid,uuid,text),
  ml_private.console_menu_domain_jobs(), public.ml_begin_menu_domain(uuid), public.ml_finish_menu_domain(uuid,uuid,text)
  to authenticated;

create or replace function public.ml_console_snapshot(p_from date,p_to date)
returns jsonb language sql stable set search_path = '' as $$
  select ml_private.console_snapshot(p_from,p_to) || jsonb_build_object(
    'web_stores',ml_private.console_web_store_ids(),'domain_jobs',ml_private.console_menu_domain_jobs());
$$;

select pg_notify('pgrst','reload schema');
commit;
