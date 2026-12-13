-- Save the three route rates and the effective vehicle configuration together.
begin;

alter table settlement.cfg_jitt_vehicle_rates
  add column if not exists vehicle_class text check (vehicle_class in ('L1', 'L2')),
  add column if not exists fridge_type text check (fridge_type in ('active', 'passive')),
  add column if not exists fridge_capacity_l numeric(9,2) check (fridge_capacity_l > 0);

create or replace function settlement.hub_save_vehicle_rates(
  p_plate text, p_start date, p_class text, p_fridge text, p_capacity numeric,
  p_rates jsonb, p_actor text
) returns void language plpgsql security invoker set search_path = pg_catalog
as $$
declare
  rate record;
  saved_id uuid;
begin
  if p_plate is null or p_plate !~ '^[A-Z0-9]{1,16}$' or p_start is null
     or nullif(btrim(p_actor), '') is null
     or p_class is null or p_class not in ('L1', 'L2')
     or p_fridge is null or p_fridge not in ('active', 'passive')
     or (p_capacity is not null and (p_capacity <= 0 or p_capacity > 9999999.99))
     or jsonb_typeof(p_rates) is distinct from 'array' then
    raise exception 'Érvénytelen járműparaméterek.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rates) <> 3 or
     (select count(distinct value->>'route_type') from jsonb_array_elements(p_rates)
      where value->>'route_type' in ('normal', 'regional', 'express')) <> 3 then
    raise exception 'Mindhárom túratípushoz szükséges díjsor.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('hub_vehicle_rates:' || p_plate, 0));
  for rate in select * from jsonb_to_recordset(p_rates) as x(
    route_type text, expected_updated_at timestamptz, base_amount_huf integer,
    vehicle_fee_huf integer, valid_to date, is_active boolean
  ) order by route_type loop
    if rate.expected_updated_at is null then
      insert into settlement.cfg_jitt_vehicle_rates (
        vehicle_plate, route_type, valid_from, valid_to, base_amount_huf, vehicle_fee_huf,
        is_active, vehicle_class, fridge_type, fridge_capacity_l, created_by, updated_by
      ) values (
        p_plate, rate.route_type, p_start, rate.valid_to, rate.base_amount_huf, rate.vehicle_fee_huf,
        rate.is_active, p_class, p_fridge, p_capacity, p_actor, p_actor
      ) on conflict (vehicle_plate, route_type, valid_from) do nothing returning id into saved_id;
    else
      update settlement.cfg_jitt_vehicle_rates set
        valid_to = rate.valid_to, base_amount_huf = rate.base_amount_huf,
        vehicle_fee_huf = rate.vehicle_fee_huf, is_active = rate.is_active,
        vehicle_class = p_class, fridge_type = p_fridge, fridge_capacity_l = p_capacity,
        updated_by = p_actor, updated_at = clock_timestamp()
      where vehicle_plate = p_plate and route_type = rate.route_type and valid_from = p_start
        and deleted_at is null and updated_at = rate.expected_updated_at
      returning id into saved_id;
    end if;
    if saved_id is null then
      raise exception 'A jármű díjait közben módosították. Töltsd újra a listát.' using errcode = '40001';
    end if;
  end loop;
end;
$$;

revoke all on function settlement.hub_save_vehicle_rates(text,date,text,text,numeric,jsonb,text) from public, anon, authenticated;
grant execute on function settlement.hub_save_vehicle_rates(text,date,text,text,numeric,jsonb,text) to service_role;
notify pgrst, 'reload schema';
commit;
