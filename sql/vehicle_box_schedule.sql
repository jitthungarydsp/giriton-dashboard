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
