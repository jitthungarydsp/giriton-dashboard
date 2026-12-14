const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function context(){let c={URL,URLSearchParams,Request,Response,Headers,TextEncoder,TextDecoder,Intl,Date,AbortSignal,atob,btoa,console,crypto:require('node:crypto').webcrypto};vm.createContext(c);vm.runInContext(fs.readFileSync('jitt_hub/worker.js','utf8').replace('export default','const worker ='),c);return c;}
test('supercoordinator can authenticate but financial and unrelated routes are denied',async()=>{
 let c=context(),env={SUPABASE_READ_KEY:'test-secret'};const user=c.publicPwaUser({username:'Test',role:'supercoordinator'});assert.equal(c.hasSettlementDashboardAccess(user),true);
 c.currentPwaUser=async()=>user;
 for(const path of ['/api/settlement-dashboard','/api/courier360-finance-details','/api/jobs','/api/courier360-payment-close','/api/hub-finance-workbench']){
  const r=await c.hubFetch(new Request('https://test.example'+path),env);assert.equal(r.status,403,path);
 }
 assert.equal(c.hasSettlementDashboardAccess(c.publicPwaUser({username:'Test',role:'coordinator'})),false);
});
test('supercoordinator can open complaint responses but cannot open invoices',async()=>{
 let c=context();let type='invoice';c.supabaseFetch=async()=>[{document_type:type,file_name:'x.txt',mime_type:'text/plain',file_size:1,file_content_base64:'eA=='}];
 const req=new Request('https://test.example/api/courier360-document?courier=3&id=b998c2a2-65bd-4840-9e03-bc587faa1234');
 assert.equal((await c.courier360Document(req,{}, {role:'supercoordinator'})).status,403);
 type='complaint_response';assert.equal((await c.courier360Document(req,{}, {role:'supercoordinator'})).status,200);
});
test('courier response removes nested financial fields for coordinator',async()=>{
 let c=context();c.currentPwaUser=async()=>({role:'supercoordinator'});c.hubFetch=async()=>Response.json({courier:{id:'3',name:'Test',bank_account_number:'secret'},operational:{shifts:[],route:{id:'4',tipHuf:42}},finance:{amount:50},payment:{bank:'secret'},documents:[{file_name:'invoice',document_type:'invoice'},{id:'r',file_name:'answer',document_type:'complaint_response'}],complaints:[],sources:[],monthlyPerformance:{total:1,tipHuf:42}});
 const worker=vm.runInContext('worker',c),r=await worker.fetch(new Request('https://test.example/api/courier360'),{},{}),data=await r.json();
 assert.equal(data.courier.bank_account_number,undefined);assert.equal(data.operational.route.tipHuf,undefined);assert.equal(data.monthlyPerformance.tipHuf,undefined);assert.equal(data.finance,null);assert.deepEqual(data.documents,[{id:'r',file_name:'answer',document_type:'complaint_response'}]);
});
