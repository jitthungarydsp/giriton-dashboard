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

test('Effective plate tariffs expose saved vehicle and fridge settings on the route', () => {
 const [rule] = [{id:'override',vehicle_plate:'ABC123',route_type:'regional',valid_from:'2026-11-01',
   base_amount_huf:11000,vehicle_fee_huf:6000,vehicle_class:'L1',fridge_type:'passive',fridge_capacity_l:383.2}];
 const price = ctx.monthlyRoutePrice('2026-11-02','Régió','MEDIUM','Saját flottás','Aktív',330,[rule],'ABC123');
 assert.equal(price.vehicleSize,'L1');
 assert.equal(price.fridgeType,'Passzív');
 assert.equal(price.fridgeCapacity,383.2);
 assert.equal(price.netBaseFeeHuf,5000);
});

test('Indexed vehicle lookup preserves date, priority and missing-plate pricing',()=>{
 const rules=[
  {id:'1',vehicle_plate:'ABC123',route_type:'normal',valid_from:'2026-01-01',priority:100,base_amount_huf:9000,vehicle_fee_huf:2000,is_active:true},
  {id:'2',vehicle_plate:'ABC123',route_type:'normal',valid_from:'2026-11-01',priority:20,base_amount_huf:12000,vehicle_fee_huf:3000,is_active:true},
  {id:'3',vehicle_plate:'ABC123',route_type:'express',valid_from:'2026-11-01',priority:20,base_amount_huf:6000,vehicle_fee_huf:1000,is_active:true},
  {id:'4',vehicle_plate:'XYZ123',route_type:'normal',valid_from:'2026-01-01',priority:10,base_amount_huf:20000,vehicle_fee_huf:5000,is_active:false},
 ];
 const index=ctx.monthlyVehicleRuleIndex(rules);
 for(const day of ['2025-12-01','2026-10-01','2026-11-01'])for(const plate of ['ABC-123','XYZ123','MISSING'])for(const type of ['City','Expressz','Régió']){
  const args=[day,type,null,null,null,null,rules,plate];
  assert.deepEqual(ctx.monthlyRoutePrice(...args,index),ctx.monthlyRoutePrice(...args));
 }
});

const databaseRuntime = process.env.PGLITE_TEST_RUNTIME;
test('Grouped vehicle rate saving is atomic and protects prior versions', {skip:!databaseRuntime}, async () => {
 const {PGlite} = require(databaseRuntime);
 const db = new PGlite();
 try {
  await db.exec('create role anon; create role authenticated; create role service_role; create schema settlement; create table public."HUB_INVOICE_RAW"(id uuid primary key);');
  for (const file of ['hub_finance_excel_parameters_v2.sql','vehicle_plate_rates_v2.sql','hub_vehicle_rate_editor.sql']) {
   await db.exec(fs.readFileSync('sql/'+file,'utf8').replace(/^\uFEFF/,''));
  }
  const routeTypes = ['normal','regional','express'];
  const start = '2027-01-01';
  const save = (day, rows) => db.query("select settlement.hub_save_vehicle_rates('TEST711',$1,'L1','active',330,$2,'test')", [day,JSON.stringify(rows)]);
  const rates = routeTypes.map(route_type => ({route_type,base_amount_huf:10000,vehicle_fee_huf:2500,is_active:true}));
  await save('2026-12-01',rates);
  await save(start,rates);
  const read = day => db.query("select route_type,base_amount_huf,vehicle_class,fridge_type,fridge_capacity_l,updated_at::text from settlement.cfg_jitt_vehicle_rates where vehicle_plate='TEST711' and valid_from=$1 order by route_type",[day]).then(result=>result.rows);
  const initial = await read(start);
  assert.equal(initial.length,3);
  assert(initial.every(row=>row.vehicle_class==='L1'&&row.fridge_type==='active'&&Number(row.fridge_capacity_l)===330));
  const edits = rates.map(rate => ({...rate,base_amount_huf:11000,expected_updated_at:initial.find(row=>row.route_type===rate.route_type).updated_at}));
  await assert.rejects(save(start,edits.map(rate=>rate.route_type==='regional'?{...rate,expected_updated_at:'2000-01-01T00:00:00Z'}:rate)), /közben módosították/);
  assert.deepEqual(await read(start),initial);
  await save(start,edits);
  assert((await read(start)).every(row=>row.base_amount_huf===11000));
  assert((await read('2026-12-01')).every(row=>row.base_amount_huf===10000));
 } finally {
  await db.close();
 }
});
