begin;

create function cf_order_private.link_provisioned_staff() returns trigger
language plpgsql security definer set search_path='' as $$
declare provisioning_owner uuid := (new.raw_app_meta_data->>'cf_staff_provisioned_by')::uuid;
begin
  if not exists (
    select 1 from public.cf_menu_owners where user_id=provisioning_owner for key share
  ) then raise exception 'CF_FORBIDDEN'; end if;

  if nullif(btrim(new.email),'') is null or nullif(new.encrypted_password,'') is null or new.email_confirmed_at is null then
    raise exception 'CF_STAFF_ACCOUNT';
  end if;

  insert into public.cf_menu_staff(user_id) values(new.id);
  return new;
end; $$;

revoke all on function cf_order_private.link_provisioned_staff() from public,anon,authenticated;
create trigger cf_link_provisioned_staff after insert on auth.users
  for each row when (new.raw_app_meta_data ? 'cf_staff_provisioned_by')
  execute function cf_order_private.link_provisioned_staff();

commit;
