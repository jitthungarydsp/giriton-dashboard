import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildHubVehicleDay,hubVehicleDay} from '../jitt_hub/hub-vehicle-day.mjs';
test('only active Hub shifts are shown, with saved and daily actual vehicles',()=>{
 const result=buildHubVehicleDay([{id:'a',courier_id:7725,warehouse_code:'BUD1',slot_from:'08:00:00',slot_to:'16:00:00',active:true},{id:'b',courier_id:1,active:false}], [{booking_id:'a',plate_key:'ABC123'}], [{plate_key:'ABC123',display_plate:'ABC-123',warehouse:'BUD1',status:'AKTIV',is_current:true}], [{courier_id:7725,warehouse_code:'BUD1',vehicle_plate:'ABC-123'}], [{courier_id:7725,courier_name:'Nagy István'}]);
 assert.equal(result.rows.length,1);assert.equal(result.rows[0].name,'Nagy István');assert.equal(result.rows[0].plate,'ABC123');assert.deepEqual(result.rows[0].actual,['ABC123']);
});
test('source loading retains Hub bookings as the shift source',async()=>{
 const seen=[];await hubVehicleDay('2026-12-21',{},async(_env,schema,table,params)=>{seen.push({schema,table,params});return []});
 const hub=seen.find(x=>x.table==='courier_hub_shift_bookings_raw');assert.equal(hub.params.work_date,'eq.2026-12-21');assert.equal(hub.params.active,'eq.true');assert.ok(seen.every(x=>x.schema==='public'&&!x.table.includes('muszakpro')));
});

test('matches a booked box by unique courier email, warehouse, date and each listed Hub start',()=>{
 const shifts=['05:45','11:15','15:45','17:00'].map((t,i)=>({id:String(i),work_date:'2026-11-02',courier_id:7725,warehouse_code:'BUD1',slot_from:t,active:true}));
 const boxes=[{work_date:'2026-11-02',warehouse:'BUD1',box_status:'FOGLALT',booked_email:'futar@example.hu',plate_key:'ABC123',source_data:{shifts_json:'["BUD1_5:45","BUD1_11:15","BUD1_15:45"]'}}];
 const people=[{courier_id:7725,email:'futar@example.hu',courier_name:'Futár'}];const result=buildHubVehicleDay(shifts,[],[],[],people,boxes);
 assert.deepEqual(result.rows.map(r=>r.plate),['ABC123','ABC123','ABC123','']);assert.equal(result.rows[0].plateSource,'sheet');
 const other=buildHubVehicleDay([{...shifts[0],work_date:'2026-11-03'}],[],[],[],people,boxes);assert.equal(other.rows[0].plate,'');
});
test('ambiguous identities or conflicting boxes are flagged and never silently attributed',()=>{
 const shifts=[{id:'a',work_date:'2026-11-02',courier_id:1,warehouse_code:'BUD1',slot_from:'08:00',active:true}];
 const box={work_date:'2026-11-02',warehouse:'BUD1',box_status:'FOGLALT',booked_email:'shared@example.hu',plate_key:'ABC123',source_data:{shifts_json:'["BUD1_8:00"]'}};
 const shared=buildHubVehicleDay(shifts,[],[],[],[{courier_id:1,email:'shared@example.hu'},{courier_id:2,email:'shared@example.hu'}],[box]);assert.equal(shared.rows[0].plate,'');assert.equal(shared.rows[0].sheetAmbiguous,true);
 const unique=[{courier_id:1,email:'shared@example.hu'}];const multiple=buildHubVehicleDay(shifts,[],[],[],unique,[box,{...box,plate_key:'DEF456'}]);assert.equal(multiple.rows[0].plate,'');assert.equal(multiple.rows[0].sheetAmbiguous,true);
 const manual=buildHubVehicleDay(shifts,[{booking_id:'a',plate_key:'DEF456'}],[],[],unique,[box]);assert.equal(manual.rows[0].plate,'DEF456');assert.equal(manual.rows[0].sheetPlate,'ABC123');assert.equal(manual.rows[0].sheetConflict,true);
 const unavailable=buildHubVehicleDay(shifts,[],[],[],unique,[box],[],false);assert.equal(unavailable.rows[0].plate,'');assert.equal(unavailable.sheetAvailable,false);
});


