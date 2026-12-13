-- No cap by default; reset at midnight in the cafe's Saudi time zone.
alter table public.cf_menu_products add column if not exists daily_limit integer
  check (daily_limit is null or daily_limit between 1 and 1000);
grant update (daily_limit) on public.cf_menu_products to authenticated;

create or replace function cf_order_private.enforce_daily_product_limit()
returns trigger language plpgsql security definer set search_path='' as $$
declare line record; allowed integer; used integer; start_at timestamptz;
begin
  if new.phone is null or new.status='cancelled' then return new; end if;
  start_at := ((now() at time zone 'Asia/Riyadh')::date::timestamp at time zone 'Asia/Riyadh');
  -- Serialize requests for one customer so two simultaneous carts cannot pass independently.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(tg_table_schema||':'||new.phone,0));
  for line in
    select item->>'product_id' as id, sum((item->>'quantity')::integer) as amount
    from pg_catalog.jsonb_array_elements(new.items) item group by item->>'product_id'
  loop
    execute pg_catalog.format('select daily_limit from %I.cf_menu_products where id=$1',tg_table_schema)
      into allowed using line.id::uuid;
    if allowed is null then continue; end if;
    execute pg_catalog.format($q$
      select coalesce(sum((item->>'quantity')::integer),0)
      from %I.cf_orders o cross join lateral pg_catalog.jsonb_array_elements(o.items) item
      where o.phone=$1 and o.status<>'cancelled' and o.created_at >= $2
        and item->>'product_id'=$3
    $q$,tg_table_schema) into used using new.phone,start_at,line.id;
    if used+line.amount>allowed then
      raise exception 'CF_DAILY_PRODUCT_LIMIT' using detail=pg_catalog.format('product=%s; remaining=%s',line.id,greatest(allowed-used,0));
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function cf_order_private.enforce_daily_product_limit() from public,anon,authenticated;
drop trigger if exists cf_daily_product_limit on public.cf_orders;
create trigger cf_daily_product_limit before insert on public.cf_orders
for each row execute function cf_order_private.enforce_daily_product_limit();

-- Existing isolated cafes were cloned before this field and trigger existed.
do $$ declare backend record; begin
  for backend in select menu_schema::text as front,internal_schema::text as back from ml_private.menu_backends loop
    execute format('alter table %I.cf_menu_products add column if not exists daily_limit integer check (daily_limit is null or daily_limit between 1 and 1000)',backend.front);
    execute format('grant update (daily_limit) on %I.cf_menu_products to authenticated',backend.front);
    execute replace(replace(pg_get_functiondef('cf_order_private.enforce_daily_product_limit()'::regprocedure),
      'cf_order_private.',format('%I.',backend.back)),'public.cf_',format('%I.cf_',backend.front));
    execute format('drop trigger if exists cf_daily_product_limit on %I.cf_orders',backend.front);
    execute format('create trigger cf_daily_product_limit before insert on %I.cf_orders for each row execute function %I.enforce_daily_product_limit()',backend.front,backend.back);
  end loop;
end $$;
