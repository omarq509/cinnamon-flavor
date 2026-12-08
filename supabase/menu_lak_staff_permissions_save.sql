begin;

do $update_permissions$
declare menu record; definition text; old_limit constant text:='cardinality(p_permissions) not between 1 and 10';
  old_keys constant text:='array[''orders'',''invoices'',''availability'',''products'',''categories'',''options'',''offers'',''loyalty_view'',''loyalty_adjust'',''loyalty_settings'']';
begin
  for menu in select 'public'::text as front,'cf_order_private'::text as back
    union select menu_schema::text,internal_schema::text from ml_private.menu_backends
  loop
    select pg_get_functiondef(format('%I.set_staff_permissions(text,text[])',menu.back)::regprocedure) into definition;
    if position(old_limit in definition)=0 then raise exception 'Unexpected permission validation in %',menu.back; end if;
    -- The allowed-key check bounds the distinct permissions and stays in sync with future additions.
    execute replace(definition,old_limit,'cardinality(p_permissions) = 0');

    select pg_get_functiondef(format('%I.cf_order_identity()',menu.front)::regprocedure) into definition;
    if position(old_keys in definition)=0 then raise exception 'Unexpected identity permission list in %',menu.front; end if;
    execute format('grant execute on function %I.staff_permission_keys() to authenticated',menu.back);
    execute replace(definition,old_keys,format('%I.staff_permission_keys()',menu.back));
  end loop;
end
$update_permissions$;

commit;
