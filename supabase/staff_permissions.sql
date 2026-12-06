begin;

create function cf_order_private.staff_permission_keys() returns text[]
language sql immutable set search_path='' as $$
  select array['orders','invoices','availability','products','categories','options','offers','loyalty_view','loyalty_adjust','loyalty_settings']::text[];
$$;
revoke all on function cf_order_private.staff_permission_keys() from public,anon,authenticated;

alter table cf_order_private.staff_directory
  add column permissions text[] not null default array['orders']::text[]
  check (cardinality(permissions)>0 and array_position(permissions,null) is null
    and permissions <@ cf_order_private.staff_permission_keys());

insert into cf_order_private.staff_directory(user_id) select user_id from public.cf_menu_staff on conflict do nothing;
update cf_order_private.staff_directory d set permissions=array['orders','invoices','availability','loyalty_view','loyalty_adjust']::text[]
where exists(select 1 from public.cf_menu_staff s where s.user_id=d.user_id);

create function public.cf_has_permission(p_permission text) returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(p_permission=any(cf_order_private.staff_permission_keys()) and (
    exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid()))
    or exists(
      select 1 from public.cf_menu_staff s left join cf_order_private.staff_directory d using(user_id)
      where s.user_id=(select auth.uid()) and p_permission=any(coalesce(d.permissions,array['orders']::text[]))
    )
  ),false);
$$;
revoke all on function public.cf_has_permission(text) from public,anon,authenticated;
grant execute on function public.cf_has_permission(text) to authenticated;

create function cf_order_private.require_permission(p_permission text) returns void
language plpgsql stable set search_path='' as $$
begin
  if not public.cf_has_permission(p_permission) then raise exception 'CF_FORBIDDEN'; end if;
end; $$;
revoke all on function cf_order_private.require_permission(text) from public,anon,authenticated;
grant execute on function cf_order_private.require_permission(text) to authenticated;

create or replace function public.cf_order_identity() returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('id',(select auth.uid()),'role',
    case when exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())) then 'owner'
    when exists(select 1 from public.cf_menu_staff where user_id=(select auth.uid())) then 'staff' end,
    'permissions', array(select p from unnest(array['orders','invoices','availability','products','categories','options','offers','loyalty_view','loyalty_adjust','loyalty_settings']) p
      where public.cf_has_permission(p)));
$$;

create function cf_order_private.set_staff_permissions(p_email text,p_permissions text[]) returns void
language plpgsql security definer set search_path='' as $$
declare target uuid;
begin
  perform cf_order_private.require_menu_owner();
  if p_permissions is null or cardinality(p_permissions) not between 1 and 10
    or array_position(p_permissions,null) is not null
    or not p_permissions <@ cf_order_private.staff_permission_keys() then raise exception 'CF_STAFF_ACTION'; end if;
  select id into target from auth.users where lower(email)=lower(btrim(p_email)) for update;
  if target is null or exists(select 1 from public.cf_menu_owners where user_id=target) then
    raise exception 'CF_STAFF_ACCOUNT'; end if;
  if not exists(select 1 from cf_order_private.staff_directory where user_id=target)
    and not exists(select 1 from public.cf_menu_staff where user_id=target) then raise exception 'CF_STAFF_ACCOUNT'; end if;
  insert into cf_order_private.staff_directory(user_id,permissions)
    values(target,array(select distinct p from unnest(p_permissions) p order by p))
    on conflict(user_id) do update set permissions=excluded.permissions;
end; $$;

create function public.cf_set_staff_permissions(p_email text,p_permissions text[]) returns void
language sql set search_path='' as $$
  select cf_order_private.set_staff_permissions(p_email,p_permissions);
$$;
revoke all on function public.cf_set_staff_permissions(text,text[]),cf_order_private.set_staff_permissions(text,text[]) from public,anon,authenticated;
grant execute on function public.cf_set_staff_permissions(text,text[]),cf_order_private.set_staff_permissions(text,text[]) to authenticated;

alter policy cf_orders_staff_read on public.cf_orders using (
  (select public.cf_has_permission('orders')) or (status='delivered' and (select public.cf_has_permission('invoices')))
);

