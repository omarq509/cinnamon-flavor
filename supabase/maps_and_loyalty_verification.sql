begin;

alter table public.cf_site_settings
  add column if not exists google_maps_url varchar(2048);
grant update (google_maps_url) on public.cf_site_settings to authenticated;

-- When shopper verification is enabled, use only the authenticated wallet.
create or replace function cf_order_private.lookup_loyalty_balance(p_phone text,p_name text)
returns bigint language plpgsql security definer set search_path='' as $$
declare expected_name text;
begin
  if p_phone is null or p_phone !~ '^05[0-9]{8}$' or p_name is null
     or char_length(p_name) not between 1 and 80 then return null; end if;
  if not exists(select 1 from public.cf_site_settings where id and loyalty_enabled and not loyalty_self_service_enabled) then return null; end if;
  select nullif(loyalty_lookup_name,'') into expected_name from public.cf_customers where phone=p_phone;
  if expected_name is null then
    return case when cf_order_private.loyalty_balance(p_phone)=0 then 0 else null end;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_phone,41));
  if exists(select 1 from cf_order_private.loyalty_lookup_limits where phone=p_phone
    and reset_at>now() and failures>=8) then return null; end if;
  if expected_name=cf_order_private.loyalty_normalize_name(p_name) then
    delete from cf_order_private.loyalty_lookup_limits where phone=p_phone;
    return cf_order_private.loyalty_balance(p_phone);
  end if;
  insert into cf_order_private.loyalty_lookup_limits as limits(phone,failures,reset_at)
  values(p_phone,1,now()+interval '10 minutes')
  on conflict (phone) do update set
    failures=case when limits.reset_at<=now() then 1 else limits.failures+1 end,
    reset_at=case when limits.reset_at<=now() then excluded.reset_at else limits.reset_at end;
  return null;
end; $$;

create or replace function cf_order_private.stage_loyalty_discount(p_number bigint,p_discount integer,p_rate integer,p_verified boolean)
returns void language plpgsql security invoker set search_path='' as $$
declare
  verified boolean := p_verified;
begin
  if exists(select 1 from public.cf_site_settings where id and loyalty_self_service_enabled) then
    verified := exists(
      select 1 from public.cf_orders where number=p_number and phone=cf_order_private.loyalty_phone()
    );
    if not verified then raise exception 'CF_LOYALTY_SIGN_IN'; end if;
  end if;
  update public.cf_orders set loyalty_requested_discount_halalas=p_discount,
    loyalty_requested_points=(p_discount::bigint*100+p_rate-1)/p_rate,
    loyalty_request_verified=verified
  where number=p_number;
end; $$;

commit;
