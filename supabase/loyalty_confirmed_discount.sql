begin;

alter table public.cf_orders
  add column loyalty_requested_points bigint not null default 0 check (loyalty_requested_points >= 0),
  add column loyalty_requested_discount_halalas integer not null default 0 check (loyalty_requested_discount_halalas >= 0),
  add column loyalty_request_verified boolean not null default false,
  add constraint cf_loyalty_request_amounts check (
    (loyalty_requested_points > 0) = (loyalty_requested_discount_halalas > 0)
    and (not loyalty_request_verified or loyalty_requested_points > 0)
  );

create function cf_order_private.stage_loyalty_discount(p_number bigint,p_discount integer,p_rate integer,p_verified boolean)
returns void language sql security invoker set search_path='' as $$
  update public.cf_orders set loyalty_requested_discount_halalas=p_discount,
    loyalty_requested_points=(p_discount::bigint*100+p_rate-1)/p_rate,
    loyalty_request_verified=p_verified
  where number=p_number;
$$;

create function cf_order_private.place_order_with_loyalty_request(
  p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,
  p_items jsonb,p_total_halalas integer,p_name text,p_source text,p_discount_halalas integer,p_rate integer
) returns jsonb language plpgsql security definer set search_path='' as $$
declare saved public.cf_orders%rowtype; placed jsonb; rate integer;
begin
  if p_request_id is null or p_phone is null or p_phone !~ '^05[0-9]{8}$'
      or nullif(btrim(p_name),'') is null or p_discount_halalas is null
      or p_total_halalas is null or p_discount_halalas not between 1 and p_total_halalas then
    raise exception 'CF_ORDER_DETAILS';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,17));
  select * into saved from public.cf_orders where request_id=p_request_id;
  if found then
    if saved.phone is distinct from p_phone or saved.source<>'web'
      or saved.loyalty_requested_discount_halalas<>p_discount_halalas
      or saved.customer_name is distinct from btrim(p_name)
      or saved.total_halalas::bigint+saved.loyalty_discount_halalas<>p_total_halalas
      then raise exception 'CF_ORDER_DETAILS'; end if;
    return jsonb_build_object('number',saved.number,'token',saved.tracking_token);
  end if;

  select loyalty_halalas_per_100 into rate from public.cf_site_settings where id and loyalty_enabled for share;
  if not found then raise exception 'CF_LOYALTY_DISABLED'; end if;
  if rate is distinct from p_rate then raise exception 'CF_LOYALTY_RATE_CHANGED'; end if;

  placed := cf_order_private.place_menu_order(p_request_id,p_mode,p_phone,p_plate,p_car_model,p_items,p_total_halalas,p_name,p_source);
  perform cf_order_private.stage_loyalty_discount((placed->>'number')::bigint,p_discount_halalas,rate,false);
  return placed;
end; $$;

create function public.cf_place_order_with_loyalty_request(
  p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,
  p_items jsonb,p_total_halalas integer,p_name text,p_source text,p_discount_halalas integer,p_rate integer
) returns jsonb language sql security invoker set search_path='' as $$
  select cf_order_private.place_order_with_loyalty_request(
    p_request_id,p_mode,p_phone,p_plate,p_car_model,p_items,p_total_halalas,p_name,p_source,p_discount_halalas,p_rate);
$$;

-- Older clients that request a discount by item use the same pending workflow.
create or replace function cf_order_private.redeem_loyalty(
  p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,
  p_items jsonb,p_total_halalas integer,p_name text,p_lines integer[],p_rate integer
) returns jsonb language plpgsql security definer set search_path='' as $$
declare verified_phone text := cf_order_private.loyalty_phone();
  rate integer; saved public.cf_orders%rowtype; placed jsonb; discount bigint;
begin
  if verified_phone is null or verified_phone is distinct from p_phone then raise exception 'CF_LOYALTY_SIGN_IN'; end if;
  if p_request_id is null or coalesce(cardinality(p_lines),0) not between 1 and 30 then raise exception 'CF_ORDER_ITEMS'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,17));
  select * into saved from public.cf_orders where request_id=p_request_id;
  if found then
    if saved.phone is distinct from verified_phone or (saved.loyalty_spent=0 and not saved.loyalty_request_verified)
      then raise exception 'CF_ORDER_DETAILS'; end if;
    return jsonb_build_object('number',saved.number,'token',saved.tracking_token);
  end if;
  select loyalty_halalas_per_100 into rate from public.cf_site_settings where id and loyalty_enabled for share;
  if not found then raise exception 'CF_LOYALTY_DISABLED'; end if;
  if rate is distinct from p_rate then raise exception 'CF_LOYALTY_RATE_CHANGED'; end if;
  placed := cf_order_private.place_named_order(p_request_id,p_mode,p_phone,p_plate,p_car_model,p_items,p_total_halalas,p_name);
  select * into strict saved from public.cf_orders where request_id=p_request_id;
  if exists(select 1 from unnest(p_lines) as n where n is null or n<1 or n>jsonb_array_length(saved.items))
    or cardinality(p_lines)<>(select count(distinct n) from unnest(p_lines) as n) then raise exception 'CF_ORDER_ITEMS'; end if;
  select sum(coalesce((item->>'line_halalas')::bigint,(item->>'unit_halalas')::bigint*(item->>'quantity')::integer))
    into discount from jsonb_array_elements(saved.items) with ordinality as line(item,position) where position=any(p_lines);
  discount := least(discount, floor(cf_order_private.loyalty_balance(verified_phone)::numeric*rate/100)::bigint);
  if discount<=0 then raise exception 'CF_LOYALTY_INSUFFICIENT'; end if;
  perform cf_order_private.stage_loyalty_discount(saved.number,discount::integer,rate,true);
  return placed;
