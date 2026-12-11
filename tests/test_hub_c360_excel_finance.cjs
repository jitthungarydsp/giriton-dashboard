const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

test('Courier 360 finance loads only the selected courier Hub Excel row',async()=>{
 const source=fs.readFileSync('jitt_hub/courier360.js','utf8');
 const helpers=source.slice(source.indexOf('function c360HubExcelFinance('),source.indexOf('function c360Finance(p)'));
 const p={courier:{id:6909},periodStart:'2026-11-01',financeSnapshot:{items:[{amount_value:999999}]}};
 const urls=[];
 const context={courier360State:{tab:'finance',payload:p},Date,URLSearchParams,
  c360ActiveFinanceStep:()=>'settlement',c360ObserveFinanceSticky:()=>{},esc:String,huf:value=>value+' Ft',c360Missing:text=>text,
  renderHubExcelFinanceCards:row=>'Excel amount '+row.finalAmountHuf,
  $:()=>null,
  dailyWorkbenchMarkup:data=>'Excel amount '+data.row.finalAmountHuf,
  api:async url=>{urls.push(url);return {month:'2026-11',courier:'6909',state:'snapshot',row:{courierId:6909,source:'Excel',finalAmountHuf:123}};}};
 vm.createContext(context);vm.runInContext(helpers,context);
 await context.c360LoadHubExcelFinance(p);
 assert.match(urls[0],/hub-finance-workbench\?month=2026-11&courier=6909/);
 assert.equal(p.hubExcelFinance.row.finalAmountHuf,123);
 assert.match(context.c360HubExcelFinance(p),/Excel amount 123/);
 await context.c360LoadHubExcelFinance(p);assert.equal(urls.length,1);
 p.hubExcelFinanceFetchedAt=0;context.api=async()=>({month:'2026-11',courier:'6909',row:undefined});
 await context.c360LoadHubExcelFinance(p);
 assert.match(context.c360HubExcelFinance(p),/nincs feltöltött Hub Excel/);
 assert.equal(p.hubExcelFinance.row,undefined);
 p.hubExcelFinanceFetchedAt=0;context.api=async()=>{throw Error('HTTP 503');};
 await context.c360LoadHubExcelFinance(p);
 assert.match(context.c360HubExcelFinance(p),/HTTP 503/);
 assert.match(context.c360HubExcelFinance(p),/data-c360-excel-finance-refresh/);
});
