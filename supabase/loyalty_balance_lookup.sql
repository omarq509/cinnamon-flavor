begin;

alter table public.cf_customers add column loyalty_lookup_name text;
alter table public.cf_orders add column customer_name text;

create function cf_order_private.loyalty_normalize_name(p_name text)
returns text language sql immutable security invoker set search_path='' as $$
  select lower(btrim(regexp_replace(regexp_replace(p_name, '[ـً-ْٰ]', '', 'g'), '[[:space:]]+', ' ', 'g')));
$$;

-- Keep a lookup name separate from the latest name submitted on online orders.
update public.cf_customers c set loyalty_lookup_name=cf_order_private.loyalty_normalize_name(c.name)
where c.name is not null and exists (
  select 1 from public.cf_orders o where o.phone=c.phone and o.status='delivered'
);

create or replace function cf_order_private.place_named_order(
  p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,
  p_items jsonb,p_total_halalas integer,p_name text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  submitted_name text := nullif(regexp_replace(p_name,'^[[:space:]]+|[[:space:]]+$','','g'),'');
  is_replay boolean;
  placed jsonb;
begin
  if char_length(submitted_name)>80 then raise exception 'CF_ORDER_DETAILS'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,17));
  select exists(select 1 from public.cf_orders where request_id=p_request_id) into is_replay;
  placed := cf_order_private.place(p_request_id,p_mode,p_phone,p_plate,p_car_model,p_items,p_total_halalas);
  if submitted_name is not null and not is_replay then
    insert into public.cf_customers(phone,name) values(p_phone,submitted_name)
    on conflict (phone) do update set name=excluded.name;
    update public.cf_orders set customer_name=submitted_name where request_id=p_request_id;
  end if;
  return placed;
end; $$;

create function cf_order_private.set_loyalty_lookup_name()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.cf_customers(phone,loyalty_lookup_name)
  values(new.phone,cf_order_private.loyalty_normalize_name(new.customer_name))
  on conflict (phone) do update set loyalty_lookup_name=excluded.loyalty_lookup_name
    where nullif(public.cf_customers.loyalty_lookup_name,'') is null;
  return new;
end; $$;

create trigger cf_loyalty_lookup_name_on_delivery after update of status on public.cf_orders
for each row when (old.status is distinct from new.status and new.status='delivered'
  and new.phone is not null and new.customer_name is not null)
execute function cf_order_private.set_loyalty_lookup_name();

create table cf_order_private.loyalty_lookup_limits (
  phone text primary key references public.cf_customers(phone) on delete cascade,
  failures integer not null,
  reset_at timestamptz not null
);
alter table cf_order_private.loyalty_lookup_limits enable row level security;

create function cf_order_private.lookup_loyalty_balance(p_phone text,p_name text)
returns bigint language plpgsql security definer set search_path='' as $$
declare expected_name text;
begin
  if p_phone is null or p_phone !~ '^05[0-9]{8}$' or p_name is null
     or char_length(p_name) not between 1 and 80 then return null; end if;
  if not exists(select 1 from public.cf_site_settings where id and loyalty_enabled) then return null; end if;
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

create function public.cf_lookup_loyalty_balance(p_phone text,p_name text)
returns bigint language sql security invoker set search_path='' as $$
  select cf_order_private.lookup_loyalty_balance(p_phone,p_name);
$$;

revoke all on function cf_order_private.loyalty_normalize_name(text),cf_order_private.set_loyalty_lookup_name(),
  cf_order_private.lookup_loyalty_balance(text,text),public.cf_lookup_loyalty_balance(text,text) from public,anon,authenticated;
grant execute on function cf_order_private.lookup_loyalty_balance(text,text),public.cf_lookup_loyalty_balance(text,text)
  to anon,authenticated;
commit;
