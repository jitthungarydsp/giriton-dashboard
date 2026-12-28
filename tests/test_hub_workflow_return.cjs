const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const c={URL,URLSearchParams,Request,Response,fetch,Intl,Date,atob,console};vm.createContext(c);
vm.runInContext(fs.readFileSync('jitt_hub/worker.js','utf8').replace('export default','const worker ='),c);
const id='00000000-0000-0000-0000-000000000001';
const base={courierId:'7244',month:'2026-11',snapshotId:id,target:'invoice_submit',note:'Javított számla szükséges'};
const req=body=>new Request('https://test/api/courier360-workflow-return',{method:'POST',headers:{origin:'https://test','content-type':'application/json'},body:JSON.stringify(body)});
let closed=false,efo=false,calls=[];
c.courier360Data=async()=>Response.json({payment:{closed,efo,snapshotId:id}});
c.hubFinanceRpc=async(_env,name,payload)=>{calls.push({name,payload});return {ok:true}};
(async()=>{
 let result=await c.courier360ReturnWorkflow(req({...base,note:''}),{}, {username:'admin'});assert.equal(result.status,422);
 result=await c.courier360ReturnWorkflow(req({...base,target:'bad'}),{}, {username:'admin'});assert.equal(result.status,422);
 closed=true;result=await c.courier360ReturnWorkflow(req(base),{}, {username:'admin'});assert.equal(result.status,409);
 closed=false;efo=true;result=await c.courier360ReturnWorkflow(req(base),{}, {username:'admin'});assert.equal(result.status,409);
 efo=false;result=await c.courier360ReturnWorkflow(req({...base,snapshotId:'00000000-0000-0000-0000-000000000002'}),{}, {username:'admin'});assert.equal(result.status,409);
 assert.equal(calls.length,0);
 result=await c.courier360ReturnWorkflow(req(base),{}, {username:'admin'});assert.equal(result.status,200);assert.equal(calls[0].name,'hub_return_monthly_workflow');assert.equal(calls[0].payload.p_target,'invoice_submit');assert.equal(calls[0].payload.p_snapshot,id);
 console.log('Workflow return: validated, snapshot-bound, closed-payment and EFO protections passed.');
})().catch(error=>{console.error(error);process.exitCode=1});
