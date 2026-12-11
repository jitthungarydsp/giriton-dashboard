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
  calls++;assert.equal(String(url),'https://pwa.test/api/internal/hub-finance-workflow');assert.equal(options.redirect,'manual');
  const raw=options.body instanceof FormData?options.body.get('envelope'):options.body;
  const envelope=JSON.parse(raw);assert.equal(envelope.actor,'Finance admin');assert.equal(envelope.role,'admin');assert.equal(envelope.data.courierId,'6909');assert.equal(envelope.data.month,'2026-11');
  assert.equal(options.headers['x-jitt-finance-signature'],createHmac('sha256','jitthub-finance-v1:test-secret').update(raw).digest('base64url'));
  if(options.body instanceof FormData){const content=Buffer.from(await options.body.get('invoice_file').arrayBuffer());assert.equal(envelope.data.fileSha256,createHash('sha256').update(content).digest('hex'));assert.equal(content.toString(),'%PDF-test');}
  return new Response(JSON.stringify({ok:true}),{headers:{'content-type':'application/json'}});
 };
 assert.equal((await worker.fetch(request(),env)).status,200);
 const body=new FormData();body.set('payload',JSON.stringify({...payload,action:'upload_invoice',snapshotId:'s1'}));body.set('invoice_file',new File(['%PDF-test'],'invoice.pdf',{type:'application/pdf'}));
 assert.equal((await worker.fetch(request(body),env)).status,200);assert.equal(calls,2);
 assert.equal((await worker.fetch(request(JSON.stringify({...payload,action:'unknown'})),env)).status,422);assert.equal(calls,2);
 c.fetch=async()=>new Response(JSON.stringify({detail:'Method Not Allowed'}),{status:405,headers:{'content-type':'application/json'}});
 const missing=await worker.fetch(request(),env);assert.equal(missing.status,503);assert.match((await missing.json()).error,/PWA.*frissítve/);
 c.fetch=async()=>new Response('<html>Old SPA</html>',{headers:{'content-type':'text/html'}});
 assert.match((await (await worker.fetch(request(),env)).json()).error,/PWA.*frissítve/);
 c.fetch=async(url,options)=>{const envelope=JSON.parse(options.body);assert.equal(envelope.data.action,'tig_pdf');return new Response('%PDF-test',{headers:{'content-type':'application/pdf','content-disposition':'attachment; filename="same.pdf"'}});};
 const pdf=await worker.fetch(new Request('https://hub.test/api/courier360-tig.pdf?courierId=6909&month=2026-11&snapshotId=00000000-0000-0000-0000-000000000001'),env);
 assert.equal(pdf.status,200);assert.equal(await pdf.text(),'%PDF-test');assert.equal(pdf.headers.get('cache-control'),'private, no-store');assert.match(pdf.headers.get('content-disposition'),/same.pdf/);
 c.fetch=async(url,options)=>{const envelope=JSON.parse(options.body);assert.equal(envelope.data.action,'settlement_quality');assert.equal(envelope.data.card,'delay_bonus');return new Response(JSON.stringify({groups:[]}),{headers:{'content-type':'application/json'}});};
 assert.equal((await worker.fetch(new Request('https://hub.test/api/courier360-settlement-quality?courierId=6909&month=2026-11&card=delay_bonus'),env)).status,200);
});
