const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {webcrypto}=require('node:crypto');
const source=fs.readFileSync('jitt_hub/worker.js','utf8');
const ctx={crypto:webcrypto,TextEncoder,TextDecoder,Uint8Array,URL,Date,JSON,Number,Response,
 cleanEnv:v=>String(v||'').trim(),SETTLEMENT_SCHEMA:'settlement',jsonResponse:(v,status=200)=>new Response(JSON.stringify(v),{status}),
 base64UrlDecode:v=>Uint8Array.from(Buffer.from(v,'base64url')),
 supabaseFetch:async()=>[],monthlyFinancialOverview:async()=>new Response(JSON.stringify({rows:[{courierId:6909,source:'Excel',finalAmountHuf:123},{courierId:7000,source:'Excel',finalAmountHuf:999}]}))};
vm.createContext(ctx);vm.runInContext(source.slice(source.indexOf('async function hubPwaFinanceSource'),source.indexOf('function monthlyVehicleFleet')),ctx);
test('Bridge requires valid short-lived signature and returns only requested courier',async()=>{
 const env={SUPABASE_SERVICE_ROLE_KEY:'secret'},expires=Math.floor(Date.now()/1000)+60;
 const key=await webcrypto.subtle.importKey('raw',new TextEncoder().encode('jitthub-pwa-finance-v1:secret'),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const sig=Buffer.from(await webcrypto.subtle.sign('HMAC',key,new TextEncoder().encode('2026-11:6909:'+expires))).toString('base64url');
 const request=(signature=sig,expiry=expires)=>new Request('https://hub.test/api/internal/pwa-finance?month=2026-11&courier=6909',{headers:{'x-jitt-finance-expires':String(expiry),'x-jitt-finance-signature':signature}});
 assert.equal((await ctx.internalHubPwaFinance(request('bad'),env)).status,403);
 assert.equal((await ctx.internalHubPwaFinance(request(sig,expires-600),env)).status,403);
 const response=await ctx.internalHubPwaFinance(request(),env);assert.equal(response.status,200);
 const body=await response.json();assert.equal(body.phase,'hidden');assert.equal(body.row.courierId,6909);assert.equal(body.row.finalAmountHuf,123);assert(!('rows' in body));
});
