-- Apply after upgrade_v3.sql.
begin;

create function public.cf_save_option_group(p_id uuid,p_values jsonb,p_add uuid[],p_remove uuid[])
returns uuid language plpgsql security invoker set search_path='' as $$
declare
  settings public.cf_option_groups%rowtype;
  saved_id uuid;
begin
  if not exists(select 1 from public.cf_menu_owners where user_id=(select auth.uid())) then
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
revoke all on function public.cf_save_option_group(uuid,jsonb,uuid[],uuid[]) from public,anon,authenticated;
grant execute on function public.cf_save_option_group(uuid,jsonb,uuid[],uuid[]) to authenticated;

commit;
