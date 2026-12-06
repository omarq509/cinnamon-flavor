begin;

create table public.cf_customer_feedback (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('suggestion','complaint')),
  customer_name text not null check (char_length(btrim(customer_name)) between 1 and 80 and customer_name ~ '[^[:space:]]'),
  phone text not null check (phone ~ '^05[0-9]{8}$'),
  message text not null check (char_length(btrim(message)) between 1 and 1500 and message ~ '[^[:space:]]'),
  order_number bigint check (order_number > 0 and kind = 'complaint'),
  status text not null default 'new' check (status in ('new','reviewing','resolved')),
  created_at timestamptz not null default now()
);
alter table public.cf_customer_feedback enable row level security;
revoke all on public.cf_customer_feedback from public, anon, authenticated;
grant insert (id,kind,customer_name,phone,message,order_number) on public.cf_customer_feedback to anon,authenticated;
grant select,update(status) on public.cf_customer_feedback to authenticated;
create policy cf_feedback_submit on public.cf_customer_feedback for insert to anon,authenticated with check (status='new');
create policy cf_feedback_owner_read on public.cf_customer_feedback for select to authenticated
  using (exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())));
create policy cf_feedback_owner_update on public.cf_customer_feedback for update to authenticated
  using (exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())))
  with check (exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())));
create index cf_feedback_status_date on public.cf_customer_feedback(status,created_at desc);
create index cf_feedback_created on public.cf_customer_feedback(created_at desc);

create table public.cf_menu_coupons (
  code text primary key check (code ~ '^[A-Z0-9_-]{3,24}$'),
  discount_bps integer not null check (discount_bps between 1 and 10000),
  product_ids uuid[] not null default '{}' check (cardinality(product_ids)<=100 and array_position(product_ids,null) is null),
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),
  enabled boolean not null default true
);
alter table public.cf_menu_coupons enable row level security;
revoke all on public.cf_menu_coupons from public,anon,authenticated;
grant select,insert,update(enabled) on public.cf_menu_coupons to authenticated;
create policy cf_coupons_owner on public.cf_menu_coupons for all to authenticated
  using (exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())))
  with check (exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())));

alter table public.cf_orders
  add column coupon_code text references public.cf_menu_coupons(code),
  add column coupon_discount_halalas integer not null default 0 check (coupon_discount_halalas >= 0),
  add column loyalty_multiplier integer not null default 1 check (loyalty_multiplier between 1 and 5);
create index cf_orders_coupon on public.cf_orders(coupon_code) where coupon_code is not null;

alter table public.cf_site_settings
  add column loyalty_bonus_multiplier integer not null default 1 check (loyalty_bonus_multiplier between 1 and 5),
  add column loyalty_bonus_start date,
  add column loyalty_bonus_end date,
  add constraint cf_loyalty_bonus_dates check (
    (loyalty_bonus_start is null and loyalty_bonus_end is null and loyalty_bonus_multiplier=1)
    or (loyalty_bonus_start is not null and loyalty_bonus_end is not null and loyalty_bonus_end>=loyalty_bonus_start)
  );
grant update(loyalty_bonus_multiplier,loyalty_bonus_start,loyalty_bonus_end) on public.cf_site_settings to authenticated;

create function cf_order_private.snapshot_loyalty_bonus() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  select case when loyalty_enabled and (new.created_at at time zone 'Asia/Riyadh')::date
    between loyalty_bonus_start and loyalty_bonus_end then loyalty_bonus_multiplier else 1 end
  into new.loyalty_multiplier from public.cf_site_settings where id;
  new.loyalty_multiplier := coalesce(new.loyalty_multiplier,1);
  return new;
end; $$;
revoke all on function cf_order_private.snapshot_loyalty_bonus() from public,anon,authenticated;
create trigger cf_snapshot_loyalty_bonus before insert on public.cf_orders
  for each row execute function cf_order_private.snapshot_loyalty_bonus();

create or replace function cf_order_private.award_loyalty(p_number bigint)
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
  award := (saved.total_halalas / 10) * saved.loyalty_multiplier;
  update public.cf_orders set loyalty_earned=award where number=p_number;
  return award;
