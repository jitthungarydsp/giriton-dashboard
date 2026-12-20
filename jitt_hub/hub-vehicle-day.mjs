const text=v=>String(v??'').trim();
const normalize=v=>text(v).toUpperCase().replace(/[^A-Z0-9]/g,'');
export function buildHubVehicleDay(shifts,assignments,fleet,routes,people){
 const names=new Map(people.map(p=>[text(p.courier_id),p.courier_name]));
 const assigned=new Map(assignments.map(a=>[text(a.booking_id),a]));
 const available=fleet.filter(f=>f.is_current&&f.status==='AKTIV'&&f.plate_key).map(f=>({plate:normalize(f.plate_key),label:text(f.display_plate)||normalize(f.plate_key),warehouse:text(f.warehouse)}));
 const rows=shifts.filter(s=>s.active===true&&text(s.courier_id)).map(s=>{
  const id=text(s.id),courierId=text(s.courier_id),warehouse=text(s.warehouse_code),plan=assigned.get(id);
  const actual=[...new Set(routes.filter(r=>text(r.courier_id)===courierId&&text(r.warehouse_code)===warehouse).map(r=>normalize(r.vehicle_plate)).filter(Boolean))];
  return {id,courierId,name:names.get(courierId)||'#'+courierId,warehouse,from:text(s.slot_from).slice(0,5),to:text(s.slot_to).slice(0,5),plate:normalize(plan?.plate_key),actual};
 }).sort((a,b)=>a.from.localeCompare(b.from)||a.name.localeCompare(b.name,'hu'));
 return {rows,fleet:available,assignments};
}
export async function hubVehicleDay(date,env,read){
 const limit=5000,common={work_date:'eq.'+date,limit};
 const source=(table,params)=>read(env,'public',table,params);
 const [shifts,assignments,fleet,routes]=await Promise.all([
  source('courier_hub_shift_bookings_raw',{...common,dsp_id:'eq.8',active:'eq.true',select:'id,courier_id,warehouse_code,slot_from,slot_to,active',order:'slot_from.asc,id.asc'}),
  source('hub_shift_vehicle_assignments',{...common,select:'booking_id,work_date,courier_id,warehouse_code,slot_from,slot_to,plate_key',order:'booking_id.asc'}),
  source('vehicle_fleet_registry',{is_current:'eq.true',status:'eq.AKTIV',select:'plate_key,display_plate,warehouse,status,is_current',order:'car_id.asc',limit}),
  source('courier_hub_route_statistics',{...common,dsp_id:'eq.8',select:'courier_id,warehouse_code,vehicle_plate',order:'route_id.asc'})
 ]);
 if([shifts,assignments,fleet,routes].some(a=>a.length>=limit))throw Error('SOURCE_LIMIT');
 const ids=[...new Set(shifts.map(s=>text(s.courier_id)).filter(id=>/^\d+$/.test(id)))];
 const people=ids.length?await source('courier_master',{courier_id:`in.(${ids.join(',')})`,select:'courier_id,courier_name',order:'courier_id.asc',limit}):[];
 if(people.length>=limit)throw Error('SOURCE_LIMIT');
 return buildHubVehicleDay(shifts,assignments,fleet,routes,people);
}
