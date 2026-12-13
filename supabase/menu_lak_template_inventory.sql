begin;

create table ml_private.template_slots (
  slot integer generated always as identity primary key,
  release text not null default 'cinnamon-v1' check (release = 'cinnamon-v1'),
  store_id uuid unique references public.ml_stores(id) on delete set null
);
alter table ml_private.template_slots enable row level security;
revoke all on ml_private.template_slots from public, anon, authenticated;
insert into ml_private.template_slots (release)
select 'cinnamon-v1' from generate_series(1, 10);

create function ml_private.reserve_template_slot()
returns trigger language plpgsql security definer set search_path = '' as $$
declare next_slot integer;
begin
  if new.cinnamon_settings_id is true then return new; end if;
  select slot into next_slot
  from ml_private.template_slots
  where store_id is null
  order by slot limit 1 for update;
  if not found then raise check_violation using message = 'ML_TEMPLATE_STOCK_EMPTY'; end if;
  update ml_private.template_slots set store_id = new.id where slot = next_slot;
  return new;
end;
$$;
revoke all on function ml_private.reserve_template_slot() from public, anon, authenticated;
create trigger ml_reserve_template_slot after insert on public.ml_stores
for each row execute function ml_private.reserve_template_slot();

create function ml_private.template_inventory(p_add integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare inventory jsonb;
begin
  if auth.uid() is null or not ml_private.is_platform_admin() then
    raise insufficient_privilege using message = 'ML_FORBIDDEN';
  end if;
  if p_add is not null then
    if p_add not between 1 and 100 then raise check_violation using message = 'ML_TEMPLATE_COUNT'; end if;
    insert into ml_private.template_slots (release)
    select 'cinnamon-v1' from generate_series(1, p_add);
  end if;
  select jsonb_build_object(
    'total', count(*), 'available', count(*) filter (where store_id is null),
    'reserved', count(*) filter (where store_id is not null),
    'assignments', coalesce(jsonb_object_agg(store_id::text, jsonb_build_object('slot', slot, 'release', release))
      filter (where store_id is not null), '{}'::jsonb)
  ) into inventory from ml_private.template_slots;
  return inventory;
end;
$$;
revoke all on function ml_private.template_inventory(integer) from public, anon, authenticated;
grant execute on function ml_private.template_inventory(integer) to authenticated;

create function public.ml_template_inventory(p_add integer default null)
returns jsonb language sql set search_path = '' as $$
  select ml_private.template_inventory(p_add);
$$;
revoke all on function public.ml_template_inventory(integer) from public, anon, authenticated;
grant execute on function public.ml_template_inventory(integer) to authenticated;

create or replace function ml_private.menu_runtime(p_slug text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('slug',s.slug,'name',s.name,'schema',b.menu_schema,
    'imageBucket',b.image_bucket,'published',s.status='live',
    'closed',s.status='live' and ml_private.menu_date_has_passed(s.menu_closes_on),
    'templateRelease',slot.release)
  from public.ml_stores s join ml_private.menu_backends b on b.store_id=s.id
  left join ml_private.template_slots slot on slot.store_id=s.id
  where s.slug=p_slug and b.web_enabled;
$$;
-- The tenant order report was shipped with a snapshot wrapper that dropped
-- the routing and operations fields. Keep the report and restore those fields.
do $restore_console_metadata$
declare
  snapshot_definition text := pg_get_functiondef('public.ml_console_snapshot(date,date)'::regprocedure);
  report_return constant text := 'return jsonb_set(result,''{stores}'',stores);';
begin
  if position('web_stores' in snapshot_definition) > 0 then return; end if;
  if position(report_return in snapshot_definition) = 0 then
    raise exception 'Unexpected Menu Lak console snapshot definition';
  end if;
  execute replace(snapshot_definition, report_return, $return$
    return jsonb_set(result,'{stores}',stores) || jsonb_build_object(
      'web_stores',ml_private.console_web_store_ids(),
      'domain_jobs',ml_private.console_menu_domain_jobs(),
      'closing_schedules',ml_private.console_menu_closing_schedules(),
      'checkout_phone_verification',ml_private.console_checkout_phone_settings(),
      'sms_usage',ml_private.console_sms_usage());
  $return$);
end;
$restore_console_metadata$;

notify pgrst, 'reload schema';
commit;
