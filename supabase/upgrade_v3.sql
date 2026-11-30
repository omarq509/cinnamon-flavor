-- Apply after schema.sql, add_product_notes.sql and add_orders.sql.
-- Does not change existing order items or prices.
begin;

create table if not exists public.cf_option_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 80),
  mode text not null check (mode in ('single','multiple')),
  required boolean not null default false,
  min_select integer not null default 0,
  max_select integer not null default 1,
  position integer not null default 0 check (position >= 0),
  visible boolean not null default true,
  choices jsonb not null default '[]'::jsonb,
  check (min_select between 0 and 20 and max_select between 1 and 20 and min_select <= max_select),
  check (mode <> 'single' or max_select = 1)
);
alter table public.cf_option_groups enable row level security;
revoke all on public.cf_option_groups from public, anon, authenticated;
grant select on public.cf_option_groups to anon, authenticated;
grant insert, update on public.cf_option_groups to authenticated;
drop policy if exists cf_options_public on public.cf_option_groups;
create policy cf_options_public on public.cf_option_groups for select to anon, authenticated using (visible);
drop policy if exists cf_options_owner on public.cf_option_groups;
create policy cf_options_owner on public.cf_option_groups for all to authenticated
using (exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())))
with check (exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())));

create or replace function cf_order_private.validate_group()
returns trigger language plpgsql set search_path='' as $$
declare choice jsonb; choice_id uuid; seen uuid[] := '{}'; names text[] := '{}'; available integer := 0;
begin
  if jsonb_typeof(new.choices) <> 'array' or jsonb_array_length(new.choices) > 50 then raise exception 'CF_OPTIONS_INVALID'; end if;
  for choice in select value from jsonb_array_elements(new.choices) loop
    if jsonb_typeof(choice) <> 'object'
      or coalesce(choice->>'id','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      or char_length(trim(coalesce(choice->>'name',''))) not between 1 and 80
      or jsonb_typeof(choice->'visible') is distinct from 'boolean'
      or jsonb_typeof(choice->'extra_halalas') is distinct from 'number'
      or coalesce(choice->>'extra_halalas','') !~ '^[0-9]{1,7}$'
      or (choice->>'extra_halalas')::bigint > 9999900
    then raise exception 'CF_OPTIONS_INVALID'; end if;
    choice_id := (choice->>'id')::uuid;
    if choice_id = any(seen) or trim(choice->>'name') = any(names) then raise exception 'CF_OPTIONS_DUPLICATE'; end if;
    seen := array_append(seen,choice_id); names := array_append(names,trim(choice->>'name'));
    if (choice->>'visible')::boolean then available := available + 1; end if;
  end loop;
  if new.visible and greatest(new.min_select, case when new.required then 1 else 0 end) > available then
    raise exception 'CF_OPTIONS_TOO_FEW';
  end if;
  return new;
end; $$;
revoke all on function cf_order_private.validate_group() from public,anon,authenticated;
drop trigger if exists cf_validate_options on public.cf_option_groups;
create trigger cf_validate_options before insert or update on public.cf_option_groups
for each row execute function cf_order_private.validate_group();

alter table public.cf_menu_products add column if not exists option_group_ids uuid[];
-- Each previous crop set becomes a group, preserving each product's own selections.
do $$
declare product record; group_id uuid; group_name text;
begin
  for product in select distinct crop_ids from public.cf_menu_products where cardinality(crop_ids)>0 loop
    select md5('cf-v3-crops:'||string_agg(id::text,',' order by id))::uuid into group_id from unnest(product.crop_ids) id;
    group_name := 'المحاصيل';
    insert into public.cf_option_groups(id,name,mode,required,min_select,max_select,position,visible,choices)
    select group_id,group_name,'single',true,1,1,0,
      count(*) filter(where crop.visible)>0,
      coalesce(jsonb_agg(jsonb_build_object(
        'id',md5(group_id::text||crop.id::text)::uuid,'name',crop.name,'visible',crop.visible,'extra_halalas',0
      ) order by crop.name,crop.id),'[]'::jsonb)
    from public.cf_menu_crops crop where crop.id=any(product.crop_ids)
    on conflict(id) do nothing;
    update public.cf_menu_products set option_group_ids=array[group_id]
    where option_group_ids is null and crop_ids=product.crop_ids;
  end loop;
end; $$;
update public.cf_menu_products set option_group_ids='{}' where option_group_ids is null;
alter table public.cf_menu_products alter column option_group_ids set default '{}';
alter table public.cf_menu_products alter column option_group_ids set not null;

create or replace function cf_order_private.validate_links()
returns trigger language plpgsql set search_path='' as $$
begin
  if cardinality(new.option_group_ids)>20 or
    cardinality(new.option_group_ids) <> (select count(distinct id) from unnest(new.option_group_ids) id) or
    exists(select 1 from unnest(new.option_group_ids) id where not exists(select 1 from public.cf_option_groups g where g.id=id))
  then raise exception 'CF_OPTIONS_LINK'; end if;
  return new;
end; $$;
revoke all on function cf_order_private.validate_links() from public,anon,authenticated;
drop trigger if exists cf_validate_option_links on public.cf_menu_products;
create trigger cf_validate_option_links before insert or update of option_group_ids on public.cf_menu_products
for each row execute function cf_order_private.validate_links();

create or replace function public.cf_link_options(p_products uuid[],p_group uuid,p_remove boolean)
returns void language plpgsql security invoker set search_path='' as $$
begin
  if not exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())) then raise exception 'CF_FORBIDDEN'; end if;
  if not exists(select 1 from public.cf_option_groups where id=p_group) or cardinality(p_products) not between 1 and 500
    or cardinality(p_products) <> (select count(distinct id) from unnest(p_products) id)
    or cardinality(p_products) <> (select count(*) from public.cf_menu_products where id=any(p_products))
  then raise exception 'CF_OPTIONS_LINK'; end if;
  update public.cf_menu_products set option_group_ids=case when p_remove then array_remove(option_group_ids,p_group)
    when p_group=any(option_group_ids) then option_group_ids else array_append(option_group_ids,p_group) end
  where id=any(p_products);
