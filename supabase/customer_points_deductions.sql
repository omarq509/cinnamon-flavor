begin;

create table public.cf_loyalty_deductions (
  id uuid primary key,
  phone text not null check (phone ~ '^05[0-9]{8}$'),
  points bigint not null check (points > 0),
  reason text check (char_length(reason) <= 250),
  actor_id uuid not null,
  created_at timestamptz not null default clock_timestamp()
);
create index cf_loyalty_deductions_phone_date on public.cf_loyalty_deductions(phone,created_at desc,id);
alter table public.cf_loyalty_deductions enable row level security;
revoke all on public.cf_loyalty_deductions from public,anon,authenticated;
grant select(id,phone,points,reason,created_at) on public.cf_loyalty_deductions to authenticated;
create policy cf_loyalty_deductions_owner_read on public.cf_loyalty_deductions for select to authenticated
  using (exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())));

create or replace function cf_order_private.loyalty_balance(p_phone text)
returns bigint language sql stable security invoker set search_path='' as $$
  select coalesce((select sum(o.loyalty_earned::bigint-o.loyalty_spent)
      from public.cf_orders o where o.phone=p_phone and (o.loyalty_earned>0 or o.loyalty_spent>0)),0)::bigint
    - coalesce((select sum(d.points) from public.cf_loyalty_deductions d where d.phone=p_phone),0)::bigint;
$$;

create function cf_order_private.deduct_customer_points(p_id uuid,p_phone text,p_points bigint,p_reason text)
returns bigint language plpgsql security definer set search_path='' as $$
declare
  actor uuid := (select auth.uid());
  note text := nullif(btrim(p_reason),'');
  entry public.cf_loyalty_deductions%rowtype;
  balance bigint;
begin
  perform cf_order_private.require_menu_owner();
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

create function public.cf_deduct_customer_points(p_id uuid,p_phone text,p_points bigint,p_reason text)
returns bigint language sql security invoker set search_path='' as $$
  select cf_order_private.deduct_customer_points(p_id,p_phone,p_points,p_reason);
$$;
revoke all on function public.cf_deduct_customer_points(uuid,text,bigint,text),
  cf_order_private.deduct_customer_points(uuid,text,bigint,text) from public,anon,authenticated;
grant execute on function public.cf_deduct_customer_points(uuid,text,bigint,text),
  cf_order_private.deduct_customer_points(uuid,text,bigint,text) to authenticated;

create or replace function public.cf_search_customers_sorted(p_query text,p_page integer,p_sort text)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  reset_at timestamptz := (select statistics_reset_at from public.cf_site_settings where id);
  result jsonb;
begin
  if not exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())) then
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
    coalesce(jsonb_agg(to_jsonb(page)-'rank' order by rank),'[]'::jsonb))
  into result from page;
  return result;
end; $$;

commit;
