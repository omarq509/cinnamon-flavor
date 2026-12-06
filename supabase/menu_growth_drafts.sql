begin;

create table cf_order_private.menu_draft (
  id boolean primary key default true check(id),
  revision bigint not null default 0,
  changes jsonb not null default '[]'::jsonb
);
alter table cf_order_private.menu_draft enable row level security;
insert into cf_order_private.menu_draft(id) values(true);

create function cf_order_private.get_menu_draft()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform cf_order_private.require_menu_owner();
  return (select jsonb_build_object('revision',revision,'changes',changes) from cf_order_private.menu_draft where id);
end; $$;

create function cf_order_private.save_menu_draft(p_revision bigint,p_changes jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare new_revision bigint;
begin
  perform cf_order_private.require_menu_owner();
  if p_changes is null or jsonb_typeof(p_changes)<>'array' then raise exception 'CF_DRAFT_INVALID'; end if;
  if jsonb_array_length(p_changes)>500 or octet_length(p_changes::text)>500000 then raise exception 'CF_DRAFT_INVALID'; end if;
  update cf_order_private.menu_draft set revision=revision+1,changes=p_changes where id and revision=p_revision
    returning revision into new_revision;
  if not found then raise exception 'CF_DRAFT_CONFLICT'; end if;
  return jsonb_build_object('revision',new_revision,'changes',p_changes);
end; $$;

create function cf_order_private.publish_menu_draft(p_revision bigint)
returns integer language plpgsql security definer set search_path='' as $$
declare pending jsonb; patch jsonb; changes jsonb; original jsonb; live jsonb; kind text; row_id text; published int:=0;
begin
  perform cf_order_private.require_menu_owner();
  select d.changes into pending from cf_order_private.menu_draft d where id and revision=p_revision for update;
  if not found then raise exception 'CF_DRAFT_CONFLICT'; end if;
  for patch in select value from jsonb_array_elements(pending) order by value->>'kind', value->>'id' loop
    changes:=patch->'values'; original:=patch->'base'; kind:=patch->>'kind'; row_id:=patch->>'id';
    if jsonb_typeof(changes) is distinct from 'object' or jsonb_typeof(original) is distinct from 'object'
      or changes='{}'::jsonb or kind is null or kind not in ('categories','products') or row_id is null then
      raise exception 'CF_DRAFT_INVALID';
    end if;
    if exists(select 1 from jsonb_object_keys(changes) key where not (original ? key)
      or key not in ('name','position','visible','price','image','category_id','note')
      or (kind='categories' and key not in ('name','position','visible'))) then raise exception 'CF_DRAFT_INVALID'; end if;
    if kind='categories' then
      select to_jsonb(c) into live from public.cf_menu_categories c where id=row_id for update;
    else
      select to_jsonb(p) into live from public.cf_menu_products p where id=row_id::uuid for update;
    end if;
    if live is null or exists(select 1 from jsonb_object_keys(changes) key where live->key is distinct from original->key) then
      raise exception 'CF_DRAFT_CONFLICT';
    end if;
    if kind='categories' then
      update public.cf_menu_categories set name=(live||changes)->>'name',position=((live||changes)->>'position')::integer,
        visible=((live||changes)->>'visible')::boolean where id=row_id;
    else
      update public.cf_menu_products set name=(live||changes)->>'name', price=((live||changes)->>'price')::numeric,
        position=((live||changes)->>'position')::integer,visible=((live||changes)->>'visible')::boolean,
        image=(live||changes)->>'image',category_id=(live||changes)->>'category_id',note=(live||changes)->>'note' where id=row_id::uuid;
    end if;
    published:=published+1;
  end loop;
  update cf_order_private.menu_draft set revision=revision+1,changes='[]'::jsonb where id;
  return published;
end; $$;


create function public.cf_get_menu_draft()
returns jsonb language sql security invoker set search_path='' as $$
  select cf_order_private.get_menu_draft();
$$;

create function public.cf_save_menu_draft(p_revision bigint,p_changes jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select cf_order_private.save_menu_draft(p_revision,p_changes);
$$;

create function public.cf_publish_menu_draft(p_revision bigint)
returns integer language sql security invoker set search_path='' as $$
  select cf_order_private.publish_menu_draft(p_revision);
$$;

revoke all on function public.cf_get_menu_draft(),cf_order_private.get_menu_draft() from public,anon,authenticated;
grant execute on function public.cf_get_menu_draft(),cf_order_private.get_menu_draft() to authenticated;
revoke all on function public.cf_save_menu_draft(bigint,jsonb),cf_order_private.save_menu_draft(bigint,jsonb) from public,anon,authenticated;
grant execute on function public.cf_save_menu_draft(bigint,jsonb),cf_order_private.save_menu_draft(bigint,jsonb) to authenticated;
revoke all on function public.cf_publish_menu_draft(bigint),cf_order_private.publish_menu_draft(bigint) from public,anon,authenticated;
grant execute on function public.cf_publish_menu_draft(bigint),cf_order_private.publish_menu_draft(bigint) to authenticated;
commit;