create policy cf_categories_staff on public.cf_menu_categories for all to authenticated
  using ((select public.cf_has_permission('categories'))) with check ((select public.cf_has_permission('categories')));
create policy cf_categories_staff_read on public.cf_menu_categories for select to authenticated
  using ((select public.cf_has_permission('products')) or (select public.cf_has_permission('options')) or (select public.cf_has_permission('offers')));

create policy cf_products_staff_read on public.cf_menu_products for select to authenticated
  using ((select public.cf_has_permission('products')) or (select public.cf_has_permission('options'))
    or (select public.cf_has_permission('offers')) or (select public.cf_has_permission('loyalty_settings')));
create policy cf_products_staff_add on public.cf_menu_products for insert to authenticated
  with check ((select public.cf_has_permission('products')));
create policy cf_products_staff_remove on public.cf_menu_products for delete to authenticated
  using ((select public.cf_has_permission('products')));
create policy cf_products_staff_update on public.cf_menu_products for update to authenticated
  using ((select public.cf_has_permission('products')) or (select public.cf_has_permission('options'))
    or (select public.cf_has_permission('offers')) or (select public.cf_has_permission('loyalty_settings')))
  with check ((select public.cf_has_permission('products')) or (select public.cf_has_permission('options'))
    or (select public.cf_has_permission('offers')) or (select public.cf_has_permission('loyalty_settings')));

create policy cf_groups_staff on public.cf_option_groups for all to authenticated
  using ((select public.cf_has_permission('options'))) with check ((select public.cf_has_permission('options')));
create policy cf_coupon_staff on public.cf_menu_coupons for all to authenticated
  using ((select public.cf_has_permission('offers'))) with check ((select public.cf_has_permission('offers')));
create policy cf_deductions_staff_select on public.cf_loyalty_deductions for select to authenticated
  using ((select public.cf_has_permission('loyalty_view')) or (select public.cf_has_permission('loyalty_adjust')));
create policy cf_delegated_settings on public.cf_site_settings for update to authenticated
  using ((select public.cf_has_permission('loyalty_settings')) or (select public.cf_has_permission('offers')))
  with check ((select public.cf_has_permission('loyalty_settings')) or (select public.cf_has_permission('offers')));

create policy cf_staff_product_images_insert on storage.objects for insert to authenticated with check
  (bucket_id='cf-menu-images' and name ~ '^[a-f0-9-]+\.webp$' and (select public.cf_has_permission('products')));
create policy cf_staff_product_images_read on storage.objects for select to authenticated using
  (bucket_id='cf-menu-images' and owner_id=(select auth.uid())::text and (select public.cf_has_permission('products')));
create policy cf_staff_product_images_cleanup on storage.objects for delete to authenticated using
  (bucket_id='cf-menu-images' and owner_id=(select auth.uid())::text and (select public.cf_has_permission('products'))
   and not exists(select 1 from public.cf_menu_products p where p.image='storage:'||objects.name));

create function cf_order_private.limit_staff_writes() returns trigger
language plpgsql set search_path='' as $$
declare
  allowed text[] := '{}';
  changed text[];