end; $$;

create or replace function cf_order_private.advance(p_number bigint,p_status text,p_version integer)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform cf_order_private.require_staff();
  update public.cf_orders set status=case p_status when 'new' then 'preparing' when 'preparing' then 'delivered' end
    where number=p_number and status=p_status and version=p_version and p_status in ('new','preparing')
      and (p_status='new' or loyalty_requested_points=0);
  if not found then
    if p_status='preparing' and exists(select 1 from public.cf_orders
      where number=p_number and status=p_status and version=p_version and loyalty_requested_points>0)
      then raise exception 'CF_LOYALTY_DECISION'; end if;
    raise exception 'CF_ORDER_CONFLICT';
  end if;
end; $$;

create function cf_order_private.complete_order_with_loyalty(p_number bigint,p_version integer,p_apply_points boolean)
returns integer language plpgsql security definer set search_path='' as $$
declare saved public.cf_orders%rowtype; discount integer := 0; spent bigint := 0;
begin
  perform cf_order_private.require_staff();
  if p_apply_points is null then raise exception 'CF_LOYALTY_DECISION'; end if;
  if p_apply_points then
    perform 1 from public.cf_site_settings where id and loyalty_enabled for share;
    if not found then raise exception 'CF_LOYALTY_DISABLED'; end if;
  end if;
  select * into saved from public.cf_orders where number=p_number and status='preparing' and version=p_version for update;
  if not found then raise exception 'CF_ORDER_CONFLICT'; end if;
  if saved.loyalty_requested_points=0 then raise exception 'CF_LOYALTY_DECISION'; end if;
  if p_apply_points then
    if saved.phone is null or (not saved.loyalty_request_verified and not exists (
      select 1 from public.cf_customers where phone=saved.phone
        and nullif(loyalty_lookup_name,'')=cf_order_private.loyalty_normalize_name(saved.customer_name)
    )) then raise exception 'CF_LOYALTY_NAME'; end if;
    perform pg_advisory_xact_lock(hashtextextended(saved.phone,19));
    if cf_order_private.loyalty_balance(saved.phone)<saved.loyalty_requested_points then
      raise exception 'CF_LOYALTY_INSUFFICIENT';
    end if;
    discount := saved.loyalty_requested_discount_halalas;
    spent := saved.loyalty_requested_points;
    if discount>saved.total_halalas then raise exception 'CF_ORDER_CONFLICT'; end if;
  end if;
  update public.cf_orders set status='delivered', total_halalas=saved.total_halalas-discount,
    loyalty_spent=spent, loyalty_discount_halalas=discount where number=p_number;
  return saved.total_halalas-discount;
end; $$;

create function public.cf_complete_order_with_loyalty(p_number bigint,p_version integer,p_apply_points boolean)
returns integer language sql security invoker set search_path='' as $$
  select cf_order_private.complete_order_with_loyalty(p_number,p_version,p_apply_points);
$$;

revoke all on function cf_order_private.stage_loyalty_discount(bigint,integer,integer,boolean)
  from public,anon,authenticated;
revoke all on function cf_order_private.place_order_with_loyalty_request(uuid,text,text,text,text,jsonb,integer,text,text,integer,integer),
  public.cf_place_order_with_loyalty_request(uuid,text,text,text,text,jsonb,integer,text,text,integer,integer)
  from public,anon,authenticated;
grant execute on function cf_order_private.place_order_with_loyalty_request(uuid,text,text,text,text,jsonb,integer,text,text,integer,integer),
  public.cf_place_order_with_loyalty_request(uuid,text,text,text,text,jsonb,integer,text,text,integer,integer)
  to anon,authenticated;
revoke all on function cf_order_private.complete_order_with_loyalty(bigint,integer,boolean),
  public.cf_complete_order_with_loyalty(bigint,integer,boolean) from public,anon,authenticated;
grant execute on function cf_order_private.complete_order_with_loyalty(bigint,integer,boolean),
  public.cf_complete_order_with_loyalty(bigint,integer,boolean) to authenticated;

commit;
