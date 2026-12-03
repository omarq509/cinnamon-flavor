-- Apply after cashier_shifts.sql and after publishing the shift interface.
begin;

create or replace function cf_order_private.place_cashier(
  p_request_id uuid,p_phone text,p_items jsonb,p_total_halalas integer,p_payment_method text
) returns bigint language plpgsql security definer set search_path='' as $$
declare shift_id uuid;
begin
  perform cf_order_private.require_staff();
  select id into shift_id from public.cf_cashier_shifts
  where cashier_user_id=(select auth.uid()) and closed_at is null;
  return cf_order_private.place_shift_cashier(p_request_id,p_phone,p_items,p_total_halalas,p_payment_method,shift_id);
end; $$;

commit;
