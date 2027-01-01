begin;
create table if not exists public.courier_hub_performance_detail (
  courier_id integer not null,
  warehouse_id integer not null check (warehouse_id in (1, 2)),
  dsp_id integer not null default 8,
  requested_date date not null,
  calculation_date date,
  evaluation_days integer,
  response_json jsonb not null,
  fetched_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (courier_id, warehouse_id, dsp_id, requested_date)
);
create index if not exists courier_hub_performance_detail_lookup_idx
  on public.courier_hub_performance_detail (courier_id, warehouse_id, requested_date desc);
alter table public.courier_hub_performance_detail enable row level security;
grant select, insert, update, delete on public.courier_hub_performance_detail to service_role;
notify pgrst, 'reload schema';
commit;
