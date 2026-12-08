begin;

create table if not exists public.courier_hub_shift_capacity_history (
    fetched_at timestamptz not null,
    warehouse_id integer not null,
    warehouse_code text,
    dsp_id integer not null,
    work_date date not null,
    block_key text not null,
    slot_from time,
    template_name text,
    status text,
    opened integer,
    assigned integer,
    free_slots integer,
    capacity_published boolean,
    subscribe_locked boolean,
    primary key (warehouse_id, dsp_id, work_date, block_key, fetched_at)
);

create index if not exists idx_courier_hub_shift_capacity_history_day
    on public.courier_hub_shift_capacity_history (warehouse_id, dsp_id, work_date, fetched_at desc);

alter table public.courier_hub_shift_capacity_history enable row level security;
revoke all on public.courier_hub_shift_capacity_history from public, anon, authenticated;
grant select, insert on public.courier_hub_shift_capacity_history to service_role;

create or replace function public.capture_courier_hub_shift_capacity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if tg_op = 'UPDATE' then
        if new.fetched_at is not distinct from old.fetched_at then
            return null;
        end if;
    end if;

    insert into public.courier_hub_shift_capacity_history (
        fetched_at, warehouse_id, warehouse_code, dsp_id, work_date, block_key,
        slot_from, template_name, status, opened, assigned, free_slots,
        capacity_published, subscribe_locked
    ) values (
        new.fetched_at, new.warehouse_id, new.warehouse_code, new.dsp_id,
        new.work_date, new.block_key, new.slot_from, new.template_name, new.status,
        new.opened, new.assigned, new.free_slots, new.capacity_published, new.subscribe_locked
    )
    on conflict (warehouse_id, dsp_id, work_date, block_key, fetched_at) do nothing;

    return null;
end;
$$;

revoke all on function public.capture_courier_hub_shift_capacity() from public, anon, authenticated;
grant execute on function public.capture_courier_hub_shift_capacity() to service_role;

drop trigger if exists capture_courier_hub_shift_capacity on public.courier_hub_shift_blocks_raw;
create trigger capture_courier_hub_shift_capacity
after insert or update of fetched_at on public.courier_hub_shift_blocks_raw
for each row execute function public.capture_courier_hub_shift_capacity();

create or replace view public.vw_courier_hub_shift_capacity_history_daily
with (security_invoker = true)
as
select
    fetched_at,
    warehouse_id,
    warehouse_code,
    dsp_id,
    work_date,
    count(*) as shift_blocks,
    count(*) filter (where status = 'OPEN') as open_blocks,
    count(*) filter (where assigned > 0) as booked_blocks,
    sum(opened) as opened_slots,
    sum(assigned) as assigned_couriers,
    sum(free_slots) as free_slots,
    sum(greatest(assigned - opened, 0)) filter (
        where assigned is not null and opened is not null
    ) as overbooked_slots,
    count(*) filter (where opened is null or assigned is null) as blocks_with_missing_counts
from public.courier_hub_shift_capacity_history
group by fetched_at, warehouse_id, warehouse_code, dsp_id, work_date;

revoke all on public.vw_courier_hub_shift_capacity_history_daily from public, anon, authenticated;
grant select on public.vw_courier_hub_shift_capacity_history_daily to service_role;

create or replace view public.vw_courier_hub_shift_capacity_history_warehouse
with (security_invoker = true)
as
select
    fetched_at,
    warehouse_id,
    warehouse_code,
    dsp_id,
    min(work_date) as first_observed_work_date,
    max(work_date) as last_observed_work_date,
    count(*) as observed_days,
    sum(shift_blocks)::bigint as shift_blocks,
    sum(open_blocks)::bigint as open_blocks,
    sum(booked_blocks)::bigint as booked_blocks,
    sum(opened_slots)::bigint as opened_slots,
    sum(assigned_couriers)::bigint as assigned_couriers,
    sum(free_slots)::bigint as free_slots,
    sum(overbooked_slots)::bigint as overbooked_slots,
    sum(blocks_with_missing_counts)::bigint as blocks_with_missing_counts
from public.vw_courier_hub_shift_capacity_history_daily
group by fetched_at, warehouse_id, warehouse_code, dsp_id;

revoke all on public.vw_courier_hub_shift_capacity_history_warehouse from public, anon, authenticated;
grant select on public.vw_courier_hub_shift_capacity_history_warehouse to service_role;

-- Archive the actual calendar values after each refresh, including its
-- published-capacity filtering and slot-count calculation.
create table if not exists public.pwa_schedule_capacity_calendar_daily_history (
    work_date date not null,
    warehouse_id integer not null,
    warehouse_code text not null,
    dsp_id integer not null,
    refreshed_at timestamptz not null,
    required_slots integer not null,
    booked_slots integer not null,
    free_slots integer not null,
    coverage_percent numeric(6, 2),
    source_block_count integer not null,
    source_updated_at timestamptz,
    refresh_source text not null,
    primary key (warehouse_id, dsp_id, work_date, refreshed_at)
);

alter table public.pwa_schedule_capacity_calendar_daily_history enable row level security;
revoke all on public.pwa_schedule_capacity_calendar_daily_history from public, anon, authenticated;
grant select, insert on public.pwa_schedule_capacity_calendar_daily_history to service_role;

create or replace function public.capture_pwa_schedule_capacity_calendar_daily()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    insert into public.pwa_schedule_capacity_calendar_daily_history (
        work_date, warehouse_id, warehouse_code, dsp_id, refreshed_at,
        required_slots, booked_slots, free_slots, coverage_percent,
        source_block_count, source_updated_at, refresh_source
    ) values (
        new.work_date, new.warehouse_id, new.warehouse_code, new.dsp_id,
        new.refreshed_at, new.required_slots, new.booked_slots, new.free_slots,
        new.coverage_percent, new.source_block_count, new.source_updated_at,
        new.refresh_source
    )
    on conflict (warehouse_id, dsp_id, work_date, refreshed_at) do nothing;
    return null;
end;
$$;

revoke all on function public.capture_pwa_schedule_capacity_calendar_daily() from public, anon, authenticated;
grant execute on function public.capture_pwa_schedule_capacity_calendar_daily() to service_role;

drop trigger if exists capture_pwa_schedule_capacity_calendar_daily on public.pwa_schedule_capacity_calendar_daily;
create trigger capture_pwa_schedule_capacity_calendar_daily
after insert or update of refreshed_at on public.pwa_schedule_capacity_calendar_daily
for each row execute function public.capture_pwa_schedule_capacity_calendar_daily();

notify pgrst, 'reload schema';
commit;
