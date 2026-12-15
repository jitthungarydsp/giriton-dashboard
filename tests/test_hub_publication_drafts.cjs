const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const context={URL,URLSearchParams,Request,Response,fetch,TextEncoder,TextDecoder,Intl,Date,AbortSignal,atob,console};
vm.createContext(context);
vm.runInContext(fs.readFileSync('jitt_hub/worker.js','utf8').replace('export default','const worker ='),context);
context.supabaseFetch=async(_env,_schema,table,params)=>{
  if(table==='hub_finance_draft'){
    assert.equal(params.limit,10000);
    return [{courier_id:'7644'},{courier_id:'9136'}];
  }
  if(table==='courier_master')return [{courier_id:7644,courier_name:'Gurzó Balázs'}];
  throw Error('Váratlan lekérdezés: '+table);
};
(async()=>{
  const updated=context.updateSnapshotAdvance({activeAdvanceHuf:400000,finalAmountHuf:10000,manualBaseRow:{activeAdvanceHuf:400000,finalAmountHuf:0}},200000);
  assert.equal(updated.finalAmountHuf,210000);
  assert.equal(updated.manualBaseRow.finalAmountHuf,200000);
  assert.throws(()=>context.updateSnapshotAdvance({activeAdvanceHuf:1,finalAmountHuf:1},null),/biztonságosan/);
  const calls=[];
  context.fetch=async(url,options)=>{calls.push({url:String(url),options});return new Response(JSON.stringify({ok:true}),{status:200,headers:{'content-type':'application/json'}});};
  await context.saveHubFinancePublication({SUPABASE_URL:'https://example.test',SUPABASE_SERVICE_ROLE_KEY:'test'},'2026-11','excel','hidden','admin');
  assert.equal(calls.length,2);
  assert.match(calls[0].url,/hub_pwa_finance_courier/);
  assert.equal(JSON.parse(calls[0].options.body).visibility_mode,'hidden');
  assert.equal(JSON.parse(calls[1].options.body).p_phase,'hidden');
  calls.length=0;
  await context.saveHubFinancePublication({SUPABASE_URL:'https://example.test',SUPABASE_SERVICE_ROLE_KEY:'test'},'2026-11','excel','hidden','admin',false,'7644');
  assert.equal(calls.length,1);
  assert.equal(JSON.parse(calls[0].options.body).p_courier,'7644');
  await assert.rejects(()=>context.saveHubFinancePublication({},'2026-11','excel','original','admin'),error=>{
    assert.match(error.message,/2 futár/);
    assert.match(error.message,/Gurzó Balázs #7644/);
    assert.match(error.message,/Ismeretlen futár #9136/);
    return true;
  });
  console.log('A publikálást akadályozó munkapéldányok felsorolása sikeres.');
})().catch(error=>{console.error(error);process.exitCode=1;});
