import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildHubVehicleDay,hubVehicleDay} from '../jitt_hub/hub-vehicle-day.mjs';
test('only active Hub shifts are shown, with saved and daily actual vehicles',()=>{
 const result=buildHubVehicleDay([{id:'a',courier_id:7725,warehouse_code:'BUD1',slot_from:'08:00:00',slot_to:'16:00:00',active:true},{id:'b',courier_id:1,active:false}], [{booking_id:'a',plate_key:'ABC123'}], [{plate_key:'ABC123',display_plate:'ABC-123',warehouse:'BUD1',status:'AKTIV',is_current:true}], [{courier_id:7725,warehouse_code:'BUD1',vehicle_plate:'ABC-123'}], [{courier_id:7725,courier_name:'Nagy István'}]);
 assert.equal(result.rows.length,1);assert.equal(result.rows[0].name,'Nagy István');assert.equal(result.rows[0].plate,'ABC123');assert.deepEqual(result.rows[0].actual,['ABC123']);
});
test('source loading never uses MűszakPro and filters Hub bookings by day',async()=>{
 const seen=[];await hubVehicleDay('2026-12-21',{},async(_env,schema,table,params)=>{seen.push({schema,table,params});return []});
 const hub=seen.find(x=>x.table==='courier_hub_shift_bookings_raw');assert.equal(hub.params.work_date,'eq.2026-12-21');assert.equal(hub.params.active,'eq.true');assert.ok(seen.every(x=>x.schema==='public'&&!x.table.includes('muszakpro')));
});
