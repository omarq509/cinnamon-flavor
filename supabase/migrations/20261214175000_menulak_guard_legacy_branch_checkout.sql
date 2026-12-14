begin;

do $handoff$
declare
  definition text:=pg_get_functiondef('ml_private.assign_order_branch()'::regprocedure);
  boundary constant text:='new.branch_id := branch.id;';
begin
  if strpos(definition,boundary)=0 then raise exception 'ML_BRANCH_ROUTER_CONFIGURATION'; end if;
  execute replace(definition,boundary,$gate$
    if new.source='web' and exists (
      select 1 from ml_private.independent_branches i
      where i.branch_id=branch.id and i.parent_store_id=store
    ) then
      raise exception 'CF_ORDER_SOURCE_INVALID';
    end if;
  $gate$ || boundary);
end;
$handoff$;

commit;
