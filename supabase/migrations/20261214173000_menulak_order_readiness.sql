begin;

alter table public.cf_orders add column if not exists ready_at timestamptz;

create or replace function cf_order_private.track(p_token uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('number',o.number,'status',o.status,'ready_at',o.ready_at,'mode',o.mode,
    'branch_name',o.branch_name,'table_number',o.table_number,'ahead',case when o.status='new' then (
      select count(*) from public.cf_orders q where q.status='new' and q.source='web'
      and q.branch_id is not distinct from o.branch_id and (q.created_at,q.number)<(o.created_at,o.number)
    ) end)
  from public.cf_orders o where o.tracking_token=p_token and o.source='web';
$$;

create function cf_order_private.mark_order_ready(p_number bigint,p_version integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.cf_has_permission('orders') then raise insufficient_privilege using message='CF_FORBIDDEN'; end if;
  update public.cf_orders set ready_at=now(),version=version+1
    where number=p_number and version=p_version and status='preparing' and ready_at is null and source='web';
  if not found then
    if exists(select 1 from public.cf_orders where number=p_number and version=p_version+1 and status='preparing' and ready_at is not null)
      then return; end if;
    raise exception 'CF_ORDER_CONFLICT';
  end if;
end;
$$;

create function public.cf_mark_order_ready(p_number bigint,p_version integer) returns void
language sql set search_path = '' as $$ select cf_order_private.mark_order_ready(p_number,p_version); $$;
revoke all on function cf_order_private.mark_order_ready(bigint,integer),public.cf_mark_order_ready(bigint,integer) from public,anon,authenticated;
grant execute on function cf_order_private.mark_order_ready(bigint,integer),public.cf_mark_order_ready(bigint,integer) to authenticated;

do $$
declare b record; signature text;
begin
  for b in select menu_schema::text front,internal_schema::text back from ml_private.menu_backends loop
    execute format('alter table %I.cf_orders add column if not exists ready_at timestamptz',b.front);
    foreach signature in array array['cf_order_private.track(uuid)','cf_order_private.mark_order_ready(bigint,integer)','public.cf_mark_order_ready(bigint,integer)'] loop
      execute replace(replace(pg_get_functiondef(signature::regprocedure),'public.cf_',b.front||'.cf_'),'cf_order_private.',b.back||'.');
    end loop;
    execute format('revoke all on function %I.mark_order_ready(bigint,integer),%I.cf_mark_order_ready(bigint,integer) from public,anon,authenticated',b.back,b.front);
    execute format('grant execute on function %I.mark_order_ready(bigint,integer),%I.cf_mark_order_ready(bigint,integer) to authenticated',b.back,b.front);
  end loop;
end;
$$;

notify pgrst,'reload schema';
commit;