test('current MűszakPro snapshot replaces old import, including removals and changed plates',async()=>{
 const headers=['work_date','warehouse','box_id','display_plate','booked_email','box_status','shifts_json'];
 const shift={id:'a',work_date:'2026-12-21',courier_id:7725,warehouse_code:'BUD1',slot_from:'08:00',active:true};
 const imported={work_date:'2026-12-21',warehouse:'BUD1',box_status:'FOGLALT',booked_email:'a@example.hu',plate_key:'OLD123',source_data:{shifts_json:'["BUD1_08:00"]'}};
 let snapshot={headers_json:headers,rows_json:[['2026-12-21','BUD1','1','NEW-123','a@example.hu','FOGLALT','["BUD1_08:00"]'],['2026-12-21','BUD1','2','BUSY-456','other@example.hu','FOGLALT','[]']],last_synced_to_supa_at:'2026-12-20T12:00:00Z'};
 const read=async(_env,_schema,table)=>({courier_hub_shift_bookings_raw:[shift],vehicle_box_schedule:[imported],courier_master:[{courier_id:7725,email:'a@example.hu'}],mp_sheet_snapshots:[snapshot]}[table]||[]);
 let result=await hubVehicleDay('2026-12-21',{},read);assert.equal(result.rows[0].plate,'NEW123');assert.deepEqual(result.occupiedPlates,['NEW123','BUSY456']);assert.equal(result.boxSource,'muszakpro');assert.equal(result.sheetSyncedAt,snapshot.last_synced_to_supa_at);
 snapshot={...snapshot,rows_json:[]};result=await hubVehicleDay('2026-12-21',{},read);assert.equal(result.rows[0].plate,'');
 snapshot={headers_json:['invalid'],rows_json:[]};result=await hubVehicleDay('2026-12-21',{},read);assert.equal(result.rows[0].plate,'OLD123');assert.equal(result.boxSource,'import');
});

test('today uses a fresh live vehicle for the same courier and warehouse, ahead of older route statistics',async()=>{
 const now=new Date('2026-12-28T07:10:00Z');
 const shift={id:'a',work_date:'2026-12-28',courier_id:9862,warehouse_code:'BUD1',slot_from:'08:45',active:true};
 let live=[{courier_id:9862,warehouse_code:'BUD1',vehicle_plate:'NEW-152',fetched_at:'2026-12-28T07:05:22Z'},
   {courier_id:9862,warehouse_code:'BUD2',vehicle_plate:'BAD-999',fetched_at:'2026-12-28T07:09:00Z'}];
 const seen=[];const read=async(_env,_schema,table,params)=>{seen.push({table,params});return ({courier_hub_shift_bookings_raw:[shift],courier_hub_route_statistics:[{courier_id:9862,warehouse_code:'BUD1',vehicle_plate:'OLD-123'}],courier_hub_live_monitoring_courier_snapshot_latest:live}[table]||[])};
 let result=await hubVehicleDay('2026-12-28',{},read,now);
 assert.deepEqual(result.rows[0].actual,['NEW152']);assert.equal(result.rows[0].actualSource,'live');assert.equal(result.rows[0].actualObservedAt,'2026-12-28T07:05:22Z');
 assert.match(seen.find(item=>item.table==='courier_hub_live_monitoring_courier_snapshot_latest').params.fetched_at,/^gte\.2026-12-28T06:50/);
 live=[{...live[0],fetched_at:'2026-12-28T06:49:00Z'}];result=await hubVehicleDay('2026-12-28',{},read,now);assert.deepEqual(result.rows[0].actual,['OLD123']);assert.equal(result.rows[0].actualSource,'route_statistics');
 seen.length=0;await hubVehicleDay('2026-12-27',{},read,now);assert.equal(seen.some(item=>item.table==='courier_hub_live_monitoring_courier_snapshot_latest'),false);
});

test('live source failure is explicit while historical route data remains usable',async()=>{
 const now=new Date('2026-12-28T07:10:00Z');const read=async(_env,_schema,table)=>{
  if(table==='courier_hub_live_monitoring_courier_snapshot_latest')throw Error('offline');
  return ({courier_hub_shift_bookings_raw:[{id:'a',work_date:'2026-12-28',courier_id:1,warehouse_code:'BUD1',active:true}],courier_hub_route_statistics:[{courier_id:1,warehouse_code:'BUD1',vehicle_plate:'ABC123'}]}[table]||[]);
 };
 const result=await hubVehicleDay('2026-12-28',{},read,now);assert.equal(result.liveAvailable,false);assert.deepEqual(result.rows[0].actual,['ABC123']);assert.equal(result.rows[0].actualSource,'route_statistics');
});
test('a fresh observation from the previous Budapest day is not attributed after midnight',async()=>{
 const now=new Date('2026-12-27T23:05:00Z');
 const read=async(_env,_schema,table)=>({courier_hub_shift_bookings_raw:[{id:'a',work_date:'2026-12-28',courier_id:1,warehouse_code:'BUD1',active:true}],courier_hub_live_monitoring_courier_snapshot_latest:[{courier_id:1,warehouse_code:'BUD1',vehicle_plate:'OLD123',fetched_at:'2026-12-27T22:55:00Z'}]}[table]||[]);
 const result=await hubVehicleDay('2026-12-28',{},read,now);assert.deepEqual(result.rows[0].actual,[]);assert.equal(result.rows[0].actualSource,'');
});