end; $$;

create function cf_order_private.set_menu_availability(p_id uuid,p_mode text) returns timestamptz
language plpgsql security definer set search_path='' as $$
declare until_at timestamptz;
begin
  perform cf_order_private.require_staff();
  case p_mode
    when 'available' then until_at := null;
    when '24h' then until_at := clock_timestamp()+interval '24 hours';
    when 'manual' then until_at := timestamptz '9999-12-31 00:00:00+00';
    else raise exception 'CF_PRODUCT_INVALID';
  end case;
  update public.cf_menu_products set sold_out_until=until_at where id=p_id and visible
    and exists(select 1 from public.cf_menu_categories c where c.id=category_id and c.visible);
  if not found then raise exception 'CF_ORDER_UNAVAILABLE'; end if;
  return until_at;
end; $$;
create function public.cf_set_menu_availability(p_id uuid,p_mode text) returns timestamptz
language sql set search_path='' as $$
  select cf_order_private.set_menu_availability(p_id,p_mode);
$$;

create function cf_order_private.menu_coupon_discount(p_code text,p_lines jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare coupon public.cf_menu_coupons%rowtype; eligible bigint; today date := (now() at time zone 'Asia/Riyadh')::date;
begin
  if p_code is null or p_code !~ '^[A-Z0-9_-]{3,24}$' or jsonb_typeof(p_lines) is distinct from 'array'
    or jsonb_array_length(p_lines) not between 1 and 30 then raise exception 'CF_COUPON_INVALID'; end if;
  select * into coupon from public.cf_menu_coupons where code=p_code and enabled and today between starts_on and ends_on for share;
  if not found then raise exception 'CF_COUPON_INVALID'; end if;
  select sum(greatest(0,least(2147483647,(line->>'line_halalas')::bigint))) into eligible
  from jsonb_array_elements(p_lines) line
  where cardinality(coupon.product_ids)=0 or (line->>'product_id')::uuid=any(coupon.product_ids);
  if coalesce(eligible,0)=0 or eligible>2147483647 then raise exception 'CF_COUPON_ITEMS'; end if;
  return round(eligible*coupon.discount_bps/10000.0)::integer;
end; $$;
create function public.cf_quote_menu_coupon(p_code text,p_lines jsonb) returns integer
language sql set search_path='' as $$
  select cf_order_private.menu_coupon_discount(p_code,p_lines);
$$;

create function cf_order_private.place_premium_menu_order(
  p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,p_items jsonb,p_total_halalas integer,
  p_name text,p_source text,p_coupon text,p_coupon_discount integer,p_points_discount integer,p_rate integer
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  saved public.cf_orders%rowtype;
  placed jsonb;
  discount integer := 0;
  rate integer;
  submitted_name text := regexp_replace(p_name,'^[[:space:]]+|[[:space:]]+$','','g');
begin
  if p_request_id is null or coalesce(char_length(submitted_name),0) not between 1 and 80
     or p_total_halalas is null or p_coupon_discount is null or p_coupon_discount<0 or p_points_discount is null or p_points_discount<0 then
    raise exception 'CF_ORDER_DETAILS';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,17));
  select * into saved from public.cf_orders where request_id=p_request_id;
  if found then
    if saved.source<>'web' or saved.phone is distinct from p_phone or saved.customer_name is distinct from submitted_name
       or saved.coupon_code is distinct from p_coupon or saved.coupon_discount_halalas<>p_coupon_discount
       or saved.loyalty_requested_discount_halalas<>p_points_discount
       or saved.total_halalas::bigint+saved.coupon_discount_halalas+saved.loyalty_discount_halalas<>p_total_halalas then
      raise exception 'CF_ORDER_DETAILS';
    end if;
    return jsonb_build_object('number',saved.number,'token',saved.tracking_token);
  end if;

  if p_points_discount>0 then
    select loyalty_halalas_per_100 into rate from public.cf_site_settings where id and loyalty_enabled for share;
    if not found then raise exception 'CF_LOYALTY_DISABLED'; end if;
    if rate is distinct from p_rate then raise exception 'CF_LOYALTY_RATE_CHANGED'; end if;
  end if;
  placed := cf_order_private.place_menu_order(p_request_id,p_mode,p_phone,p_plate,p_car_model,p_items,p_total_halalas,submitted_name,p_source);
  if p_coupon is not null then
    select * into saved from public.cf_orders where request_id=p_request_id;
    discount := cf_order_private.menu_coupon_discount(p_coupon,saved.items);
    if discount<=0 then raise exception 'CF_COUPON_ITEMS'; end if;
  end if;
  if discount<>p_coupon_discount then raise exception 'CF_COUPON_CHANGED'; end if;
  if p_points_discount>p_total_halalas-discount then raise exception 'CF_ORDER_DETAILS'; end if;

  if discount>0 then
    update public.cf_orders set coupon_code=p_coupon,coupon_discount_halalas=discount,total_halalas=total_halalas-discount
    where request_id=p_request_id;
  end if;
  if p_points_discount>0 then
    perform cf_order_private.stage_loyalty_discount((placed->>'number')::bigint,p_points_discount,rate,false);
  end if;
  return placed;
