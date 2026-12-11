const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('jitt_hub/worker.js','utf8');
test('Dashboard loads only compact latest finance totals, without historic metadata or detail requests',async()=>{
 const calls=[];const ctx={SETTLEMENT_SCHEMA:'settlement',key:v=>String(v||''),supabaseFetch:async(env,schema,table,params)=>{
  calls.push({table,params});return [{id:'latest',courier_id:'6909',version:7,metadata:{payable_total:123},amounts:{payable:123,base:9000}}];}};
 vm.createContext(ctx);vm.runInContext(source.slice(source.indexOf('async function loadLatestFinanceSnapshots'),source.indexOf('function snapshotAmountMap')),ctx);
 const rows=await ctx.loadLatestFinanceSnapshots({},'2026-11-01',undefined,{amountsOnly:true});
 assert.equal(calls.length,1);assert.equal(calls[0].table,'rpc/hub_dashboard_finance_totals');
 assert.equal(rows[0].version,7);assert.equal(rows[0].items.find(item=>item.item_key==='payable').amount_value,123);
});
