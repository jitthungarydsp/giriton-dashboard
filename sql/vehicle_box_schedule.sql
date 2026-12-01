begin;

create table if not exists public.vehicle_box_schedule (
    work_date date not null,
    warehouse text not null,
    box_id text not null,
    car_id text,
    display_plate text,
    plate_key text,
    dedicated_email text,
    booked_email text,
    box_status text,
    source_data jsonb not null,
    last_seen_at timestamptz not null,
    is_current boolean not null default true,
    primary key (work_date, warehouse, box_id)
);

create index if not exists vehicle_box_schedule_plate_date_idx
    on public.vehicle_box_schedule (plate_key, work_date desc);

create table if not exists public.vehicle_fleet_registry (
    car_id text primary key,
    display_plate text,
    plate_key text,
    warehouse text,
    status text,
    source_data jsonb not null,
    last_seen_at timestamptz not null,
    is_current boolean not null default true
);

alter table public.vehicle_box_schedule enable row level security;
alter table public.vehicle_fleet_registry enable row level security;
revoke all on public.vehicle_box_schedule, public.vehicle_fleet_registry from public, anon, authenticated;
grant select, insert, update on public.vehicle_box_schedule, public.vehicle_fleet_registry to service_role;

create or replace function public.import_vehicle_box_snapshot(
    vehicle_box_schedule jsonb,
    vehicle_fleet_registry jsonb
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
    imported_at timestamptz;
begin
    if coalesce(jsonb_array_length(vehicle_box_schedule), 0) = 0
        or coalesce(jsonb_array_length(vehicle_fleet_registry), 0) = 0 then
        raise exception 'Both vehicle snapshots must contain rows';
    end if;

    perform pg_advisory_xact_lock(hashtext('daily-vehicle-box-import'));
    imported_at := clock_timestamp();

    insert into public.vehicle_box_schedule (
        work_date, warehouse, box_id, car_id, display_plate, plate_key,
        dedicated_email, booked_email, box_status, source_data, last_seen_at, is_current
    )
    select work_date, warehouse, box_id, car_id, display_plate, plate_key,
        dedicated_email, booked_email, box_status, source_data, imported_at, true
    from jsonb_populate_recordset(null::public.vehicle_box_schedule, vehicle_box_schedule)
    on conflict (work_date, warehouse, box_id) do update set
        car_id = excluded.car_id,
        display_plate = excluded.display_plate,
        plate_key = excluded.plate_key,
        dedicated_email = excluded.dedicated_email,
        booked_email = excluded.booked_email,
        box_status = excluded.box_status,
        source_data = excluded.source_data,
        last_seen_at = excluded.last_seen_at,
        is_current = true;

    insert into public.vehicle_fleet_registry (
        car_id, display_plate, plate_key, warehouse, status, source_data, last_seen_at, is_current
    )
    select car_id, display_plate, plate_key, warehouse, status, source_data, imported_at, true
    from jsonb_populate_recordset(null::public.vehicle_fleet_registry, vehicle_fleet_registry)
    on conflict (car_id) do update set
        display_plate = excluded.display_plate,
        plate_key = excluded.plate_key,
        warehouse = excluded.warehouse,
        status = excluded.status,
        source_data = excluded.source_data,
        last_seen_at = excluded.last_seen_at,
        is_current = true;

    update public.vehicle_box_schedule set is_current = false
        where is_current and last_seen_at < imported_at;
    update public.vehicle_fleet_registry set is_current = false
        where is_current and last_seen_at < imported_at;

    return jsonb_build_object(
        'boxes', jsonb_array_length(vehicle_box_schedule),
        'vehicles', jsonb_array_length(vehicle_fleet_registry)
    );
end;
$$;

revoke all on function public.import_vehicle_box_snapshot(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.import_vehicle_box_snapshot(jsonb, jsonb) to service_role;
notify pgrst, 'reload schema';

commit;