end; $$;
revoke all on function public.cf_link_options(uuid[],uuid,boolean) from public,anon,authenticated;
grant execute on function public.cf_link_options(uuid[],uuid,boolean) to authenticated;

create table if not exists public.cf_menu_staff (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.cf_menu_staff enable row level security;
revoke all on public.cf_menu_staff from public,anon,authenticated;
grant select on public.cf_menu_staff to authenticated;
drop policy if exists cf_staff_self on public.cf_menu_staff;
create policy cf_staff_self on public.cf_menu_staff for select to authenticated using (user_id=(select auth.uid()));

create or replace function public.cf_order_identity()
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('id',(select auth.uid()),'role',
    case when exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())) then 'owner'
    when exists(select 1 from public.cf_menu_staff where user_id=(select auth.uid())) then 'staff' end);
$$;
revoke all on function public.cf_order_identity() from public,anon,authenticated;
grant execute on function public.cf_order_identity() to authenticated;

create or replace function cf_order_private.require_staff()
returns void language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid()))
    and not exists(select 1 from public.cf_menu_staff where user_id=(select auth.uid()))
  then raise exception 'CF_FORBIDDEN'; end if;
end; $$;
revoke all on function cf_order_private.require_staff() from public,anon,authenticated;

create or replace function cf_order_private.manage_staff(p_email text,p_enabled boolean)
returns void language plpgsql security definer set search_path='' as $$
declare target uuid;
begin
  if not exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())) then raise exception 'CF_FORBIDDEN'; end if;
  select id into target from auth.users where lower(email)=lower(trim(p_email));
  if target is null then raise exception 'CF_STAFF_ACCOUNT'; end if;
  if exists(select 1 from public.cf_menu_owners where user_id=target) then raise exception 'CF_STAFF_OWNER'; end if;
  if p_enabled then insert into public.cf_menu_staff(user_id) values(target) on conflict do nothing;
  else delete from public.cf_menu_staff where user_id=target; end if;
