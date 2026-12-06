begin;

alter table public.cf_site_settings
  add column loyalty_enabled boolean not null default false,
  add column loyalty_halalas_per_100 integer not null default 300
    check (loyalty_halalas_per_100 between 1 and 100000);
grant update (loyalty_enabled, loyalty_halalas_per_100) on public.cf_site_settings to authenticated;

alter table public.cf_orders
  add column loyalty_earned integer not null default 0 check (loyalty_earned >= 0),
  add column loyalty_spent bigint not null default 0 check (loyalty_spent >= 0),
  add column loyalty_discount_halalas integer not null default 0 check (loyalty_discount_halalas >= 0);

create index cf_orders_loyalty_phone on public.cf_orders(phone) where loyalty_earned > 0 or loyalty_spent > 0;

create function cf_order_private.loyalty_phone()
returns text language sql stable security definer set search_path='' as $$
  select '0' || right(u.phone, 9) from auth.users u
  where u.id=(select auth.uid()) and u.phone_confirmed_at is not null and u.phone ~ '^\+?9665[0-9]{8}$'
    and (select auth.jwt()->'amr') @> '[{"method":"otp"}]'::jsonb;
$$;

create function cf_order_private.loyalty_balance(p_phone text)
returns bigint language sql stable security invoker set search_path='' as $$
  select coalesce(sum(loyalty_earned::bigint-loyalty_spent),0)::bigint
  from public.cf_orders where phone=p_phone and (loyalty_earned > 0 or loyalty_spent > 0);
$$;

create function cf_order_private.loyalty_wallet()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare verified_phone text := cf_order_private.loyalty_phone();
begin
  if verified_phone is null then raise exception 'CF_LOYALTY_SIGN_IN'; end if;
  if not exists(select 1 from public.cf_site_settings where id and loyalty_enabled) then
    raise exception 'CF_LOYALTY_DISABLED';
  end if;
  return jsonb_build_object('phone',verified_phone,'balance',cf_order_private.loyalty_balance(verified_phone));
end; $$;

create function cf_order_private.award_loyalty(p_number bigint)
returns integer language plpgsql security definer set search_path='' as $$
declare saved public.cf_orders%rowtype; award integer;
begin
  perform cf_order_private.require_staff();
  perform 1 from public.cf_site_settings where id and loyalty_enabled for share;
  if not found then raise exception 'CF_LOYALTY_DISABLED'; end if;
  select * into saved from public.cf_orders where number=p_number for update;
  if not found or saved.status<>'delivered' or saved.phone is null or saved.total_halalas<10 then
    raise exception 'CF_LOYALTY_INELIGIBLE';
  end if;
  if saved.loyalty_earned > 0 then return saved.loyalty_earned; end if;
  perform pg_advisory_xact_lock(hashtextextended(saved.phone,19));
  award := saved.total_halalas / 10;
  update public.cf_orders set loyalty_earned=award where number=p_number;
  return award;
end; $$;

create function cf_order_private.redeem_loyalty(
  p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,
  p_items jsonb,p_total_halalas integer,p_name text,p_lines integer[],p_rate integer
) returns jsonb language plpgsql security definer set search_path='' as $$
declare verified_phone text := cf_order_private.loyalty_phone();
  rate integer; saved public.cf_orders%rowtype; placed jsonb; discount bigint; spent bigint;
begin
  if verified_phone is null or verified_phone is distinct from p_phone then
    raise exception 'CF_LOYALTY_SIGN_IN';
  end if;
  if p_request_id is null or coalesce(cardinality(p_lines),0) not between 1 and 30 then
    raise exception 'CF_ORDER_ITEMS';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,17));
  select * into saved from public.cf_orders where request_id=p_request_id;
  if found then
    if saved.phone is distinct from verified_phone or saved.loyalty_spent=0 then raise exception 'CF_ORDER_DETAILS'; end if;
    return jsonb_build_object('number',saved.number,'token',saved.tracking_token);
  end if;
  select loyalty_halalas_per_100 into rate from public.cf_site_settings where id and loyalty_enabled for share;
  if not found then raise exception 'CF_LOYALTY_DISABLED'; end if;
  if rate is distinct from p_rate then raise exception 'CF_LOYALTY_RATE_CHANGED'; end if;

  -- The existing order path locks the customer's phone and validates the current menu and prices.
  placed := cf_order_private.place_named_order(p_request_id,p_mode,p_phone,p_plate,p_car_model,p_items,p_total_halalas,p_name);
  select * into strict saved from public.cf_orders where request_id=p_request_id;
  if exists(select 1 from unnest(p_lines) as n where n is null or n<1 or n>jsonb_array_length(saved.items))
    or cardinality(p_lines)<>(select count(distinct n) from unnest(p_lines) as n) then
    raise exception 'CF_ORDER_ITEMS';
  end if;
  select sum(amount),sum((amount*100 + rate - 1) / rate) into discount,spent
    from (select (item->>'unit_halalas')::bigint*(item->>'quantity')::integer as amount
      from jsonb_array_elements(saved.items) with ordinality as line(item,position) where position=any(p_lines)) selected;
  if discount<=0 then raise exception 'CF_ORDER_ITEMS'; end if;
  -- Read after the phone lock to serialize simultaneous redemptions and awards.
  if cf_order_private.loyalty_balance(verified_phone)<spent then raise exception 'CF_LOYALTY_INSUFFICIENT'; end if;
  update public.cf_orders set total_halalas=saved.total_halalas-discount::integer,
    loyalty_spent=spent, loyalty_discount_halalas=discount::integer where number=saved.number;
  return placed;
end; $$;

create function public.cf_loyalty_wallet()
returns jsonb language sql stable security invoker set search_path='' as $$
  select cf_order_private.loyalty_wallet();
$$;
create function public.cf_award_loyalty(p_number bigint)
returns integer language sql security invoker set search_path='' as $$
  select cf_order_private.award_loyalty(p_number);
$$;
create function public.cf_redeem_loyalty(
  p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,
  p_items jsonb,p_total_halalas integer,p_name text,p_lines integer[],p_rate integer
) returns jsonb language sql security invoker set search_path='' as $$
  select cf_order_private.redeem_loyalty(p_request_id,p_mode,p_phone,p_plate,p_car_model,p_items,p_total_halalas,p_name,p_lines,p_rate);
$$;

revoke all on function cf_order_private.loyalty_phone(), cf_order_private.loyalty_balance(text),
  cf_order_private.loyalty_wallet(), cf_order_private.award_loyalty(bigint),
  cf_order_private.redeem_loyalty(uuid,text,text,text,text,jsonb,integer,text,integer[],integer),
  public.cf_loyalty_wallet(), public.cf_award_loyalty(bigint),
  public.cf_redeem_loyalty(uuid,text,text,text,text,jsonb,integer,text,integer[],integer)
  from public, anon, authenticated;
grant execute on function cf_order_private.loyalty_wallet(), cf_order_private.award_loyalty(bigint),
  cf_order_private.redeem_loyalty(uuid,text,text,text,text,jsonb,integer,text,integer[],integer),
  public.cf_loyalty_wallet(), public.cf_award_loyalty(bigint),
  public.cf_redeem_loyalty(uuid,text,text,text,text,jsonb,integer,text,integer[],integer) to authenticated;
commit;
