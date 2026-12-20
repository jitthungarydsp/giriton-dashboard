begin;
create table if not exists public.hub_shift_vehicle_assignments (
  booking_id uuid primary key,
  work_date date not null,
  courier_id text not null,
  warehouse_code text not null,
  slot_from time not null,
  slot_to time not null,
  plate_key text not null,
  updated_by text not null,
  updated_at timestamptz not null default now()
);
create index if not exists hub_shift_vehicle_date_idx on public.hub_shift_vehicle_assignments(work_date,plate_key);
alter table public.hub_shift_vehicle_assignments enable row level security;
revoke all on public.hub_shift_vehicle_assignments from public,anon,authenticated;
grant select on public.hub_shift_vehicle_assignments to service_role;

create or replace function public.hub_assign_shift_vehicle(p_booking_id text,p_plate text,p_actor text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare b record; v record; conflict_row record; k text := upper(regexp_replace(coalesce(p_plate,''),'[^A-Za-z0-9]','','g')); starts timestamp; ends timestamp;
begin
  if coalesce(trim(p_actor),'')='' or coalesce(trim(p_booking_id),'')='' or k !~ '^(?:[A-Z]{3,4}[0-9]{3}|[A-Z]{2}[0-9]{5})$' then raise exception 'INVALID_INPUT'; end if;
  -- Serialize all assignments, including shifts crossing midnight, before checking availability.
  perform pg_advisory_xact_lock(hashtext('hub_shift_vehicle_assignment'));
  select id,work_date,courier_id,warehouse_code,slot_from,slot_to into b
    from public.courier_hub_shift_bookings_raw where id=p_booking_id::uuid and active is true and dsp_id=8 for share;
  if not found then raise exception 'SHIFT_NOT_ACTIVE'; end if;
  if b.slot_from is null or b.slot_to is null or b.courier_id is null or b.warehouse_code is null then raise exception 'SHIFT_TIME_MISSING'; end if;
  select plate_key,warehouse into v from public.vehicle_fleet_registry
    where plate_key=k and status='AKTIV' and is_current=true and warehouse=b.warehouse_code limit 1;
  if not found then raise exception 'VEHICLE_NOT_AVAILABLE'; end if;
  starts := b.work_date + b.slot_from::time;
  ends := b.work_date + b.slot_to::time + case when b.slot_to::time <= b.slot_from::time then interval '1 day' else interval '0' end;
  select a.booking_id into conflict_row from public.hub_shift_vehicle_assignments a
    join public.courier_hub_shift_bookings_raw h on h.id=a.booking_id and h.active is true and h.dsp_id=8
    where a.plate_key=k and a.booking_id<>p_booking_id::uuid and a.work_date between b.work_date-1 and b.work_date+1
    and (a.work_date+a.slot_from)<ends
    and (a.work_date+a.slot_to+case when a.slot_to<=a.slot_from then interval '1 day' else interval '0' end)>starts limit 1;
  if found then raise exception 'VEHICLE_ALREADY_ASSIGNED'; end if;
  insert into public.hub_shift_vehicle_assignments(booking_id,work_date,courier_id,warehouse_code,slot_from,slot_to,plate_key,updated_by,updated_at)
    values(b.id,b.work_date,b.courier_id::text,b.warehouse_code,b.slot_from::time,b.slot_to::time,k,left(p_actor,100),now())
    on conflict(booking_id) do update set work_date=excluded.work_date,courier_id=excluded.courier_id,warehouse_code=excluded.warehouse_code,
      slot_from=excluded.slot_from,slot_to=excluded.slot_to,plate_key=excluded.plate_key,updated_by=excluded.updated_by,updated_at=now();
  return jsonb_build_object('bookingId',b.id::text,'plate',k);
end $$;
revoke all on function public.hub_assign_shift_vehicle(text,text,text) from public,anon,authenticated;
grant execute on function public.hub_assign_shift_vehicle(text,text,text) to service_role;
commit;
notify pgrst, 'reload schema';