end; $$;
revoke all on function cf_order_private.manage_staff(text,boolean) from public,anon,authenticated;
grant execute on function cf_order_private.manage_staff(text,boolean) to authenticated;
create or replace function public.cf_set_staff(p_email text,p_enabled boolean)
returns void language sql security invoker set search_path='' as $$ select cf_order_private.manage_staff(p_email,p_enabled); $$;
revoke all on function public.cf_set_staff(text,boolean) from public,anon,authenticated;
grant execute on function public.cf_set_staff(text,boolean) to authenticated;

create or replace function cf_order_private.list_staff()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())) then raise exception 'CF_FORBIDDEN'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('email',u.email) order by u.email),'[]'::jsonb)
    from public.cf_menu_staff s join auth.users u on u.id=s.user_id);
end; $$;
revoke all on function cf_order_private.list_staff() from public,anon,authenticated;
grant execute on function cf_order_private.list_staff() to authenticated;
create or replace function public.cf_staff_list()
returns jsonb language sql stable security invoker set search_path='' as $$ select cf_order_private.list_staff(); $$;
revoke all on function public.cf_staff_list() from public,anon,authenticated;
grant execute on function public.cf_staff_list() to authenticated;

alter table public.cf_orders add column if not exists version integer not null default 1;
alter table public.cf_orders add column if not exists history jsonb not null default '[]';
update public.cf_orders set history=jsonb_build_array(jsonb_build_object('status','new','at',created_at,'actor','الزبون')) ||
  case when status <> 'new' then jsonb_build_array(jsonb_build_object('status',status,'at',null,'actor','حالة محفوظة قبل سجل التغييرات')) else '[]'::jsonb end
where history='[]'::jsonb;
drop policy if exists cf_orders_owner_read on public.cf_orders;
drop policy if exists cf_orders_staff_read on public.cf_orders;
create policy cf_orders_staff_read on public.cf_orders for select to authenticated using (
  exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())) or
  exists(select 1 from public.cf_menu_staff where user_id=(select auth.uid()))
);
revoke update on public.cf_orders from authenticated;
revoke update(status) on public.cf_orders from authenticated;
drop policy if exists cf_orders_owner_update on public.cf_orders;
create index if not exists cf_orders_created_number on public.cf_orders(created_at desc,number desc);

create or replace function cf_order_private.check_status()
returns trigger language plpgsql set search_path='' as $$
declare actor text;
begin
  if not ((old.status='new' and new.status='preparing') or (old.status='preparing' and new.status='delivered'))
    then raise exception 'CF_ORDER_STATUS'; end if;
  select coalesce(email,id::text) into actor from auth.users where id=(select auth.uid());
  new.version:=old.version+1;
  new.history:=old.history||jsonb_build_array(jsonb_build_object('status',new.status,'at',now(),'actor',coalesce(actor,'الإدارة')));
  return new;
end; $$;
create or replace function cf_order_private.advance(p_number bigint,p_status text,p_version integer)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform cf_order_private.require_staff();
  update public.cf_orders set status=case p_status when 'new' then 'preparing' when 'preparing' then 'delivered' end
  where number=p_number and status=p_status and version=p_version and p_status in ('new','preparing');
  if not found then raise exception 'CF_ORDER_CONFLICT'; end if;
end; $$;
revoke all on function cf_order_private.advance(bigint,text,integer) from public,anon,authenticated;
grant execute on function cf_order_private.advance(bigint,text,integer) to authenticated;
create or replace function public.cf_advance_order(p_number bigint,p_status text,p_version integer)
returns void language sql security invoker set search_path='' as $$ select cf_order_private.advance(p_number,p_status,p_version); $$;
revoke all on function public.cf_advance_order(bigint,text,integer) from public,anon,authenticated;
grant execute on function public.cf_advance_order(bigint,text,integer) to authenticated;

