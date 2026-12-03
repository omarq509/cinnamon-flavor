-- Apply after cashier_shifts.sql and cashier_shifts_activate.sql.
begin;

alter table public.cf_site_settings add column cashier_shifts_enabled boolean not null default true;
grant update(cashier_shifts_enabled) on public.cf_site_settings to authenticated;

create or replace function public.cf_open_cashier_shift(p_shift_id uuid,p_opening_cash_halalas bigint)
returns uuid language plpgsql security definer set search_path='' as $$
declare cashier uuid:=auth.uid(); existing public.cf_cashier_shifts%rowtype; opened uuid; enabled boolean;
begin
  perform cf_order_private.require_staff();
  if p_shift_id is null or p_opening_cash_halalas is null or p_opening_cash_halalas not between 0 and 2147483647
  then raise exception 'CF_SHIFT_AMOUNT'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(cashier::text,73));
  select * into existing from public.cf_cashier_shifts where id=p_shift_id;
  if found then
    if existing.cashier_user_id<>cashier or existing.opening_cash_halalas<>p_opening_cash_halalas
    then raise exception 'CF_SHIFT_CONFLICT'; end if;
    return existing.id;
  end if;

  select cashier_shifts_enabled into enabled from public.cf_site_settings where id for share;
  if enabled is false then raise exception 'CF_SHIFT_DISABLED'; end if;

  select id into opened from public.cf_cashier_shifts where cashier_user_id=cashier and closed_at is null;
  if found then raise exception 'CF_SHIFT_ALREADY_OPEN'; end if;

  insert into public.cf_cashier_shifts(id,cashier_user_id,cashier_label,opening_cash_halalas)
  values(p_shift_id,cashier,coalesce((select email from auth.users where id=cashier),'الكاشير'),p_opening_cash_halalas);
  return p_shift_id;
end; $$;

create or replace function public.cf_cashier_shifts_status(p_history_page integer default 1)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare cashier uuid:=auth.uid(); owner boolean; active jsonb; history jsonb; history_count bigint; enabled boolean;
begin
  perform cf_order_private.require_staff();
  if p_history_page is null or p_history_page < 1 then raise exception 'CF_SHIFT_CONFLICT'; end if;
  select cashier_shifts_enabled into enabled from public.cf_site_settings where id;
  owner := exists(select 1 from public.cf_menu_owners where user_id=cashier);
  select to_jsonb(s) || to_jsonb(sales) into active
  from public.cf_cashier_shifts s cross join lateral cf_order_private.cashier_shift_sales(s.id) sales
  where s.cashier_user_id=cashier and s.closed_at is null;

  select coalesce(jsonb_agg(to_jsonb(recent) order by closed_at desc,id),'[]'::jsonb) into history
  from (select * from public.cf_cashier_shifts where closed_at is not null and (cashier_user_id=cashier or owner)
    order by closed_at desc,id limit 30 offset (p_history_page::bigint-1)*30) recent;
  select count(*) into history_count from public.cf_cashier_shifts
  where closed_at is not null and (cashier_user_id=cashier or owner);
  return jsonb_build_object('enabled',coalesce(enabled,true),'active',active,'history',history,'history_count',history_count);
end; $$;

create or replace function cf_order_private.place_shift_cashier(
  p_request_id uuid,p_phone text,p_items jsonb,p_total_halalas integer,p_payment_method text,p_shift_id uuid
) returns bigint language plpgsql security definer set search_path='' as $$
declare
  cashier uuid:=auth.uid(); shift public.cf_cashier_shifts%rowtype; existing public.cf_orders%rowtype;
  enabled boolean; replay boolean; target_shift uuid; placed jsonb; order_number bigint;
begin
  perform cf_order_private.require_staff();
  select cashier_shifts_enabled into enabled from public.cf_site_settings where id for share;

  -- Match record_order's request lock so retries keep their original shift and order number.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_request_id::text,17));
  select * into existing from public.cf_orders where request_id=p_request_id;
  replay := found;

  if replay then
    if p_shift_id is not null and p_shift_id is distinct from existing.cashier_shift_id
    then raise exception 'CF_ORDER_DETAILS'; end if;
    target_shift := existing.cashier_shift_id;
  else
    target_shift := p_shift_id;
  end if;

  if target_shift is not null then
    select * into shift from public.cf_cashier_shifts where id=target_shift and cashier_user_id=cashier for update;
    if not found then raise exception 'CF_SHIFT_REQUIRED'; end if;
    if shift.closed_at is not null and not replay then raise exception 'CF_SHIFT_CLOSED'; end if;
  elsif not replay then
    -- A shift already opened by this cashier continues tracking sales until it closes.
    select * into shift from public.cf_cashier_shifts where cashier_user_id=cashier and closed_at is null for update;
    if not found and enabled is distinct from false then raise exception 'CF_SHIFT_REQUIRED'; end if;
  end if;

  placed := cf_order_private.record_order(p_request_id,'table',p_phone,null,null,p_items,p_total_halalas,'cashier',p_payment_method);
  order_number := (placed->>'number')::bigint;
  if not replay and shift.id is not null then
    update public.cf_orders set cashier_shift_id=shift.id where number=order_number;
  end if;
  return order_number;
end; $$;

commit;
