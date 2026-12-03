-- Apply after cashier.sql.
begin;

create table public.cf_cashier_shifts (
  id uuid primary key,
  cashier_user_id uuid not null,
  cashier_label text not null,
  opened_at timestamptz not null default now(),
  opening_cash_halalas bigint not null check (opening_cash_halalas between 0 and 2147483647),
  closed_at timestamptz,
  counted_cash_halalas bigint check (counted_cash_halalas between 0 and 2147483647),
  cash_sales_halalas bigint check (cash_sales_halalas >= 0),
  card_sales_halalas bigint check (card_sales_halalas >= 0),
  sale_count bigint check (sale_count >= 0),
  check (
    (closed_at is null and counted_cash_halalas is null and cash_sales_halalas is null
      and card_sales_halalas is null and sale_count is null)
    or (closed_at is not null and closed_at >= opened_at and counted_cash_halalas is not null
      and cash_sales_halalas is not null and card_sales_halalas is not null and sale_count is not null)
  )
);
create unique index cf_cashier_one_open_shift on public.cf_cashier_shifts(cashier_user_id) where closed_at is null;
create index cf_cashier_shift_history on public.cf_cashier_shifts(closed_at desc) where closed_at is not null;

alter table public.cf_cashier_shifts enable row level security;
revoke all on public.cf_cashier_shifts from public,anon,authenticated;
grant select on public.cf_cashier_shifts to authenticated;
create policy cf_cashier_shift_read on public.cf_cashier_shifts for select to authenticated using (
  exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid()))
  or (cashier_user_id=(select auth.uid()) and exists(select 1 from public.cf_menu_staff where user_id=(select auth.uid())))
);

alter table public.cf_orders add column cashier_shift_id uuid references public.cf_cashier_shifts(id),
  add constraint cf_order_shift_source check (cashier_shift_id is null or source='cashier');
create index cf_orders_cashier_shift on public.cf_orders(cashier_shift_id) where cashier_shift_id is not null;

create function cf_order_private.cashier_shift_sales(p_shift_id uuid)
returns table(cash_sales_halalas bigint,card_sales_halalas bigint,sale_count bigint)
language sql stable set search_path='' as $$
  select coalesce(sum(total_halalas) filter(where payment_method='cash'),0),
         coalesce(sum(total_halalas) filter(where payment_method='card'),0),
         count(*)
  from public.cf_orders where cashier_shift_id=p_shift_id;
$$;
revoke all on function cf_order_private.cashier_shift_sales(uuid) from public,anon,authenticated;

create function public.cf_open_cashier_shift(p_shift_id uuid,p_opening_cash_halalas bigint)
returns uuid language plpgsql security definer set search_path='' as $$
declare cashier uuid:=auth.uid(); existing public.cf_cashier_shifts%rowtype; opened uuid;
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

  select id into opened from public.cf_cashier_shifts where cashier_user_id=cashier and closed_at is null;
  if found then raise exception 'CF_SHIFT_ALREADY_OPEN'; end if;

  insert into public.cf_cashier_shifts(id,cashier_user_id,cashier_label,opening_cash_halalas)
  values(p_shift_id,cashier,coalesce((select email from auth.users where id=cashier),'الكاشير'),p_opening_cash_halalas);
  return p_shift_id;
end; $$;

create function public.cf_close_cashier_shift(p_shift_id uuid,p_counted_cash_halalas bigint)
returns void language plpgsql security definer set search_path='' as $$
declare cashier uuid:=auth.uid(); shift public.cf_cashier_shifts%rowtype; sales record;
begin
  perform cf_order_private.require_staff();
  if p_counted_cash_halalas is null or p_counted_cash_halalas not between 0 and 2147483647
  then raise exception 'CF_SHIFT_AMOUNT'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(cashier::text,73));
  select * into shift from public.cf_cashier_shifts where id=p_shift_id and cashier_user_id=cashier for update;
  if not found then raise exception 'CF_SHIFT_REQUIRED'; end if;
  if shift.closed_at is not null then
    if shift.counted_cash_halalas=p_counted_cash_halalas then return; end if;
    raise exception 'CF_SHIFT_CLOSED';
  end if;

  select * into sales from cf_order_private.cashier_shift_sales(shift.id);
  update public.cf_cashier_shifts set closed_at=clock_timestamp(),
    counted_cash_halalas=p_counted_cash_halalas,
    cash_sales_halalas=sales.cash_sales_halalas,card_sales_halalas=sales.card_sales_halalas,sale_count=sales.sale_count
  where id=shift.id;
