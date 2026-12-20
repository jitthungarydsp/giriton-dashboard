import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildShiftHistory,selectMuszakproEvents} from '../jitt_hub/courier360-shift-history.mjs';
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

test('MűszakPro details resolve member, date and shift without attributing another courier',()=>{
 const email='courier@example.hu',date='2026-12-21';
 const rows=[
  {action_type:'FOGLALÁS (BOX)',details_text:'Box: BOX_BUD1_20261221_1, Futár: courier@example.hu, Műszak: BUD1_08:00',timestamp_text:'2026.12.19. 10:14:35'},
  {action_type:'TÖRLÉS',actor_email:email,details_text:'Dátum: 2026-12-21, Raktár: BUD1, Műszak: 08:00, Futár: other@example.hu'},
  {action_type:'TÖRLÉS',email,work_date:date,shift_text:'BUD1_08:00',warehouse:'BUD1',created_at:'2026-12-20T08:00:00Z'},
  {action_type:'TÖRLÉS',email,work_date:'2026-12-22',shift_text:'BUD1_08:00'}
 ];
 const selected=selectMuszakproEvents(rows,[email],date);assert.equal(selected.length,2);
 const shift=buildShiftHistory({changes:selected}).shifts[0];assert.equal(shift.time,'08:00');assert.equal(shift.events.length,2);assert.equal(shift.events.find(e=>e.label==='MűszakPro: FOGLALÁS (BOX)').at.value,'2026-12-19T10:14:35');assert.equal(shift.events.find(e=>e.label==='MűszakPro: TÖRLÉS').at,null);
});

test('booking recorder and log actor are labelled without treating ingestion as event time',()=>{
 const result=buildShiftHistory({bookings:[{warehouse:'BUD2',shift_text:'BUD2_08:30',timestamp_text:'2026.12.18. 11:10:00',admin_recorder:'Munkatárs'}],changes:[{warehouse:'BUD2',shift_text:'BUD2_08:30',action_type:'MÓDOSÍTÁS',actor_email:'admin@example.hu',details_text:'változás'}]});
 assert.match(result.shifts[0].events.find(e=>e.source==='MűszakPro').detail,/Rögzítette: Munkatárs/);
 const change=result.shifts[0].events.find(e=>e.source==='MűszakPro napló');assert.equal(change.at,null);assert.match(change.detail,/Indította: admin@example.hu/);
});
