begin;

alter table public.cf_menu_products add column show_offer_remaining boolean not null default true;

create or replace function cf_order_private.audit_menu_change()
returns trigger language plpgsql security definer set search_path='' as $$
declare before_row jsonb; after_row jsonb; diff jsonb; label text; category text;
begin
  before_row := coalesce(to_jsonb(old),'{}'::jsonb);
  after_row := coalesce(to_jsonb(new),'{}'::jsonb);
  select jsonb_object_agg(k,jsonb_build_object('from',before_row->k,'to',after_row->k)) into diff
  from jsonb_object_keys(before_row || after_row) as t(k)
  where k in ('name','price','offer_price','offer_start','offer_end','offer_days','offer_from','offer_through','offer_limit','show_offer_remaining','sold_out_until',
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
