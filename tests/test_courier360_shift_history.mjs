import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildShiftHistory} from '../jitt_hub/courier360-shift-history.mjs';
test('timeline uses actual source timestamps, separates shifts and never invents deletion',()=>{
 const history=buildShiftHistory({bookings:[{warehouse:'BUD2',shift_text:'BUD2_8:30',timestamp_text:'2026.12.18. 12:00:00',status:'ACTIVE'},{warehouse:'BUD2',shift_text:'BUD2_15:45',timestamp_text:'2026.12.19. 09:00:00',status:'ACTIVE'}],
 hub:[{warehouse_code:'BUD2',slot_from:'08:30:00',active:false,first_seen_at:'2026-12-19T00:38:00Z',deleted_at:'2026-12-20T07:08:42Z'}],
 deletions:[{warehouse:'BUD2',shift_text:'BUD2_8:30',requested_at_text:'2026.12.19. 10:14:35',deletion_status:'not_found',processed_at:'2026-12-20T07:08:42Z'}],
 logs:[{warehouse:'BUD2',shift_start:'08:30',status:'COURIER_ADDED',message:'Ok',created_at:'2026-12-18T10:00:00Z',response_json:{booking_engine:'hub_api',run_url:'https://evil.example/x'}}],availability:{'Hub foglalások':true}});
 assert.equal(history.shifts.length,2);const shift=history.shifts[0];assert.equal(shift.time,'08:30');assert.equal(shift.states.hub,'Utolsó adat szerint nem aktív');
 assert.ok(shift.events.some(e=>e.label==='Törlési kérés rögzítve'&&e.at.value==='2026-12-19T10:14:35'));
 assert.ok(shift.events.some(e=>e.label==='Aktív Hub-foglalás nem található'&&/nem feltétlenül/.test(e.detail)));
 assert.ok(!shift.events.some(e=>e.label==='Hub-törlés sikeres'));assert.equal(shift.events.find(e=>e.label==='Hub-foglalás visszaigazolva').url,'');
 assert.equal(history.shifts[1].states.hub,'Nincs igazolt adat');
});
test('unknown time events remain unassigned and no inferred shift is created',()=>{
 const history=buildShiftHistory({deletions:[{warehouse:'BUD2',shift_text:'ismeretlen',deletion_status:'error',processed_at:'2026-12-19T00:00:00Z'}]});
 assert.equal(history.shifts.length,0);assert.equal(history.unmatched.length,2);
});
