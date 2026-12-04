export function buildVehicleCalendar(boxes, fleet) {
  const active = fleet.filter(car => car.plate_key && car.status === 'AKTIV');
  const warehouses = [...new Set(active.map(car => car.warehouse).filter(Boolean))].sort();
  const days = new Map();
  for (const box of boxes) {
    if (!days.has(box.work_date)) days.set(box.work_date, {warehouses:new Set(), assigned:new Map()});
    const day = days.get(box.work_date);
    day.warehouses.add(box.warehouse);
    if (box.box_status !== 'FOGLALT' || !box.plate_key) continue;

    if (!day.assigned.has(box.plate_key)) day.assigned.set(box.plate_key, new Set());
    day.assigned.get(box.plate_key).add(box.warehouse);
  }

  return Object.fromEntries([...days].map(([date, day]) => {
    const assigned = [...day.assigned.keys()].sort().map(plate => ({
      plate, warehouses:[...day.assigned.get(plate)].sort(),
    }));
    const unassigned = new Set(active
      .filter(car => day.warehouses.has(car.warehouse) && !day.assigned.has(car.plate_key))
      .map(car => car.plate_key));
    return [date, {
      assigned, unassigned:[...unassigned].sort(),
      missingWarehouses:warehouses.filter(warehouse => !day.warehouses.has(warehouse)),
    }];
  }));
}

export async function vehicleCalendar(month, env, read) {
  const start = `${month}-01`;
  const end = new Date(`${start}T00:00:00Z`);
  end.setUTCMonth(end.getUTCMonth() + 1);
  const limit = 10000;
  const [boxes, fleet] = await Promise.all([
    read(env,'public','vehicle_box_schedule',{
      and:`(work_date.gte.${start},work_date.lt.${end.toISOString().slice(0,10)})`,
      is_current:'eq.true', select:'work_date,warehouse,plate_key,box_status',
      order:'work_date.asc,warehouse.asc,box_id.asc', limit,
    }),
    read(env,'public','vehicle_fleet_registry',{
      is_current:'eq.true', status:'eq.AKTIV', select:'plate_key,warehouse,status', order:'car_id.asc', limit,
    }),
  ]);
  if ([boxes,fleet].some(rows => rows.length === limit)) throw new Error('Vehicle calendar source limit reached.');
  return buildVehicleCalendar(boxes,fleet);
}
