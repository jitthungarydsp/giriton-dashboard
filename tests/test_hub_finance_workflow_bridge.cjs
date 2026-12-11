const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {webcrypto,createHmac,createHash}=require('node:crypto');
test('Workflow proxy enforces auth, role, origin, signed context and signed invoice bytes',async()=>{
 const c={URL,Request,Response,FormData,File,TextEncoder,TextDecoder,Intl,Date,atob,btoa,crypto:webcrypto,console};
 vm.createContext(c);vm.runInContext(fs.readFileSync('jitt_hub/worker.js','utf8').replace('export default','const worker='),c);
 const worker=vm.runInContext('worker',c),env={SUPABASE_SERVICE_ROLE_KEY:'test-secret',PWA_API_URL:'https://pwa.test'};
 const payload={action:'overview',courierId:'6909',month:'2026-11'};
 const request=(body=JSON.stringify(payload),origin='https://hub.test')=>new Request('https://hub.test/api/courier360-finance-workflow',{method:'POST',headers:{origin,...(body instanceof FormData?{}:{'content-type':'application/json'})},body});
 assert.equal((await worker.fetch(new Request('https://hub.test/api/courier360-finance-workflow'),env)).status,405);
 assert.equal((await worker.fetch(request(),env)).status,401);
 c.requireDashboardUser=async()=>({user:{username:'Coordinator',role:'coordinator'}});
 assert.equal((await worker.fetch(request(),env)).status,403);
 c.requireDashboardUser=async()=>({user:{username:'Finance admin',role:'admin'}});
 assert.equal((await worker.fetch(request(undefined,'https://evil.test'),env)).status,403);
 let calls=0;
 c.fetch=async(url,options)=>{
  calls++;assert.equal(String(url),'https://pwa.test/api/internal/hub-finance-workflow');assert.equal(options.redirect,'error');
  const raw=options.body instanceof FormData?options.body.get('envelope'):options.body;
  const envelope=JSON.parse(raw);assert.equal(envelope.actor,'Finance admin');assert.equal(envelope.role,'admin');assert.equal(envelope.data.courierId,'6909');assert.equal(envelope.data.month,'2026-11');
  assert.equal(options.headers['x-jitt-finance-signature'],createHmac('sha256','jitthub-finance-v1:test-secret').update(raw).digest('base64url'));
  if(options.body instanceof FormData){const content=Buffer.from(await options.body.get('invoice_file').arrayBuffer());assert.equal(envelope.data.fileSha256,createHash('sha256').update(content).digest('hex'));assert.equal(content.toString(),'%PDF-test');}
  return new Response(JSON.stringify({ok:true}));
 };
 assert.equal((await worker.fetch(request(),env)).status,200);
 const body=new FormData();body.set('payload',JSON.stringify({...payload,action:'upload_invoice',snapshotId:'s1'}));body.set('invoice_file',new File(['%PDF-test'],'invoice.pdf',{type:'application/pdf'}));
 assert.equal((await worker.fetch(request(body),env)).status,200);assert.equal(calls,2);
 assert.equal((await worker.fetch(request(JSON.stringify({...payload,action:'unknown'})),env)).status,422);assert.equal(calls,2);
});