create or replace function cf_order_private.place(
  p_request_id uuid,p_mode text,p_phone text,p_plate text,p_car_model text,p_items jsonb,p_total_halalas integer
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  existing public.cf_orders%rowtype; line jsonb; product public.cf_menu_products%rowtype; grp public.cf_option_groups%rowtype;
  choice jsonb; ids uuid[]; picked integer; selected_count integer; extra bigint; base integer;
  unit_total bigint; total bigint:=0; units integer:=0; selections jsonb; snapshot jsonb:='[]'; seen text[]:='{}';
  line_key text; line_qty integer; result_number bigint; result_token uuid; now_at timestamptz:=now();
begin
  if p_request_id is null or p_phone is null or p_phone!~'^05[0-9]{8}$' or p_mode is null or p_mode not in ('table','car')
    or (p_mode='table' and (p_plate is not null or p_car_model is not null))
    or (p_mode='car' and (p_plate is null or p_car_model is null or char_length(trim(p_plate)) not between 2 and 20 or char_length(trim(p_car_model)) not between 2 and 50))
  then raise exception 'CF_ORDER_DETAILS'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_request_id::text,17));
  select * into existing from public.cf_orders where request_id=p_request_id;
  if found then
    if existing.phone<>p_phone then raise exception 'CF_ORDER_DETAILS'; end if;
    return jsonb_build_object('number',existing.number,'token',existing.tracking_token);
  end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' then raise exception 'CF_ORDER_ITEMS'; end if;
  if jsonb_array_length(p_items) not between 1 and 30 then raise exception 'CF_ORDER_ITEMS'; end if;
  for line in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(line)<>'object' or coalesce(line->>'product_id','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      or jsonb_typeof(line->'quantity') is distinct from 'number' or coalesce(line->>'quantity','') !~ '^([1-9]|1[0-9]|20)$'
      or jsonb_typeof(line->'option_ids') is distinct from 'array'
    then raise exception 'CF_ORDER_ITEMS'; end if;
    if jsonb_array_length(line->'option_ids')>50 or exists(select 1 from jsonb_array_elements_text(line->'option_ids') id where id !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
      then raise exception 'CF_ORDER_ITEMS'; end if;
    select coalesce(array_agg(id::uuid order by id),'{}'::uuid[]) into ids from jsonb_array_elements_text(line->'option_ids') id;
    if cardinality(ids)<>(select count(distinct id) from unnest(ids) id) then raise exception 'CF_ORDER_ITEMS'; end if;
    line_key:=(line->>'product_id')||':'||array_to_string(ids,',');
    if line_key=any(seen) then raise exception 'CF_ORDER_ITEMS'; end if;
    seen:=array_append(seen,line_key); line_qty:=(line->>'quantity')::integer; units:=units+line_qty;
    if units>50 then raise exception 'CF_ORDER_ITEMS'; end if;
    select p.* into product from public.cf_menu_products p join public.cf_menu_categories c on c.id=p.category_id
      where p.id=(line->>'product_id')::uuid and p.visible and c.visible for share of p,c;
    if not found then raise exception 'CF_ORDER_UNAVAILABLE'; end if;
    base:=(product.price*100)::integer; extra:=0; selections:='[]'; selected_count:=0;
    for grp in select * from public.cf_option_groups where id=any(product.option_group_ids) and visible order by position,id for share loop
      picked:=0;
      for choice in select value from jsonb_array_elements(grp.choices) where (value->>'visible')::boolean order by value->>'id' loop
        if (choice->>'id')::uuid=any(ids) then
          picked:=picked+1; extra:=extra+(choice->>'extra_halalas')::integer;
          selections:=selections||jsonb_build_array(jsonb_build_object('id',choice->>'id','group_id',grp.id,'group_name',grp.name,'name',choice->>'name','extra_halalas',(choice->>'extra_halalas')::integer));
        end if;
      end loop;
      if picked>grp.max_select or (grp.required and picked<greatest(1,grp.min_select)) or (picked>0 and picked<grp.min_select)
        then raise exception 'CF_ORDER_UNAVAILABLE'; end if;
      selected_count:=selected_count+picked;
    end loop;
    if selected_count<>cardinality(ids) then raise exception 'CF_ORDER_UNAVAILABLE'; end if;
    select coalesce(jsonb_agg(value order by value->>'id'),'[]'::jsonb) into selections from jsonb_array_elements(selections);
    unit_total:=base+extra; total:=total+unit_total*line_qty;
    if total>2147483647 then raise exception 'CF_ORDER_ITEMS'; end if;
    snapshot:=snapshot||jsonb_build_array(jsonb_build_object('product_id',product.id,'name',product.name,'quantity',line_qty,
      'base_halalas',base,'unit_halalas',unit_total,'selections',selections));
  end loop;
  if total is distinct from p_total_halalas::bigint then raise exception 'CF_ORDER_PRICE_CHANGED'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_phone,19));
  if (select count(*) from public.cf_orders where phone=p_phone and created_at>now_at-interval '1 minute')>=4 then raise exception 'CF_ORDER_RATE'; end if;
  insert into public.cf_orders(request_id,mode,phone,plate,car_model,items,total_halalas,history)
  values(p_request_id,p_mode,p_phone,trim(p_plate),trim(p_car_model),snapshot,total::integer,
    jsonb_build_array(jsonb_build_object('status','new','at',now_at,'actor','الزبون')))
  returning number,tracking_token into result_number,result_token;
  return jsonb_build_object('number',result_number,'token',result_token);
