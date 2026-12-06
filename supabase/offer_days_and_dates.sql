begin;

alter table public.cf_menu_products
  add column offer_days smallint[],
  add column offer_from date,
  add column offer_through date,
  add constraint cf_offer_calendar_valid check (
    (offer_days is null or (
      cardinality(offer_days) between 1 and 7 and array_position(offer_days,null) is null
      and offer_days <@ array[1,2,3,4,5,6,7]::smallint[]
    )) and (offer_from is null or offer_through is null or offer_from <= offer_through)
    and (offer_price is not null or (offer_days is null and offer_from is null and offer_through is null))
  );

create or replace function cf_order_private.menu_effective_price(p_product public.cf_menu_products, p_at timestamptz)
returns numeric language sql stable security invoker set search_path='' as $$
  with local as (select p_at at time zone 'Asia/Riyadh' as ts), slot as (
    select ts::time as hour,
      case when p_product.offer_start > p_product.offer_end and ts::time < p_product.offer_end
        then ts::date - 1 else ts::date end as offer_day
    from local
  )
  select case when p_product.offer_price is not null
    and (p_product.offer_days is null or extract(isodow from offer_day)::smallint = any(p_product.offer_days))
    and (p_product.offer_from is null or offer_day >= p_product.offer_from)
    and (p_product.offer_through is null or offer_day <= p_product.offer_through)
    and (p_product.offer_start is null or case when p_product.offer_start < p_product.offer_end
      then hour >= p_product.offer_start and hour < p_product.offer_end
      else hour >= p_product.offer_start or hour < p_product.offer_end end)
  then p_product.offer_price else p_product.price end
  from slot;
$$;

create or replace function cf_order_private.audit_menu_change()
returns trigger language plpgsql security definer set search_path='' as $$
declare before_row jsonb; after_row jsonb; diff jsonb; label text; category text;
begin
  before_row := coalesce(to_jsonb(old),'{}'::jsonb);
  after_row := coalesce(to_jsonb(new),'{}'::jsonb);
  select jsonb_object_agg(k,jsonb_build_object('from',before_row->k,'to',after_row->k)) into diff
  from jsonb_object_keys(before_row || after_row) as t(k)
  where k in ('name','price','offer_price','offer_start','offer_end','offer_days','offer_from','offer_through','sold_out_until',
    'note','image','category_id','position','visible','option_group_ids','mode','required','min_select','max_select','choices')
    and (before_row->k is distinct from after_row->k);
  if diff is not null then
    label := coalesce(after_row->>'name',before_row->>'name','');
    if tg_table_name='cf_menu_products' then
      select name into category from public.cf_menu_categories
      where id=coalesce(after_row->>'category_id',before_row->>'category_id');
      if category is not null then label := label || ' · ' || category; end if;
    end if;
    insert into cf_order_private.menu_audit(entity,label,action,actor,changes)
    values(tg_table_name,label,tg_op,
      (select email from auth.users where id=(select auth.uid())),diff);
  end if;
  return null;
end; $$;

commit;
