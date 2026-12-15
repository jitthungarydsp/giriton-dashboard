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
  await assert.rejects(()=>context.saveHubFinancePublication({},'2026-11','excel','original','admin'),error=>{
    assert.match(error.message,/2 futár/);
    assert.match(error.message,/Gurzó Balázs #7644/);
    assert.match(error.message,/Ismeretlen futár #9136/);
    return true;
  });
  console.log('A publikálást akadályozó munkapéldányok felsorolása sikeres.');
})().catch(error=>{console.error(error);process.exitCode=1;});
