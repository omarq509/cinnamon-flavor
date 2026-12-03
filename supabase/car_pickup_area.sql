-- Apply after car_order_location.sql.
begin;

create extension if not exists postgis with schema extensions;

alter table public.cf_site_settings add column car_pickup_area jsonb;
grant update(car_pickup_area) on public.cf_site_settings to authenticated;

create function cf_order_private.validate_car_pickup_area()
returns trigger language plpgsql set search_path='' as $$
declare
  area extensions.geometry;
  ring extensions.geometry;
begin
  if new.car_pickup_area is null then return new; end if;
  if new.car_pickup_area->>'type' is distinct from 'Polygon'
    or jsonb_typeof(new.car_pickup_area->'coordinates') is distinct from 'array'
    or octet_length(new.car_pickup_area::text)>8192
  then raise exception 'CF_CAR_AREA_INVALID'; end if;
  if jsonb_array_length(new.car_pickup_area->'coordinates')<>1 then
    raise exception 'CF_CAR_AREA_INVALID';
  end if;
  begin
    area := extensions.st_geomfromgeojson(new.car_pickup_area);
  exception when others then
    raise exception 'CF_CAR_AREA_INVALID';
  end;
  if extensions.st_isempty(area) or extensions.st_srid(area)<>4326
    or extensions.st_ndims(area)<>2 or not extensions.st_isvalid(area)
    or extensions.st_xmin(area)<-180 or extensions.st_xmax(area)>180
    or extensions.st_ymin(area)<-90 or extensions.st_ymax(area)>90
  then raise exception 'CF_CAR_AREA_INVALID'; end if;
  ring := extensions.st_exteriorring(area);
  if extensions.st_npoints(ring) not between 4 and 33
    or extensions.st_npoints(ring) <> extensions.st_npoints(extensions.st_removerepeatedpoints(ring))
  then raise exception 'CF_CAR_AREA_INVALID'; end if;
  return new;
end; $$;
revoke all on function cf_order_private.validate_car_pickup_area() from public,anon,authenticated;
create trigger cf_validate_car_pickup_area before insert or update of car_pickup_area on public.cf_site_settings
for each row execute function cf_order_private.validate_car_pickup_area();

create or replace function public.cf_check_car_location(
  p_latitude double precision,p_longitude double precision,p_accuracy double precision
) returns void language plpgsql security invoker set search_path='' as $$
declare
  branch_lat double precision; branch_lon double precision; radius_m integer;
  pickup_area jsonb; arc double precision;
begin
  select car_branch_latitude,car_branch_longitude,car_radius_m,car_pickup_area
  into branch_lat,branch_lon,radius_m,pickup_area from public.cf_site_settings where id=true;
  if not found then raise exception 'CF_CAR_LOCATION_UNAVAILABLE'; end if;
  if p_latitude is null or p_latitude not between -90 and 90
    or p_longitude is null or p_longitude not between -180 and 180
    or p_accuracy is null or p_accuracy < 0
  then raise exception 'CF_CAR_LOCATION_REQUIRED'; end if;

  if pickup_area is not null then
    if p_accuracy > 50 then raise exception 'CF_CAR_LOCATION_ACCURACY'; end if;
    if not extensions.st_covers(extensions.st_geomfromgeojson(pickup_area),
      extensions.st_setsrid(extensions.st_point(p_longitude,p_latitude),4326))
    then raise exception 'CF_CAR_LOCATION_OUTSIDE'; end if;
    return;
  end if;

  if p_accuracy > radius_m then raise exception 'CF_CAR_LOCATION_ACCURACY'; end if;
  arc := power(sin(radians(p_latitude-branch_lat)/2),2)
    + cos(radians(branch_lat))*cos(radians(p_latitude))*power(sin(radians(p_longitude-branch_lon)/2),2);
  if 12742000 * asin(sqrt(least(1.0,greatest(0.0,arc)))) > radius_m then
    raise exception 'CF_CAR_LOCATION_OUTSIDE';
  end if;
end; $$;

commit;
