const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('finance forecast API rejects unauthenticated and non-admin users before loading financial data',async()=>{
 const c={URL,Request,Response,FormData,File,TextEncoder,TextDecoder,Intl,Date,atob,btoa,crypto:require('node:crypto').webcrypto,console};
 vm.createContext(c);vm.runInContext(fs.readFileSync('jitt_hub/worker.js','utf8').replace('export default','const worker='),c);
 const worker=vm.runInContext('worker',c),env={SUPABASE_SERVICE_ROLE_KEY:'test'};let reads=0;
 c.monthlyFinancialOverview=async()=>{reads++;throw Error('must not fetch')};
 const request=()=>new Request('https://hub.test/api/courier360-finance-forecast?courier=7644&month=2026-12');
 assert.equal((await worker.fetch(request(),env)).status,401);
 for(const role of ['coordinator','supercoordinator','courier']){c.requireDashboardUser=async()=>({user:{role}});assert.equal((await worker.fetch(request(),env)).status,403)}
 c.requireDashboardUser=async()=>({user:{role:'admin'}});assert.equal((await worker.fetch(new Request('https://hub.test/api/courier360-finance-forecast?courier=bad&month=2026-12'),env)).status,400);
 assert.equal((await worker.fetch(new Request('https://hub.test/api/courier360-finance-forecast',{method:'POST'}),env)).status,405);assert.equal(reads,0);
});
test('finance forecast API uses the shared API monthly calculation with the requested courier and published manual items',async()=>{
 const c={URL,URLSearchParams,Request,Response,FormData,File,TextEncoder,TextDecoder,Intl,Date,atob,btoa,crypto:require('node:crypto').webcrypto,console};
 vm.createContext(c);const src=fs.readFileSync('jitt_hub/worker.js','utf8').replace('export default','const worker=').replace("await import('./hub-finance-forecast.mjs')","{calculateFinanceForecast: globalThis.mockForecast}").replaceAll("await import('./functions/jobs-api.mjs')","{financeForecastDailySyncStatus: globalThis.mockSyncStatus}");vm.runInContext(src,c);
 c.currentPwaUser=async()=>null;c.requireDashboardUser=async()=>({user:{role:'admin'}});let args;
 c.monthlyFinancialOverview=async(...values)=>{args=values;return new Response(JSON.stringify({updatedAt:'2026-12-10',rows:[{courierId:'7644',finalAmountHuf:700,manualCardItems:[{key:'bonus'}]}]}))};
 c.mockSyncStatus=async()=>({state:'success',lastSuccessAt:'2026-12-10T12:00:00Z'});
 c.mockForecast=({row,month,updatedAt})=>({actual:row.finalAmountHuf,projected:900,warnings:[],monthSeen:month,dateSeen:updatedAt});
 const worker=vm.runInContext('worker',c),res=await worker.fetch(new Request('https://hub.test/api/courier360-finance-forecast?courier=7644&month=2026-12'),{}),body=await res.json();
 assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'no-store');assert.equal(args[1],'2026-12');assert.equal(args[2],true);assert.equal(args[3],'api');assert.equal(args[4],'7644');assert.equal(args.length,5);assert.equal(body.actual,700);assert.equal(body.projected,900);assert.equal(body.sync.state,'success');assert.equal(body.row.manualCardItems[0].key,'bonus');
});

