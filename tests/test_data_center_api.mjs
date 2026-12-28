import assert from 'node:assert/strict';
import {searchDatabase} from '../jitt_hub/database-search-api.mjs';

const routeRows=Array.from({length:75},(_,i)=>({work_date:'2026-12-10',route_id:i+1,courier_id:i%2+1,courier_name:i%2?'Második':'Első',warehouse_code:i%2?'BUD2':'BUD1',orders:2,stops:i===0?null:3,tip_huf:100}));
let fail=false;
const deps={
  read:async (_env,_schema,table)=>{
    if(fail&&table==='pwa_atm_payment')throw Error('offline');
    if(table==='courier_hub_route_statistics')return routeRows;
    return [];
  },
  loadRobot:async ()=>[],midnight:day=>day+'T00:00:00Z',
  respond:(body,status=200)=>({body,status}),
};
const run=(params)=>searchDatabase(new URL('https://example.test/?'+new URLSearchParams({source:'all',from:'2026-12-01',to:'2026-12-28',...params})),{},deps);
let response=await run({});
assert.equal(response.body.total,75);
assert.equal(response.body.rows.length,50);
response=await run({page:'2'});
assert.equal(response.body.rows.length,25);
response=await run({mode:'stats',metric:'stops',group:'warehouse'});
assert.equal(response.body.value,222);
assert.equal(response.body.missing,1);
assert.equal(response.body.series.length,2);
response=await run({mode:'stats',metric:'count',warehouse:'BUD1'});
assert.equal(response.body.value,38);
response=await run({mode:'export'});
assert.equal(response.body.rows.length,75);
response=await run({q:'elso'});
assert.equal(response.body.total,38);
fail=true;
response=await run({});
assert.equal(response.body.partial,true);
assert.deepEqual(response.body.unavailable,['atm']);
response=await run({mode:'stats'});
assert.equal(response.status,503);
response=await run({mode:'export'});
assert.equal(response.status,503);
response=await run({from:'2026-10-01'});
assert.equal(response.status,400);
console.log('data center API tests passed');
