import {test} from 'node:test';
import assert from 'node:assert/strict';
import {databasePerformance} from '../jitt_hub/courier-performance-db.mjs';
const q={type:'summary',from:'2026-12-03',to:'2026-12-31',warehouse:'2'};
test('database summary counts routes and only unique evaluated shifts',()=>{
 const routes=[{courier_id:6909,courier_name:'Teszt',route_id:1,orders:15,late_stop_count:1},{courier_id:6909,route_id:2,orders:10,late_stop_count:0}];
 const shift={courier_id:6909,work_date:'2026-12-03',shift_start:'05:15',shift_end:'09:45',raw_shift:{plannedStart:'05:15',plannedEnd:'09:45',evaluation:'OK'}};
 const shifts=[shift,{...shift,updated_at:'2027-01-01'}, {...shift,work_date:'2026-12-04',raw_shift:{...shift.raw_shift,evaluation:'NOT_EVALUATED'}}];
 const p=databasePerformance(q,routes,shifts).couriers[0];assert.equal(p.routeCount,2);assert.equal(p.orderCount,25);assert.equal(p.delayedOrderCount,1);assert.equal(p.shiftCount,1);assert.equal(p.pctOfDelayedOrders,.04);
 assert.equal(databasePerformance({...q,type:'shifts'},[],shifts).shifts.length,2);
});
test('database projection excludes financial fields and does not invent delay data',()=>{
 const result=databasePerformance({...q,type:'routes'},[{route_id:1,work_date:'2026-12-03',orders:4,customer_tips_huf:999}],[]);
 assert.equal(result.routes[0].avgDelayMinutes,null);assert.equal(result.routes[0].customer_tips_huf,undefined);
});

test('route detail uses stored performance values when available',()=>{
 const result=databasePerformance({...q,type:'routes'},[{route_id:1,work_date:'2026-12-03',orders:4}],[],[{route_id:1,raw_route:{avgDelayMinutes:-14.5,finalDelayMinutes:9,deliveredCount:3}}]);
 assert.equal(result.routes[0].avgDelayMinutes,-14.5);assert.equal(result.routes[0].finalDelayMinutes,9);assert.equal(result.routes[0].deliveredCount,3);
});
