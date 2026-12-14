begin;
create table if not exists settlement.hub_loyalty_booking_import (
  period_start date not null,
  courier_id text not null,
  courier_name text,
  advance_bookings integer not null check (advance_bookings >= 0),
  source_filename text not null,
  source_row integer not null,
  review_status text,
  imported_by text not null,
  imported_at timestamptz not null default now(),
  primary key (period_start, courier_id),
  check (period_start = date_trunc('month', period_start)::date)
);
grant select, insert, update on settlement.hub_loyalty_booking_import to service_role;
notify pgrst, 'reload schema';
commit;
