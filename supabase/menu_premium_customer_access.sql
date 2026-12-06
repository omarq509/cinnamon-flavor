begin;

create function cf_order_private.register_named_customer(p_phone text,p_car_enabled_manually boolean,p_name text)
returns void language plpgsql security definer set search_path='' as $$
declare name_value text := regexp_replace(p_name,'^[[:space:]]+|[[:space:]]+$','','g');
begin
  if not exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())) then
    raise exception 'CF_FORBIDDEN';
  end if;
  if coalesce(char_length(name_value),0) not between 1 and 80 then raise exception 'CF_CUSTOMER_INVALID'; end if;
  perform public.cf_save_customer(p_phone,p_car_enabled_manually,true);
  update public.cf_customers set name=name_value where phone=p_phone;
end; $$;
revoke all on function cf_order_private.register_named_customer(text,boolean,text) from public,anon,authenticated;
grant execute on function cf_order_private.register_named_customer(text,boolean,text) to authenticated;

create or replace function public.cf_register_named_customer(p_phone text,p_car_enabled_manually boolean,p_name text)
returns void language sql set search_path='' as $$
  select cf_order_private.register_named_customer(p_phone,p_car_enabled_manually,p_name);
$$;

commit;