begin
  if (select auth.uid()) is null or exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())) then return new; end if;

  if tg_table_name='cf_site_settings' then
    if public.cf_has_permission('offers') then allowed := array['offers_first']; end if;
    if public.cf_has_permission('loyalty_settings') then
      allowed := allowed || array['loyalty_enabled','loyalty_halalas_per_100','loyalty_points_per_riyal',
        'loyalty_bonus_start','loyalty_bonus_end','loyalty_bonus_every','loyalty_bonus_multiplier','loyalty_favorites_enabled','loyalty_favorites_count'];
    end if;
  else
    if tg_op='INSERT' then
      if not public.cf_has_permission('products')
        or (not public.cf_has_permission('options') and cardinality(new.option_group_ids)>0)
        or (not public.cf_has_permission('loyalty_settings') and new.loyalty_points_per_riyal is not null)
        or (not public.cf_has_permission('offers') and (new.offer_price is not null or new.offer_limit is not null
          or new.offer_start is not null or new.offer_end is not null or new.offer_days is not null
          or new.offer_from is not null or new.offer_through is not null or not new.show_offer_remaining))
        or (not public.cf_has_permission('availability') and new.sold_out_until is not null) then raise exception 'CF_FORBIDDEN'; end if;
      return new;
    end if;

    if public.cf_has_permission('products') then
      allowed := array['name','category_id','note','price','image','position','visible'];
    end if;
    if public.cf_has_permission('options') then allowed := array_append(allowed,'option_group_ids'); end if;
    if public.cf_has_permission('availability') then allowed := array_append(allowed,'sold_out_until'); end if;
    if public.cf_has_permission('loyalty_settings') then allowed := array_append(allowed,'loyalty_points_per_riyal'); end if;
    if public.cf_has_permission('offers') then
      allowed := allowed || array['offer_price','offer_limit','offer_start','offer_end','offer_from','offer_through','offer_days','show_offer_remaining'];
    end if;
  end if;

  select coalesce(array_agg(key),'{}') into changed from jsonb_each(to_jsonb(new))
  where value is distinct from (to_jsonb(old)->key);
  if not changed <@ allowed then raise exception 'CF_FORBIDDEN'; end if;
  return new;
end; $$;
revoke all on function cf_order_private.limit_staff_writes() from public,anon,authenticated;

create trigger cf_00_staff_product_fields before insert or update on public.cf_menu_products
for each row execute function cf_order_private.limit_staff_writes();
create trigger cf_00_staff_settings_fields before update on public.cf_site_settings
for each row execute function cf_order_private.limit_staff_writes();

create or replace function cf_order_private.staff_directory_entries() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform cf_order_private.require_menu_owner();
  return coalesce((
    select jsonb_agg(jsonb_build_object('id',u.id,'email',u.email,'enabled',s.user_id is not null,'permissions',coalesce(d.permissions,array['orders']::text[]))
      order by entries.added_at,u.email,u.id)
    from (
      select user_id,min(added_at) as added_at
      from (
        select user_id,added_at from cf_order_private.staff_directory
        union all select user_id,created_at from public.cf_menu_staff
      ) members group by user_id
    ) entries
    join auth.users u on u.id=entries.user_id
    left join public.cf_menu_staff s on s.user_id=u.id
    left join cf_order_private.staff_directory d on d.user_id=u.id
    where not exists(select 1 from public.cf_menu_owners o where o.user_id=u.id)
  ),'[]'::jsonb);
end; $$;

