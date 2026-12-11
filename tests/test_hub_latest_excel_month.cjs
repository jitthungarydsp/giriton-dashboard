const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('jitt_hub/worker.js','utf8');
test('Latest Hub workbook month takes precedence over current date and old DevTest processing runs',async()=>{
 const calls=[],ctx={PUBLIC_SCHEMA:'public',SETTLEMENT_SCHEMA:'settlement',supabaseFetch:async(env,schema,table,params)=>{calls.push({table,params});return [{settlement_month:'2026-11-01'}];}};
 vm.createContext(ctx);vm.runInContext(source.slice(source.indexOf('async function latestHubExcelMonth'),source.indexOf('async function dailyOpenSettlements')),ctx);
 assert.equal(await ctx.latestDailySettlementMonth({}),'2026-11');assert.equal(calls.length,1);
 assert.equal(calls[0].table,'hub_finance_workbook');assert.equal(calls[0].params['HUB_INVOICE_RAW.deleted_at'],'is.null');
 assert.equal(calls[0].params.order,'created_at.desc,id.desc');
});
test('Courier profile uses returned settlement month and operational controls do not overwrite it',()=>{
 const ui=fs.readFileSync('jitt_hub/courier360.js','utf8');
 assert(ui.includes("courier360State.month=month||''"));assert(ui.includes('courier360State.month=p.periodStart.slice(0,7)'));
 const handler=ui.slice(ui.indexOf("}else if(id==='c360-date')"),ui.indexOf("let c360FinanceStickyObserver"));
 assert(!handler.includes('courier360State.month=value.slice(0,7)'));
 assert(!handler.includes('courier360State.month=value;'));
});
