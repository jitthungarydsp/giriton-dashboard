const text=v=>String(v??'').trim();
const normalize=v=>text(v).toUpperCase().replace(/[^A-Z0-9]/g,'');
const email=v=>text(v).toLowerCase();
const time=value=>{const m=text(value).match(/(?:^|[^\d])(\d{1,2}):(\d{2})(?:\D|$)/);return m&&+m[1]<24&&+m[2]<60?m[1].padStart(2,'0')+':'+m[2]:''};
const localDay=value=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Budapest',year:'numeric',month:'2-digit',day:'2-digit'}).format(value);
const LIVE_MAX_AGE_MS=20*60*1000;
function boxShifts(box){
 const value=box.source_data?.shifts_json;
 try { const list=typeof value==='string'?JSON.parse(value):value;return Array.isArray(list)?list.map(time).filter(Boolean):[]; } catch{return []}
}
export function buildHubVehicleDay(shifts,assignments,fleet,routes,people,boxes=[],identities=[],sourceStatus=true,liveRows=[]){
 const names=new Map(people.map(p=>[text(p.courier_id),p.courier_name]));
 const assigned=new Map(assignments.map(a=>[text(a.booking_id),a]));
 const emailOwners=new Map(),idEmails=new Map();
 for(const row of [...people,...identities,...shifts]){
  const id=text(row.courier_id),address=email(row.email);if(!id||!address)continue;
  if(!emailOwners.has(address))emailOwners.set(address,new Set());emailOwners.get(address).add(id);
  if(!idEmails.has(id))idEmails.set(id,new Set());idEmails.get(id).add(address);
 }
 const available=fleet.filter(f=>f.is_current&&f.status==='AKTIV'&&f.plate_key).map(f=>({plate:normalize(f.plate_key),label:text(f.display_plate)||normalize(f.plate_key),warehouse:text(f.warehouse)}));
 const rows=shifts.filter(s=>s.active===true&&text(s.courier_id)).map(s=>{
  const id=text(s.id),courierId=text(s.courier_id),warehouse=text(s.warehouse_code),plan=assigned.get(id),start=time(s.slot_from);
  const possible=boxes.filter(b=>text(b.work_date)===text(s.work_date)&&text(b.warehouse)===warehouse&&text(b.box_status).toUpperCase()==='FOGLALT'&&email(b.booked_email)&&idEmails.get(courierId)?.has(email(b.booked_email))&&boxShifts(b).includes(start));
  const trusted=possible.filter(b=>emailOwners.get(email(b.booked_email))?.size===1);
  const plates=[...new Set(trusted.map(b=>normalize(b.plate_key)).filter(Boolean))];
  const ambiguous=possible.length!==trusted.length||plates.length>1||trusted.some(b=>!normalize(b.plate_key));
  const imported=sourceStatus&&!ambiguous&&plates.length===1?plates[0]:'';
  const manual=normalize(plan?.plate_key),plate=manual||imported;
  const live=liveRows.filter(r=>text(r.courier_id)===courierId&&text(r.warehouse_code)===warehouse&&normalize(r.vehicle_plate)).sort((a,b)=>Date.parse(b.fetched_at)-Date.parse(a.fetched_at))[0];
  const actual=live?[normalize(live.vehicle_plate)]:[...new Set(routes.filter(r=>text(r.courier_id)===courierId&&text(r.warehouse_code)===warehouse).map(r=>normalize(r.vehicle_plate)).filter(Boolean))];
  return {id,courierId,name:names.get(courierId)||text(s.courier_name)||'#'+courierId,warehouse,from:start,to:text(s.slot_to).slice(0,5),plate,plateSource:manual?'hub':imported?'sheet':'',sheetPlate:imported,sheetAmbiguous:possible.length>0&&(ambiguous||!sourceStatus),sheetConflict:!!(manual&&imported&&manual!==imported),identityUnknown:!idEmails.get(courierId)?.size||!sourceStatus,actual,actualSource:live?'live':actual.length?'route_statistics':'',actualObservedAt:live?.fetched_at||null};
 }).sort((a,b)=>a.from.localeCompare(b.from)||a.name.localeCompare(b.name,'hu'));
 const sheetSyncedAt=boxes.map(b=>text(b.last_seen_at)).filter(Boolean).sort().at(-1)||null;
 return {rows,fleet:available,assignments,sheetAvailable:sourceStatus,sheetSyncedAt};
}
// MűszakPro synchronizes whole worksheets as header + row matrices.
export function parseFleetSnapshot(snapshot, required){
 if(!snapshot||!Array.isArray(snapshot.headers_json)||!Array.isArray(snapshot.rows_json))throw Error('INVALID_FLEET_SNAPSHOT');
 const headers=snapshot.headers_json.map(text);
 if(new Set(headers.filter(Boolean)).size!==headers.filter(Boolean).length||required.some(k=>!headers.includes(k)))throw Error('INVALID_FLEET_SNAPSHOT_HEADERS');
 return snapshot.rows_json.filter(Array.isArray).map(cells=>Object.fromEntries(headers.map((h,i)=>[h,cells[i]??'']).filter(([h])=>h)));
}
function snapshotBoxes(snapshot,date){
 return parseFleetSnapshot(snapshot,['work_date','warehouse','box_id','display_plate','booked_email','box_status','shifts_json'])
  .filter(row=>text(row.work_date).slice(0,10)===date)
  .map(row=>({...row,plate_key:normalize(text(row.display_plate).split('(')[0]),source_data:row,last_seen_at:snapshot.last_synced_to_supa_at}));
}
export async function hubVehicleDay(date,env,read,now=new Date()){
 const limit=5000,common={work_date:'eq.'+date,limit};
 const source=(table,params)=>read(env,'public',table,params);
 const isToday=date===localDay(now),cutoff=new Date(now.getTime()-LIVE_MAX_AGE_MS).toISOString();
 const [shifts,assignments,fleet,routes,importedBoxes,people,identityResult,snapshotResult,liveResult]=await Promise.all([
  source('courier_hub_shift_bookings_raw',{...common,dsp_id:'eq.8',active:'eq.true',select:'id,work_date,courier_id,courier_name,email,warehouse_code,slot_from,slot_to,active',order:'slot_from.asc,id.asc'}),
  source('hub_shift_vehicle_assignments',{...common,select:'booking_id,work_date,courier_id,warehouse_code,slot_from,slot_to,plate_key',order:'booking_id.asc'}),
  source('vehicle_fleet_registry',{is_current:'eq.true',status:'eq.AKTIV',select:'plate_key,display_plate,warehouse,status,is_current',order:'car_id.asc',limit}),
  source('courier_hub_route_statistics',{...common,dsp_id:'eq.8',select:'courier_id,warehouse_code,vehicle_plate',order:'route_id.asc'}),
  source('vehicle_box_schedule',{...common,is_current:'eq.true',select:'work_date,warehouse,box_id,plate_key,booked_email,box_status,source_data,last_seen_at',order:'warehouse.asc,box_id.asc'}),
  source('courier_master',{select:'courier_id,courier_name,email',order:'courier_id.asc',limit}),
  source('courier_hub_courier_identity_raw',{dsp_id:'eq.8',select:'courier_id,email',order:'courier_id.asc',limit}).then(rows=>({rows,ok:true}),()=>({rows:[],ok:false})),
  source('mp_sheet_snapshots',{sheet_name:'eq.BOX_NAPI',select:'sheet_name,headers_json,rows_json,last_synced_to_supa_at',limit:2}).then(rows=>({rows,ok:true}),()=>({rows:[],ok:false})),
  isToday?source('courier_hub_live_monitoring_courier_snapshot_latest',{dsp_id:'eq.8',fetched_at:'gte.'+cutoff,select:'courier_id,warehouse_code,vehicle_plate,fetched_at',order:'fetched_at.desc',limit}).then(rows=>({rows,ok:rows.length<limit}),()=>({rows:[],ok:false})):Promise.resolve({rows:[],ok:null}),
 ]);
 if([shifts,assignments,fleet,routes,importedBoxes,people].some(a=>a.length>=limit))throw Error('SOURCE_LIMIT');
 const sourceStatus=identityResult.ok&&identityResult.rows.length<limit;
 let boxes=importedBoxes,boxSource='import';
 try {
  if(snapshotResult.ok&&snapshotResult.rows.length===1){boxes=snapshotBoxes(snapshotResult.rows[0],date);boxSource='muszakpro';}
 } catch {boxSource='import';}
 const recentLive=liveResult.ok?liveResult.rows.filter(row=>{const at=Date.parse(row.fetched_at);return Number.isFinite(at)&&at>=now.getTime()-LIVE_MAX_AGE_MS&&at<=now.getTime()+60000&&localDay(new Date(at))===date;}):[];
 const result=buildHubVehicleDay(shifts,assignments,fleet,routes,people,boxes,identityResult.rows,sourceStatus,recentLive);
 result.occupiedPlates=[...new Set(boxes.filter(row=>text(row.work_date)===date&&text(row.box_status).toUpperCase()==='FOGLALT').map(row=>normalize(row.plate_key)).filter(Boolean))];
 result.liveAvailable=liveResult.ok;
 result.boxSource=boxSource;
 if(boxSource==='muszakpro')result.sheetSyncedAt=text(snapshotResult.rows[0].last_synced_to_supa_at)||null;
 return result;
}