create or replace function cf_order_private.search(p_filter jsonb,p_page integer,p_page_size integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  q text:=cf_order_private.normalize(p_filter->>'q'); item_q text:=cf_order_private.normalize(p_filter->>'item');
  status_filter text:=coalesce(p_filter->>'status',''); mode_filter text:=coalesce(p_filter->>'mode','');
  from_at timestamptz:=nullif(p_filter->>'from','')::timestamptz; to_at timestamptz:=nullif(p_filter->>'to','')::timestamptz;
  min_total bigint:=nullif(p_filter->>'min_total','')::bigint; max_total bigint:=nullif(p_filter->>'max_total','')::bigint;
  sort_by text:=coalesce(p_filter->>'sort','date_desc'); group_by text:=coalesce(p_filter->>'group_by','day');
  reset_at timestamptz := (select statistics_reset_at from public.cf_site_settings where id);
  include_previous boolean := coalesce(p_filter->>'include_previous' = 'true',false);
  result jsonb;
  can_orders boolean := public.cf_has_permission('orders');
  can_invoice boolean := public.cf_has_permission('invoices');
begin
  if not (can_orders or can_invoice) then raise exception 'CF_FORBIDDEN'; end if;
  if p_filter is null or jsonb_typeof(p_filter)<>'object' or p_page is null or p_page<1 or p_page>1000000 or p_page_size is null or p_page_size not between 1 and 100
    or status_filter not in ('','active','new','preparing','delivered') or mode_filter not in ('','table','car')
    or sort_by not in ('date_desc','date_asc','total_desc','total_asc') or group_by not in ('day','hour','status','mode')
    or char_length(p_filter->>'q')>100 or char_length(p_filter->>'item')>100
    or min_total<0 or max_total<0 or min_total>max_total or from_at>to_at then raise exception 'CF_FILTER_INVALID'; end if;
  with filtered as materialized (
    select o.*,case group_by when 'status' then o.status when 'mode' then o.mode
      when 'hour' then to_char(o.created_at at time zone 'Asia/Riyadh','HH24')
      else to_char(o.created_at at time zone 'Asia/Riyadh','YYYY-MM-DD') end as bucket
    from public.cf_orders o where
      (can_orders or o.status='delivered') and
      (include_previous or o.created_at >= reset_at) and
      (q='' or position(q in cf_order_private.normalize(o.number::text||' '||coalesce(o.phone,'')||' '||coalesce(o.plate,'')||' '||coalesce(o.car_model,'')))>0)
      and (item_q='' or exists(
        select 1 from jsonb_array_elements(o.items) i where position(item_q in cf_order_private.normalize(
          coalesce(i->>'name','')||' '||coalesce(i->>'crop_name','')||' '||
          coalesce((select string_agg((s->>'group_name')||' '||(s->>'name'),' ') from jsonb_array_elements(coalesce(i->'selections','[]')) s),'')
        ))>0))
      and (status_filter='' or o.status=status_filter or (status_filter='active' and o.status in ('new','preparing')))
      and (mode_filter='' or o.mode=mode_filter)
      and (from_at is null or o.created_at>=from_at) and (to_at is null or o.created_at<=to_at)
      and (min_total is null or o.total_halalas>=min_total) and (max_total is null or o.total_halalas<=max_total)
  ), ranked as (
    select f.*,row_number() over(order by
      case when sort_by='date_desc' then created_at end desc,
      case when sort_by='date_asc' then created_at end asc,
      case when sort_by='total_desc' then total_halalas end desc,
      case when sort_by='total_asc' then total_halalas end asc,
      case when sort_by in ('date_desc','total_desc') then number end desc,
      case when sort_by in ('date_asc','total_asc') then number end asc) as rank
    from filtered f
  ), buckets as (
    select bucket as key,count(*) as count,sum(total_halalas) as total_halalas,count(distinct phone) as phones
    from filtered group by bucket
  )
  select jsonb_build_object(
    'rows',coalesce((select jsonb_agg(to_jsonb(r)-'tracking_token'-'request_id'-'rank'-'bucket' order by rank)
      from ranked r where rank>(p_page::bigint-1)*p_page_size and rank<=p_page::bigint*p_page_size),'[]'),
    'summary',jsonb_build_object(
      'count',(select count(*) from filtered),'phones',(select count(distinct phone) from filtered),
      'total_halalas',(select coalesce(sum(total_halalas),0) from filtered),
      'units',(select coalesce(sum((item->>'quantity')::integer),0) from filtered f cross join lateral jsonb_array_elements(f.items) item)),
    'buckets',coalesce((select jsonb_agg(to_jsonb(b) order by key) from buckets b),'[]'),
    'latest_number',(select coalesce(max(number),0) from public.cf_orders where can_orders or status='delivered'),
    'new_count',(select count(*) from public.cf_orders where can_orders and status='new' and created_at>=reset_at),
    'previous_open_count',(select count(*) from public.cf_orders where can_orders and status in ('new','preparing') and created_at<reset_at),
    'statistics_reset_at',nullif(reset_at,'-infinity')
  ) into result;
  return result;
end; $$;

create or replace function cf_order_private.advance(p_number bigint,p_status text,p_version integer)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform cf_order_private.require_permission('orders');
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

create or replace function cf_order_private.complete_order_with_loyalty(p_number bigint,p_version integer,p_apply_points boolean)
returns integer language plpgsql security definer set search_path='' as $$
declare saved public.cf_orders%rowtype; discount integer := 0; spent bigint := 0;
begin
  perform cf_order_private.require_permission('orders');
  if p_apply_points is null then raise exception 'CF_LOYALTY_DECISION'; end if;
  if p_apply_points then
    perform cf_order_private.require_permission('loyalty_adjust');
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

create or replace function cf_order_private.award_loyalty(p_number bigint)
returns integer language plpgsql security definer set search_path='' as $$
declare saved public.cf_orders%rowtype; award integer;
begin
  perform cf_order_private.require_permission('loyalty_adjust');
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

create or replace function cf_order_private.order_loyalty_balances(p_numbers bigint[])
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not (public.cf_has_permission('loyalty_view') or public.cf_has_permission('loyalty_adjust'))
     or not (public.cf_has_permission('orders') or public.cf_has_permission('invoices'))
  then raise exception 'CF_FORBIDDEN'; end if;
  if p_numbers is null or cardinality(p_numbers)>20 then raise exception 'CF_ORDER_DETAILS'; end if;

  with requested as materialized (
    select number,phone from public.cf_orders where number=any(p_numbers) and phone is not null and (public.cf_has_permission('orders') or status='delivered')
  ), balances as materialized (
    select phone,cf_order_private.loyalty_balance(phone) as points
    from (select distinct phone from requested) phones
  )
  select coalesce(jsonb_object_agg(requested.number::text, balances.points),'{}'::jsonb)
  into result from requested join balances using(phone);
  return result;
end; $$;

create or replace function cf_order_private.deduct_customer_points(p_id uuid,p_phone text,p_points bigint,p_reason text)
returns bigint language plpgsql security definer set search_path='' as $$
declare
  actor uuid := (select auth.uid());
  note text := nullif(btrim(p_reason),'');
  entry public.cf_loyalty_deductions%rowtype;
  balance bigint;
begin
  perform cf_order_private.require_permission('loyalty_adjust');
  if p_id is null or p_phone is null or p_phone !~ '^05[0-9]{8}$' or p_points is null or p_points<1
    or char_length(note)>250 then raise exception 'CF_LOYALTY_DEDUCTION_INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_id::text,67));
  perform pg_advisory_xact_lock(hashtextextended(p_phone,19));
  select * into entry from public.cf_loyalty_deductions where id=p_id;
  balance := cf_order_private.loyalty_balance(p_phone);
  if found then
    if entry.phone<>p_phone or entry.points<>p_points or entry.actor_id<>actor or entry.reason is distinct from note then
      raise exception 'CF_LOYALTY_DEDUCTION_INVALID';
    end if;
    return balance;
  end if;
  if balance<p_points then raise exception 'CF_LOYALTY_INSUFFICIENT' using detail=balance::text; end if;
  insert into public.cf_loyalty_deductions(id,phone,points,reason,actor_id) values(p_id,p_phone,p_points,note,actor);
  return balance-p_points;
end; $$;

create or replace function cf_order_private.set_menu_availability(p_id uuid,p_mode text) returns timestamptz
language plpgsql security definer set search_path='' as $$
declare until_at timestamptz;
begin
  perform cf_order_private.require_permission('availability');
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

create or replace function cf_order_private.set_menu_sold_out(p_id uuid, p_sold_out boolean)
returns timestamptz language plpgsql security definer set search_path='' as $$
declare until_at timestamptz;
begin
  perform cf_order_private.require_permission('availability');
  if p_sold_out is null then raise exception 'CF_PRODUCT_INVALID'; end if;
  if p_sold_out then
    until_at := (date_trunc('day', clock_timestamp() at time zone 'Asia/Riyadh') + interval '1 day') at time zone 'Asia/Riyadh';
  end if;
  update public.cf_menu_products set sold_out_until=until_at where id=p_id and visible
    and exists(select 1 from public.cf_menu_categories c where c.id=category_id and c.visible);
  if not found then raise exception 'CF_ORDER_UNAVAILABLE'; end if;
  return until_at;
end; $$;

create or replace function cf_order_private.create_menu_campaign(p_name text,p_scope text,p_products uuid[],p_category text,
  p_discount_bps integer,p_start date,p_end date)
returns uuid language plpgsql security definer set search_path='' as $$
declare new_id uuid;
begin
  perform cf_order_private.require_permission('offers');
  if p_name is null or char_length(btrim(p_name)) not between 1 and 80 or p_scope is null
    or p_scope not in ('products','category','all') or p_start is null or p_end is null or p_end<p_start
    or not isfinite(p_start) or not isfinite(p_end) or p_discount_bps is null or p_discount_bps not between 1 and 10000
    or p_products is null then raise exception 'CF_MENU_CAMPAIGN'; end if;
  if p_scope='products' and (cardinality(p_products)=0 or
    cardinality(p_products)<>(select count(*) from public.cf_menu_products where id=any(p_products))) then
    raise exception 'CF_MENU_CAMPAIGN';
  end if;
  if p_scope='category' and not exists(select 1 from public.cf_menu_categories where id=p_category) then
    raise exception 'CF_MENU_CAMPAIGN';
  end if;
  perform pg_advisory_xact_lock(24190,418);
  insert into cf_order_private.menu_campaigns(name,scope,product_ids,category_id,discount_bps,starts_on,ends_on)
    values(btrim(p_name),p_scope,p_products,p_category,p_discount_bps,p_start,p_end) returning id into new_id;
  return new_id;
end; $$;

create or replace function cf_order_private.set_menu_campaign(p_id uuid,p_enabled boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform cf_order_private.require_permission('offers');
  if p_id is null or p_enabled is null then raise exception 'CF_MENU_CAMPAIGN'; end if;
  perform pg_advisory_xact_lock(24190,418);
  update cf_order_private.menu_campaigns set enabled=p_enabled where id=p_id;
  if not found then raise exception 'CF_MENU_CAMPAIGN'; end if;
end; $$;

create or replace function cf_order_private.menu_campaigns_admin()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  perform cf_order_private.require_permission('offers');
  select coalesce(jsonb_agg(c order by created_at desc,id desc),'[]'::jsonb)
    into result from cf_order_private.menu_campaigns c;
  return result;
end; $$;

create or replace function cf_order_private.delete_menu_campaign(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform cf_order_private.require_permission('offers');
  perform pg_advisory_xact_lock(24190,418);
  delete from cf_order_private.menu_campaigns where id=p_id;
  if not found then raise exception 'CF_MENU_CAMPAIGN'; end if;
end; $$;

create or replace function public.cf_link_options(p_products uuid[],p_group uuid,p_remove boolean)
returns void language plpgsql security invoker set search_path='' as $$
begin
  if not public.cf_has_permission('options') then raise exception 'CF_FORBIDDEN'; end if;
  if not exists(select 1 from public.cf_option_groups where id=p_group) or cardinality(p_products) not between 1 and 500
    or cardinality(p_products) <> (select count(distinct id) from unnest(p_products) id)
    or cardinality(p_products) <> (select count(*) from public.cf_menu_products where id=any(p_products))
  then raise exception 'CF_OPTIONS_LINK'; end if;
  update public.cf_menu_products set option_group_ids=case when p_remove then array_remove(option_group_ids,p_group)
    when p_group=any(option_group_ids) then option_group_ids else array_append(option_group_ids,p_group) end
  where id=any(p_products);
end; $$;

create or replace function public.cf_save_option_group(p_id uuid,p_values jsonb,p_add uuid[],p_remove uuid[])
returns uuid language plpgsql security invoker set search_path='' as $$
declare
  settings public.cf_option_groups%rowtype;
  saved_id uuid;
begin
  if not public.cf_has_permission('options') then
    raise exception 'CF_FORBIDDEN';
  end if;

  settings := pg_catalog.jsonb_populate_record(null::public.cf_option_groups,p_values);
  if p_id is null then
    insert into public.cf_option_groups(name,mode,required,min_select,max_select,position,visible,choices)
      values(settings.name,settings.mode,settings.required,settings.min_select,settings.max_select,settings.position,settings.visible,settings.choices)
      returning id into saved_id;
  else
    update public.cf_option_groups
      set name=settings.name,mode=settings.mode,required=settings.required,min_select=settings.min_select,
        max_select=settings.max_select,position=settings.position,visible=settings.visible,choices=settings.choices
      where id=p_id returning id into saved_id;
    if not found then raise exception 'CF_OPTIONS_INVALID'; end if;
  end if;

  if cardinality(p_remove)>0 then perform public.cf_link_options(p_remove,saved_id,true); end if;
  if cardinality(p_add)>0 then perform public.cf_link_options(p_add,saved_id,false); end if;
  return saved_id;
end; $$;

create or replace function public.cf_coupon_report() returns table(code text,orders bigint,discount_halalas bigint)
language sql stable security definer set search_path='' as $$
  select o.coupon_code,count(*),sum(o.coupon_discount_halalas)
    from public.cf_orders o
    where o.coupon_code is not null
      and public.cf_has_permission('offers')
    group by o.coupon_code;
$$;

create or replace function public.cf_search_customers_sorted(p_query text,p_page integer,p_sort text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  reset_at timestamptz := (select statistics_reset_at from public.cf_site_settings where id);
  result jsonb;
  can_orders boolean := public.cf_has_permission('orders');
begin
  if not (public.cf_has_permission('loyalty_view') or public.cf_has_permission('loyalty_adjust')) then
    raise exception 'CF_FORBIDDEN';
  end if;
  if p_query is null or p_query !~ '^[0-9]{0,10}$' or p_page is null or p_page < 1 or p_sort is null or p_sort not in ('first','points','orders','sales') then
    raise exception 'CF_CUSTOMER_INVALID';
  end if;

  with activity as (
    select phone,
      min(created_at) filter(where created_at>=reset_at) as first_order,
      max(created_at) filter(where created_at>=reset_at) as last_order,
      count(*) filter(where created_at>=reset_at) as order_count,
      count(*) filter(where mode='table' and status='delivered' and created_at>=reset_at) as completed_local,
      count(*) filter(where mode='table' and status='delivered') as lifetime_local,
      sum(total_halalas) filter(where status='delivered' and created_at>=reset_at) as delivered_halalas,
      sum(loyalty_earned::bigint-loyalty_spent)::bigint as loyalty_balance
    from public.cf_orders where phone like '%'||p_query||'%' group by phone
  ), deductions as (
    select phone,sum(points)::bigint as points from public.cf_loyalty_deductions
    where phone like '%'||p_query||'%' group by phone
  ), records as (
    select coalesce(a.phone,c.phone) as phone, a.first_order,a.last_order,c.created_at as registered_at,c.name,
      coalesce(a.order_count,0) as order_count,coalesce(a.completed_local,0) as completed_local,
      coalesce(a.loyalty_balance,0)-coalesce(d.points,0) as loyalty_balance,
      coalesce(a.delivered_halalas,0) as delivered_halalas,
      coalesce(c.car_enabled_manually,false) as car_enabled_manually,
      coalesce(c.car_enabled_manually,false)
        or coalesce(a.lifetime_local,0) >= (select car_min_local_orders from public.cf_site_settings where id) as car_eligible
    from activity a full join (select * from public.cf_customers where phone like '%'||p_query||'%') c using(phone)
    left join deductions d on d.phone=coalesce(a.phone,c.phone)
  ), ranked as (
    select records.*,row_number() over(order by
      case p_sort when 'points' then loyalty_balance when 'orders' then order_count when 'sales' then delivered_halalas end desc,
      first_order asc nulls last,registered_at asc nulls last,phone) as rank
    from records
  ), page as (
    select * from ranked order by rank limit 25 offset (p_page::bigint-1)*25
  )
  select jsonb_build_object('count',(select count(*) from records),'active_count',(select count(*) from records where order_count>0 or registered_at>=reset_at),
    'statistics_reset_at',nullif(reset_at,'-infinity'),'rows',
    coalesce(jsonb_agg((case when can_orders then to_jsonb(page)-'rank' else jsonb_build_object('phone',page.phone,'name',page.name,'loyalty_balance',page.loyalty_balance) end) order by rank),'[]'::jsonb))
  into result from page;
  return result;
end; $$;

commit;
