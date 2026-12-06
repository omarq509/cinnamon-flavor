begin;

alter table public.cf_menu_products add column loyalty_points_per_riyal integer
  check (loyalty_points_per_riyal between 1 and 1000);
alter table public.cf_site_settings
  add column loyalty_points_per_riyal integer not null default 10 check (loyalty_points_per_riyal between 1 and 1000),
  add column loyalty_bonus_every integer not null default 1 check (loyalty_bonus_every in (1,3,4));
grant update(loyalty_points_per_riyal,loyalty_bonus_every) on public.cf_site_settings to authenticated;

alter table public.cf_orders
  add column loyalty_bonus_every integer not null default 1 check (loyalty_bonus_every in (1,3,4)),
  add column loyalty_bonus_key text;

create table cf_order_private.loyalty_bonus_progress (
  phone text not null,
  campaign text not null,
  completed bigint not null check (completed>0),
  primary key(phone,campaign)
);
alter table cf_order_private.loyalty_bonus_progress enable row level security;

create or replace function cf_order_private.snapshot_loyalty_bonus() returns trigger
language plpgsql security definer set search_path='' as $$
declare settings public.cf_site_settings%rowtype; active boolean;
begin
  select * into settings from public.cf_site_settings where id;
  active := settings.loyalty_enabled and (new.created_at at time zone 'Asia/Riyadh')::date
    between settings.loyalty_bonus_start and settings.loyalty_bonus_end;
  if active then
    new.loyalty_multiplier := settings.loyalty_bonus_multiplier;
    new.loyalty_bonus_every := settings.loyalty_bonus_every;
    if new.loyalty_bonus_every>1 then
      new.loyalty_bonus_key := concat_ws('/',settings.loyalty_bonus_start,settings.loyalty_bonus_end,
        new.loyalty_multiplier,new.loyalty_bonus_every);
    end if;
  end if;
  select coalesce(jsonb_agg(line || jsonb_build_object('loyalty_points_per_riyal',
    coalesce(p.loyalty_points_per_riyal,settings.loyalty_points_per_riyal,10)) order by entry.seq),'[]'::jsonb)
  into new.items
  from jsonb_array_elements(new.items) with ordinality entry(line,seq)
  left join public.cf_menu_products p on p.id::text=entry.line->>'product_id';
  return new;
end; $$;

create function cf_order_private.count_loyalty_bonus_delivery() returns trigger
language plpgsql security definer set search_path='' as $$
declare delivered_count bigint;
begin
  if new.status<>'delivered' or old.status='delivered' or new.loyalty_bonus_key is null or new.phone is null or new.total_halalas=0 then
    return new;
  end if;
  insert into cf_order_private.loyalty_bonus_progress as progress(phone,campaign,completed)
    values(new.phone,new.loyalty_bonus_key,1)
    on conflict (phone,campaign) do update set completed=progress.completed+1
    returning completed into delivered_count;
  if delivered_count % new.loyalty_bonus_every<>0 then new.loyalty_multiplier := 1; end if;
  return new;
end; $$;
revoke all on function cf_order_private.count_loyalty_bonus_delivery() from public,anon,authenticated;
create trigger cf_snapshot_loyalty_delivery before update of status on public.cf_orders
  for each row execute function cf_order_private.count_loyalty_bonus_delivery();

create function cf_order_private.points_earned_for_order(p_order public.cf_orders) returns integer
language sql stable set search_path='' as $$
  with lines as (
    select coalesce((i->>'line_halalas')::numeric,(i->>'unit_halalas')::numeric*(i->>'quantity')::numeric) subtotal,
      coalesce((i->>'loyalty_points_per_riyal')::numeric,10) rate,
      coalesce(cardinality(c.product_ids)=0 or (i->>'product_id')::uuid=any(c.product_ids),false) coupon_applies
    from jsonb_array_elements(p_order.items) i left join public.cf_menu_coupons c on c.code=p_order.coupon_code
  ), totals as (
    select sum(subtotal) total, sum(subtotal*rate) weighted,
      sum(subtotal) filter(where coupon_applies) eligible,
      sum(subtotal*rate) filter(where coupon_applies) eligible_weighted
    from lines
  )
  select least(2147483647, greatest(0, floor(
    case when total>0 and total>p_order.coupon_discount_halalas then
      (weighted-coalesce(p_order.coupon_discount_halalas*eligible_weighted/nullif(eligible,0),0)) *
      p_order.total_halalas/(total-p_order.coupon_discount_halalas)/100
    when total is null then p_order.total_halalas/10.0
    else 0 end
  ) * p_order.loyalty_multiplier))::integer from totals
$$;
revoke all on function cf_order_private.points_earned_for_order(public.cf_orders) from public,anon,authenticated;

create or replace function cf_order_private.award_loyalty(p_number bigint)
returns integer language plpgsql security definer set search_path='' as $$
declare saved public.cf_orders%rowtype; award integer;
begin
  perform cf_order_private.require_staff();
  perform 1 from public.cf_site_settings where id and loyalty_enabled for share;
  if not found then raise exception 'CF_LOYALTY_DISABLED'; end if;
  select * into saved from public.cf_orders where number=p_number for update;
  if not found or saved.status<>'delivered' or saved.phone is null or saved.total_halalas<=0 then
    raise exception 'CF_LOYALTY_INELIGIBLE';
  end if;
  if saved.loyalty_earned>0 then return saved.loyalty_earned; end if;
  perform pg_advisory_xact_lock(hashtextextended(saved.phone,19));
  award := cf_order_private.points_earned_for_order(saved);
  if award<=0 then raise exception 'CF_LOYALTY_INELIGIBLE'; end if;
  update public.cf_orders set loyalty_earned=award where number=p_number;
  return award;
end; $$;

commit;