end; $$;

create or replace function cf_order_private.normalize(p_text text)
returns text language sql immutable set search_path='' as $$
 select regexp_replace(translate(lower(coalesce(p_text,'')),
   '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹أإآى','01234567890123456789اااي'),
   '[^a-z0-9ء-غف-ي]','','g');
$$;
revoke all on function cf_order_private.normalize(text) from public,anon,authenticated;

create or replace function cf_order_private.search(p_filter jsonb,p_page integer,p_page_size integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  q text:=cf_order_private.normalize(p_filter->>'q'); item_q text:=cf_order_private.normalize(p_filter->>'item');
  status_filter text:=coalesce(p_filter->>'status',''); mode_filter text:=coalesce(p_filter->>'mode','');
  from_at timestamptz:=nullif(p_filter->>'from','')::timestamptz; to_at timestamptz:=nullif(p_filter->>'to','')::timestamptz;
  min_total bigint:=nullif(p_filter->>'min_total','')::bigint; max_total bigint:=nullif(p_filter->>'max_total','')::bigint;
  sort_by text:=coalesce(p_filter->>'sort','date_desc'); group_by text:=coalesce(p_filter->>'group_by','day');
  result jsonb;
begin
  perform cf_order_private.require_staff();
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
      (q='' or position(q in cf_order_private.normalize(o.number::text||' '||o.phone||' '||coalesce(o.plate,'')||' '||coalesce(o.car_model,'')))>0)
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
    'latest_number',(select coalesce(max(number),0) from public.cf_orders),
    'new_count',(select count(*) from public.cf_orders where status='new')
  ) into result;
  return result;
end; $$;
revoke all on function cf_order_private.search(jsonb,integer,integer) from public,anon,authenticated;
grant execute on function cf_order_private.search(jsonb,integer,integer) to authenticated;
create or replace function public.cf_search_orders(p_filter jsonb,p_page integer default 1,p_page_size integer default 20)
returns jsonb language sql stable security invoker set search_path='' as $$ select cf_order_private.search(p_filter,p_page,p_page_size); $$;
revoke all on function public.cf_search_orders(jsonb,integer,integer) from public,anon,authenticated;
grant execute on function public.cf_search_orders(jsonb,integer,integer) to authenticated;
commit;
