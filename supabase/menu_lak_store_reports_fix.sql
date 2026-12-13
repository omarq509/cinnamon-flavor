-- Each tenant keeps orders in its own schema. Enrich the existing console
-- snapshot without changing the access checks or the legacy cafe report.
create or replace function ml_private.store_order_report(p_schema name,p_from date,p_to date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  execute format($query$
    with orders as materialized (
      select phone,status,source,total_halalas,(created_at at time zone 'Asia/Riyadh')::date as day
      from %I.cf_orders
      where created_at >= ($1::timestamp at time zone 'Asia/Riyadh')
        and created_at < (($2+1)::timestamp at time zone 'Asia/Riyadh')
    ), daily as (
      select day,count(*) filter(where source='web') web,
        count(*) filter(where source='cashier') cashier,
        count(*) filter(where status='delivered') delivered,
        coalesce(sum(total_halalas) filter(where status='delivered'),0) halalas
      from orders group by day
    )
    select jsonb_build_object(
      'customers',(select count(distinct phone) from orders),
      'series',(select jsonb_agg(jsonb_build_object('day',d.day,'web',coalesce(o.web,0),
        'cashier',coalesce(o.cashier,0),'delivered',coalesce(o.delivered,0),
        'halalas',coalesce(o.halalas,0)) order by d.day)
        from (select $1+i as day from generate_series(0,$2-$1) i) d
        left join daily o on o.day=d.day)
    )
  $query$,p_schema) into result using p_from,p_to;
  return result;
end;
$$;
revoke all on function ml_private.store_order_report(name,date,date) from public,anon,authenticated;

create or replace function public.ml_console_snapshot(p_from date,p_to date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; stores jsonb := '[]'::jsonb; entry jsonb; report jsonb;
  backend name; series jsonb; day jsonb; old_day jsonb; merged jsonb;
begin
  result := ml_private.console_snapshot(p_from,p_to);
  for entry in select value from jsonb_array_elements(result->'stores') loop
    if entry->>'legacy' is distinct from 'true' and entry->'permissions' ? 'reports' then
      select b.menu_schema into backend from ml_private.menu_backends b
        where b.store_id=(entry->>'id')::uuid;
      if backend is not null then
        report := ml_private.store_order_report(backend,p_from,p_to);
        series := '[]'::jsonb;
        for day in select value from jsonb_array_elements(report->'series') loop
          select value into old_day from jsonb_array_elements(entry->'series')
            where value->>'day'=day->>'day' limit 1;
          merged := day || jsonb_build_object('sms',coalesce(old_day->'sms','null'::jsonb));
          series := series || jsonb_build_array(merged);
        end loop;
        entry := entry || jsonb_build_object('customers',report->'customers','series',series);
      end if;
    end if;
    stores := stores || jsonb_build_array(entry);
  end loop;
  return jsonb_set(result,'{stores}',stores);
end;
$$;
revoke all on function public.ml_console_snapshot(date,date) from public,anon;
grant execute on function public.ml_console_snapshot(date,date) to authenticated;
