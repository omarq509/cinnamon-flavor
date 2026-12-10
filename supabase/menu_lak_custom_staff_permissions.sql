begin;

do $permissions$
declare menu record; entry record; body text; old_guard text; settings_marker text;
  keys text[]:=array['orders','invoices','availability','products','categories','options','offers',
    'loyalty_view','loyalty_adjust','loyalty_settings','customer_admin','cafe_contacts','menu_settings','feedback',
    'menu_sources','weekly_report','product_performance','menu_audit','statistics_reset'];
begin
  for menu in select 'public'::text as front,'cf_order_private'::text as back
    union select menu_schema::text,internal_schema::text from ml_private.menu_backends
  loop
    execute format('create or replace function %I.staff_permission_keys() returns text[]
      language sql immutable set search_path='''' as %L',menu.back,format('select %L::text[]',keys));

    for entry in select * from (values
      ('create_menu_source','menu_sources'),('save_menu_source','menu_sources'),('change_menu_source','menu_sources'),
      ('sources_report','menu_sources'),('weekly_menu_report','weekly_report'),('menu_performance','product_performance'),
      ('menu_audit_page','menu_audit'),('reset_statistics','statistics_reset'),('delete_customer','customer_admin')) as feature(routine,permission)
    loop
      select pg_get_functiondef(p.oid) into strict body from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname=menu.back and p.proname=entry.routine;
      old_guard:=format('perform %I.require_menu_owner();',menu.back);
      if position(old_guard in body)=0 then raise exception 'Missing feature guard for %',entry.routine; end if;
      execute replace(body,old_guard,format('if not %I.cf_has_permission(%L) then raise exception ''CF_FORBIDDEN''; end if;',menu.front,entry.permission));
    end loop;

    select pg_get_functiondef(p.oid) into strict body from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname=menu.back and p.proname='limit_staff_writes';
    settings_marker:=format('if %I.cf_has_permission(''offers'') then allowed := array[''offers_first'']; end if;',menu.front);
    if position(settings_marker in body)=0 then raise exception 'Missing settings guard'; end if;
    execute replace(body,settings_marker,settings_marker || format($fields$
      if %1$I.cf_has_permission('cafe_contacts') then
        allowed:=allowed || array['whatsapp_phone','contact_phone','contact_email','website_url','google_maps_url','google_review_url',
          'tiktok_url','snapchat_url','instagram_url','twitter_url','telegram_url'];
      end if;
      if %1$I.cf_has_permission('menu_settings') then
        allowed:=allowed || array['ordering_enabled','car_orders_enabled','car_min_local_orders','menu_english_numbers','brand_settings'];
      end if;
      if current_user='postgres' and %1$I.cf_has_permission('statistics_reset') then
        allowed:=array_append(allowed,'statistics_reset_at');
      end if;
$fields$,menu.front));
    execute format('alter policy cf_delegated_settings on %1$I.cf_site_settings
      using (%1$I.cf_has_permission(''loyalty_settings'') or %1$I.cf_has_permission(''offers'') or
             %1$I.cf_has_permission(''cafe_contacts'') or %1$I.cf_has_permission(''menu_settings''))
      with check (%1$I.cf_has_permission(''loyalty_settings'') or %1$I.cf_has_permission(''offers'') or
             %1$I.cf_has_permission(''cafe_contacts'') or %1$I.cf_has_permission(''menu_settings''))',menu.front);
    execute format('grant update(name) on %I.cf_customers to authenticated',menu.front);
    execute format('alter policy cf_customers_owner on %1$I.cf_customers
      using (%1$I.cf_has_permission(''customer_admin'')) with check (%1$I.cf_has_permission(''customer_admin''))',menu.front);
    select pg_get_functiondef(p.oid) into strict body from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname=menu.front and p.proname='cf_save_customer';
    old_guard:=format('exists(select 1 from %I.cf_menu_owners where user_id=(select auth.uid()))',menu.front);
    if position(old_guard in body)=0 then raise exception 'Missing customer guard'; end if;
    execute replace(body,old_guard,format('%I.cf_has_permission(''customer_admin'')',menu.front));
    select pg_get_functiondef(p.oid) into strict body from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname=menu.front and p.proname='cf_search_customers_sorted';
    old_guard:=format('%I.cf_has_permission(''loyalty_view'') or %I.cf_has_permission(''loyalty_adjust'')',menu.front,menu.front);
    if position(old_guard in body)=0 then raise exception 'Missing customer search guard'; end if;
    execute replace(body,old_guard,old_guard || format(' or %I.cf_has_permission(''customer_admin'')',menu.front));
    execute format('alter policy cf_feedback_owner_read on %1$I.cf_customer_feedback using (%1$I.cf_has_permission(''feedback''))',menu.front);
    execute format('alter policy cf_feedback_owner_update on %1$I.cf_customer_feedback using (%1$I.cf_has_permission(''feedback''))
      with check (%1$I.cf_has_permission(''feedback''))',menu.front);
  end loop;
end
$permissions$;

create function ml_private.can_upload_menu_branding(p_bucket text)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare menu_schema text; allowed boolean;
begin
  if auth.uid() is null then return false; end if;
  if p_bucket='cf-menu-images' then return public.cf_has_permission('menu_settings'); end if;
  select b.menu_schema::text into menu_schema from ml_private.menu_backends b where b.image_bucket=p_bucket and b.web_enabled;
  if not found then return false; end if;
  execute format('select %I.cf_has_permission(''menu_settings'')',menu_schema) into allowed;
  return allowed;
end;
$$;
revoke all on function ml_private.can_upload_menu_branding(text) from public,anon,authenticated;
grant execute on function ml_private.can_upload_menu_branding(text) to authenticated;
create policy cf_delegated_brand_upload on storage.objects for insert to authenticated
  with check (name ~ '^[a-f0-9-]+\.webp$' and ml_private.can_upload_menu_branding(bucket_id));

commit;
