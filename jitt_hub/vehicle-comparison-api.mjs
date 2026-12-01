const clean = value => String(value ?? '').trim();
const emailKey = value => clean(value).toLowerCase();
const plateKey = value => clean(value).toUpperCase().replace(/[^A-Z0-9]/g, '');

export function compareVehicles(boxes, routes, identities, bookings) {
  const people = new Map(), groups = new Map();
  for (const row of [...identities, ...bookings]) {
    const email = emailKey(row.email), id = clean(row.courier_id);
    if (!email || !id) continue;
    const matches = people.get(email) || new Map();
    matches.set(id, row.courier_name || row.name_without_identifier || matches.get(id));
    people.set(email, matches);
  }
  function group(date, warehouse, id, name, email) {
    const key = JSON.stringify([date, warehouse, id || email]);
    if (!groups.has(key)) groups.set(key, {date,warehouse,courierId:id,courierName:name || email || '#'+id,planned:[],actual:[]});
    const result = groups.get(key);
    if (name) result.courierName = name;
    return result;
  }
  for (const box of boxes) {
    const email = emailKey(box.booked_email || box.dedicated_email);
    if (!email) continue;
    const matches = people.get(email);
    const [id,name] = matches?.size === 1 ? [...matches][0] : ['',null];
    const row = group(box.work_date,box.warehouse,id,name,email);
    row.planned.push({plate:box.plate_key,label:box.display_plate,boxId:box.box_id});
  }
  for (const route of routes) {
    const id = clean(route.courier_id), plate = plateKey(route.vehicle_plate);
    if (!id) continue;
    const row = group(route.work_date,route.warehouse_code,id,route.courier_name);
    if (!row.actual.some(item=>item.routeId===route.route_id && item.plate===plate))
      row.actual.push({plate,routeId:route.route_id});
  }
  return [...groups.values()].map(row=>{
    const planned = new Set(row.planned.map(item=>item.plate).filter(Boolean));
    const actual = new Set(row.actual.map(item=>item.plate).filter(Boolean));
    let status;
    if (!row.courierId) status='unlinked';
    else if (!row.planned.length) status='no-plan';
    else if (!row.actual.length) status='no-actual';
    else if (!planned.size || !actual.size) status='no-plate';
    else if ([...actual].some(plate=>!planned.has(plate))) status='different';
    else if (row.actual.some(item=>!item.plate)) status='no-plate';
    else status='match';
    return {...row,status};
  }).sort((a,b)=>b.date.localeCompare(a.date)||clean(a.warehouse).localeCompare(clean(b.warehouse))||a.courierName.localeCompare(b.courierName,'hu'));
}

export async function vehicleComparison(params, env, read) {
  const {from,to} = params;
  const limit=6000;
  const range={and:`(work_date.gte.${from},work_date.lte.${to})`,limit};
  const source=(table, filters)=>read(env,'public',table,filters);
  const datasets=await Promise.all([
    source('vehicle_box_schedule',{...range,is_current:'eq.true',select:'work_date,warehouse,box_id,plate_key,display_plate,booked_email,dedicated_email',order:'work_date.asc,warehouse.asc,box_id.asc'}),
    source('courier_hub_route_statistics',{...range,departed_at:'not.is.null',select:'work_date,warehouse_code,courier_id,courier_name,route_id,vehicle_plate',order:'work_date.asc,route_id.asc,warehouse_id.asc,dsp_id.asc,courier_id.asc'}),
    source('vw_courier_hub_courier_identity',{limit,select:'email,courier_id,name_without_identifier',order:'courier_id.asc,warehouse_code.asc,email.asc'}),
    source('raw_muszakpro_bookings',{...range,select:'email,courier_id,courier_name',order:'id.asc'}),
  ]);
  if (datasets.some(rows=>rows.length===limit)) throw new Error('Forráslimitet elérte a lekérdezés.');
  return compareVehicles(...datasets);
}