end; $$;

create function public.cf_cashier_shifts_status(p_history_page integer default 1)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare cashier uuid:=auth.uid(); owner boolean; active jsonb; history jsonb; history_count bigint;
begin
  perform cf_order_private.require_staff();
  if p_history_page is null or p_history_page < 1 then raise exception 'CF_SHIFT_CONFLICT'; end if;
  owner := exists(select 1 from public.cf_menu_owners where user_id=cashier);
  select to_jsonb(s) || to_jsonb(sales) into active
  from public.cf_cashier_shifts s cross join lateral cf_order_private.cashier_shift_sales(s.id) sales
  where s.cashier_user_id=cashier and s.closed_at is null;

  select coalesce(jsonb_agg(to_jsonb(recent) order by closed_at desc,id),'[]'::jsonb) into history
  from (select * from public.cf_cashier_shifts where closed_at is not null and (cashier_user_id=cashier or owner)
    order by closed_at desc,id limit 30 offset (p_history_page::bigint-1)*30) recent;
  select count(*) into history_count from public.cf_cashier_shifts
  where closed_at is not null and (cashier_user_id=cashier or owner);
  return jsonb_build_object('active',active,'history',history,'history_count',history_count);
end; $$;

-- Take a lock on the shift before a sale. Closing the shift takes the same lock.
create function cf_order_private.place_shift_cashier(
  p_request_id uuid,p_phone text,p_items jsonb,p_total_halalas integer,p_payment_method text,p_shift_id uuid
) returns bigint language plpgsql security definer set search_path='' as $$
declare shift public.cf_cashier_shifts%rowtype; existing public.cf_orders%rowtype; placed jsonb; order_number bigint;
begin
  perform cf_order_private.require_staff();
  select * into shift from public.cf_cashier_shifts
  where id=p_shift_id and cashier_user_id=(select auth.uid()) for update;
  if not found then raise exception 'CF_SHIFT_REQUIRED'; end if;

  -- Use the same request lock as record_order before testing an idempotent retry.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_request_id::text,17));
  select * into existing from public.cf_orders where request_id=p_request_id;
  if found then
    if existing.cashier_shift_id is distinct from shift.id then raise exception 'CF_ORDER_DETAILS'; end if;
  elsif shift.closed_at is not null then raise exception 'CF_SHIFT_CLOSED';
  end if;

  placed := cf_order_private.record_order(p_request_id,'table',p_phone,null,null,p_items,p_total_halalas,'cashier',p_payment_method);
  order_number := (placed->>'number')::bigint;
  update public.cf_orders set cashier_shift_id=shift.id where number=order_number and cashier_shift_id is null;
  return order_number;
end; $$;

create function public.cf_place_cashier_order(
  p_request_id uuid,p_phone text,p_items jsonb,p_total_halalas integer,p_payment_method text,p_shift_id uuid
) returns bigint language sql security invoker set search_path='' as $$
  select cf_order_private.place_shift_cashier(p_request_id,p_phone,p_items,p_total_halalas,p_payment_method,p_shift_id);
$$;

revoke all on function public.cf_open_cashier_shift(uuid,bigint) from public,anon,authenticated;
revoke all on function public.cf_close_cashier_shift(uuid,bigint) from public,anon,authenticated;
revoke all on function public.cf_cashier_shifts_status(integer) from public,anon,authenticated;
revoke all on function cf_order_private.place_shift_cashier(uuid,text,jsonb,integer,text,uuid) from public,anon,authenticated;
revoke all on function public.cf_place_cashier_order(uuid,text,jsonb,integer,text,uuid) from public,anon,authenticated;
grant execute on function public.cf_open_cashier_shift(uuid,bigint),public.cf_close_cashier_shift(uuid,bigint),
  public.cf_cashier_shifts_status(integer),cf_order_private.place_shift_cashier(uuid,text,jsonb,integer,text,uuid),
  public.cf_place_cashier_order(uuid,text,jsonb,integer,text,uuid) to authenticated;

commit;
