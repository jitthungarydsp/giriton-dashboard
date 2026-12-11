const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('jitt_hub/worker.js','utf8');
const ctx={key:v=>String(v||'').trim()};vm.createContext(ctx);
vm.runInContext(source.slice(source.indexOf('function monthlyVehicleFleet'),source.indexOf('// Older Hub uploads')),ctx);
test('Plate pricing overrides all fleet, refrigerator and Excel fee classifications',()=>{
 const rules=[{id:'one',vehicle_plate:'ABC123',route_type:'normal',base_amount_huf:12000,vehicle_fee_huf:5000,valid_from:'2026-11-01',is_active:true},
 {id:'two',vehicle_plate:'ABC123',route_type:'normal',base_amount_huf:13000,vehicle_fee_huf:5500,valid_from:'2026-12-01',is_active:true}];
 const price=(day,plate='abc-123')=>ctx.monthlyRoutePrice(day,'City',null,null,null,null,rules,plate);
 assert.equal(price('2026-11-30').netBaseFeeHuf,7000);
 assert.equal(price('2026-12-01').netBaseFeeHuf,7500);
 assert.equal(price('2026-12-01','UNKNOWN').baseFeeHuf,null);
 assert.equal(price('2026-10-31').baseFeeHuf,null);
 rules[1].is_active=false;assert.equal(price('2026-12-01').baseFeeHuf,12000);
 rules[0].valid_to='2026-11-30';assert.equal(price('2026-12-01').baseFeeHuf,null);
});
