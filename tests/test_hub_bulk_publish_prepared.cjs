const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('bulk publication uses prepared rows and refuses missing or stale snapshots',async()=>{
 let c={URL,URLSearchParams,Request,Response,TextEncoder,TextDecoder,Intl,Date,AbortSignal,atob,btoa,console,crypto:require('node:crypto').webcrypto};vm.createContext(c);vm.runInContext(fs.readFileSync('jitt_hub/worker.js','utf8').replace('export default','const worker ='),c);
 c.hubFinanceEligibleCouriers=async()=>['1','2'];c.readHubWorkbookCourier=async()=>({session_id:'current'});let posted;
 let rows=['1','2'].map(courier_id=>({courier_id,source_mode:'excel',snapshot_row:{courier_id,metadata:{session_id:'current'}}}));
 c.supabaseFetch=async(_env,_schema,table)=>table==='hub_finance_prepared_snapshot'?rows:[];
 c.hubFinanceRpc=async(_env,name,payload)=>{posted={name,payload};return {ok:true}};
 const run=()=>c.saveHubFinancePublication({SUPABASE_SERVICE_ROLE_KEY:'x'},'2026-11','excel','settlement_only','admin');
 await run();assert.equal(posted.name,'hub_publish_finance_snapshots');assert.equal(posted.payload.p_rows.length,2);
 posted=null;rows.pop();await assert.rejects(run,/Hiányzik/);assert.equal(posted,null);
 rows.push({courier_id:'2',source_mode:'excel',snapshot_row:{courier_id:'2',metadata:{session_id:'old'}}});await assert.rejects(run,/megváltozott/);assert.equal(posted,null);
});
