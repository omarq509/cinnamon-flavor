begin;

-- Cashier actions require the Orders permission, including for tenant clones.
do $lock_cashier$
declare
  routine record;
  definition text;
  old_check text;
  orders_check text;
begin
  for routine in
    with menus(menu_schema, private_schema) as (
      select 'public'::text,'cf_order_private'::text
      union
      select menu_schema::text,menu_schema::text || '_private' from ml_private.menu_backends
    )
    select p.oid,m.menu_schema,m.private_schema
    from menus m cross join pg_namespace n join pg_proc p on p.pronamespace=n.oid
    where (n.nspname=m.menu_schema and p.proname in (
      'cf_cashier_shifts_status','cf_open_cashier_shift','cf_close_cashier_shift'
    )) or (n.nspname=m.private_schema and p.proname in ('place_cashier','place_shift_cashier'))
  loop
    definition:=pg_get_functiondef(routine.oid);
    old_check:=format('perform %I.require_staff();',routine.private_schema);
    orders_check:=format('if not %I.cf_has_permission(''orders'') then raise exception ''CF_FORBIDDEN''; end if;',routine.menu_schema);
    if position(orders_check in definition)>0 then continue; end if;
    if position(old_check in definition)=0 then
      raise exception 'Cashier guard differs for %',routine.oid::regprocedure;
    end if;
    execute replace(definition,old_check,orders_check);
  end loop;
end
$lock_cashier$;

commit;
