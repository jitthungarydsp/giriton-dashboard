const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const c={URL,URLSearchParams,Request,Response,fetch,TextEncoder,TextDecoder,Intl,Date,AbortSignal,atob,console};
vm.createContext(c);
vm.runInContext(fs.readFileSync(path.join(__dirname,'..','jitt_hub','worker.js'),'utf8').replace('export default','const worker ='),c);
const rules=[{is_active:true,valid_from:'2026-01-01',route_type:'normal',calculation_unit:'per_route',loyalty_months_required:6,previous_normal_routes_min:25,bonus_amount_huf:500,priority:100,require_advance_booking:true,require_active_relationship:true},
{is_active:true,valid_from:'2026-01-01',route_type:'normal',calculation_unit:'per_route',loyalty_months_required:6,previous_normal_routes_min:45,bonus_amount_huf:1000,priority:100,require_advance_booking:true,require_active_relationship:true}];
const profile={active:true,work_start_date:'2026-01-01'};
const routes=[{completed:true,pricingRouteType:'City'},{completed:true,pricingRouteType:'Régió'},{completed:true,pricingRouteType:'Expressz'}];
const evalRule=(p=profile,b={advance_bookings:45},n=1,r=routes,manual=false)=>c.monthlyLoyaltyResult('2026-11-01',p,b,n,r,rules,manual);
assert.equal(evalRule().amount,2000);
assert.equal(evalRule(profile,{advance_bookings:25},1).amount,1000);
assert.equal(evalRule(profile,{advance_bookings:24},1).amount,0);
assert.equal(evalRule(profile,{advance_bookings:0}).amount,0);
assert.equal(evalRule(profile,null).amount,0);
assert.match(evalRule(profile,null).status,/Hiányzik a havi előfoglalás/);
assert.equal(evalRule(profile,{advance_bookings:-1}).amount,null);
assert.equal(evalRule({...profile,work_start_date:null}).amount,null);
assert.equal(evalRule(profile,{advance_bookings:45},null).amount,null);
assert.equal(evalRule(profile,{advance_bookings:45},0).amount,0);
assert.equal(evalRule(profile,{advance_bookings:45},1,routes,true).amount,0);
assert.equal(evalRule({...profile,work_start_date:'2026-06-02'}).amount,0);
assert.equal(evalRule({...profile,work_start_date:'2026-05-01'}).amount,2000);
const snapshots=c.hubFinanceSnapshotRows({rows:[{courierId:'1',loyaltyBonusHuf:2000,finalAmountHuf:2000}],excelFileName:'test'});
assert.equal(snapshots[0].items.find(x=>x.item_key==='loyalty_bonus').amount_value,2000);
assert.equal(snapshots[0].items.find(x=>x.item_key==='income').amount_value,2000);
(async()=>{
  let bookingQuery;
  c.supabaseFetch=async(_env,_schema,table,params)=>{
    if(table==='courier_master')return [{courier_id:1,...profile}];
    if(table==='hub_loyalty_booking_import'){bookingQuery=params;return [{courier_id:1,advance_bookings:45}];}
    if(table==='cfg_jitt_loyalty_bonus_rules')return rules;
    if(table==='hub_finance_card_item')return [];
    throw Error('Váratlan tábla: '+table);
  };
  c.hubFinanceRpc=async(_env,name,args)=>{
    assert.equal(name,'hub_loyalty_next_routes');assert.equal(args.p_period,'2026-11-01');
    return [{courier_id:'1',completed_routes:1}];
  };
  const actual=await c.monthlyHubLoyalty({},'2026-11-01','2026-12-01',routes.map(r=>({...r,courierId:'1'})),[{courierId:'1',finalAmountHuf:10000}],null);
  assert.equal(bookingQuery.period_start,'eq.2026-11-01');
  assert.equal(actual[0].loyaltyBonusHuf,2000);
  assert.equal(actual[0].finalAmountHuf,12000);
  const fetchWithBookings=c.supabaseFetch;
  c.supabaseFetch=async(env,schema,table,params)=>table==='hub_loyalty_booking_import'?[]:fetchWithBookings(env,schema,table,params);
  for(const total of [10000,null]){
    const [row]=await c.monthlyHubLoyalty({},'2026-11-01','2026-12-01',routes.map(r=>({...r,courierId:'1'})),[{courierId:'1',finalAmountHuf:total}],null);
    assert.equal(row.loyaltyBonusHuf,0);
    assert.equal(row.finalAmountHuf,total);
  }
  console.log('Lojalitási jogosultság, következő hónap és snapshot tesztek sikeresek.');
})().catch(err=>{console.error(err);process.exitCode=1;});
