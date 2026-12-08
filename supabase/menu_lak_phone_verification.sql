begin;

create function ml_private.sms_origin_store(p_slug text)
returns uuid
language plpgsql stable security definer
set search_path = ''
as $$
declare
  store_id uuid;
  menu_schema text;
  verification_available boolean;
begin
  select s.id, case when s.cinnamon_settings_id is true then 'public' else b.menu_schema::text end
    into store_id, menu_schema
    from public.ml_stores s
    left join ml_private.menu_backends b on b.store_id=s.id
    where s.slug=p_slug and s.status='live' and not ml_private.menu_date_has_passed(s.menu_closes_on)
      and (s.cinnamon_settings_id is true or b.web_enabled);
  if menu_schema is null then return null; end if;
  execute format('select (ordering_enabled and checkout_phone_verification_enabled)
                         or (loyalty_enabled and loyalty_self_service_enabled)
                    from %I.cf_site_settings where id',menu_schema)
    into verification_available;
  if verification_available then return store_id; end if;
  return null;
end;
$$;

create function public.ml_sms_origin_store(p_slug text)
returns uuid
language sql stable
set search_path = ''
as $$ select ml_private.sms_origin_store(p_slug); $$;

create function public.ml_count_sent_phone_code(p_store uuid)
returns void
language sql
set search_path = ''
as $$
  insert into public.ml_sms_daily as counter(store_id,usage_date,used)
  select id,(statement_timestamp() at time zone 'Asia/Riyadh')::date,1
    from public.ml_stores where id=p_store
  on conflict (store_id,usage_date) do update
    set used=least(counter.used + 1,1000000),updated_at=statement_timestamp();
$$;

revoke all on function ml_private.sms_origin_store(text),public.ml_sms_origin_store(text),
  public.ml_count_sent_phone_code(uuid) from public,anon,authenticated;
grant usage on schema ml_private to service_role;
grant execute on function ml_private.sms_origin_store(text),public.ml_sms_origin_store(text),
  public.ml_count_sent_phone_code(uuid) to service_role;

select pg_notify('pgrst','reload schema');
commit;