end; $$;
create function public.cf_place_premium_menu_order(
  p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,p_items jsonb,p_total_halalas integer,
  p_name text,p_source text,p_coupon text,p_coupon_discount integer,p_points_discount integer,p_rate integer
) returns jsonb language sql set search_path='' as $$
  select cf_order_private.place_premium_menu_order(p_request_id,p_mode,p_phone,p_plate,p_car_model,p_items,p_total_halalas,
    p_name,p_source,p_coupon,p_coupon_discount,p_points_discount,p_rate);
$$;

create function public.cf_coupon_report() returns table(code text,orders bigint,discount_halalas bigint)
language sql stable set search_path='' as $$
  select o.coupon_code,count(*),sum(o.coupon_discount_halalas)
    from public.cf_orders o
    where o.coupon_code is not null
      and exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid()))
    group by o.coupon_code;
$$;

revoke all on function public.cf_coupon_report(),public.cf_quote_menu_coupon(text,jsonb),
  public.cf_set_menu_availability(uuid,text),cf_order_private.set_menu_availability(uuid,text),
  cf_order_private.menu_coupon_discount(text,jsonb),
  public.cf_place_premium_menu_order(uuid,text,text,text,text,jsonb,integer,text,text,text,integer,integer,integer),
  cf_order_private.place_premium_menu_order(uuid,text,text,text,text,jsonb,integer,text,text,text,integer,integer,integer)
  from public,anon,authenticated;
grant execute on function public.cf_set_menu_availability(uuid,text),cf_order_private.set_menu_availability(uuid,text),
  public.cf_coupon_report() to authenticated;
grant execute on function public.cf_quote_menu_coupon(text,jsonb),cf_order_private.menu_coupon_discount(text,jsonb),
  public.cf_place_premium_menu_order(uuid,text,text,text,text,jsonb,integer,text,text,text,integer,integer,integer),
  cf_order_private.place_premium_menu_order(uuid,text,text,text,text,jsonb,integer,text,text,text,integer,integer,integer)
  to anon,authenticated;

create function public.cf_register_named_customer(p_phone text,p_car_enabled_manually boolean,p_name text)
returns void language plpgsql security invoker set search_path='' as $$
declare name_value text := regexp_replace(p_name,'^[[:space:]]+|[[:space:]]+$','','g');
begin
  if coalesce(char_length(name_value),0) not between 1 and 80 then raise exception 'CF_CUSTOMER_INVALID'; end if;
  perform public.cf_save_customer(p_phone,p_car_enabled_manually,true);
  update public.cf_customers set name=name_value where phone=p_phone;
  if not found then raise exception 'CF_FORBIDDEN'; end if;
end; $$;
revoke all on function public.cf_register_named_customer(text,boolean,text) from public,anon,authenticated;
grant execute on function public.cf_register_named_customer(text,boolean,text) to authenticated;

commit;
