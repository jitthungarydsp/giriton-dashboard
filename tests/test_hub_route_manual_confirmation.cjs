const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('manual form confirmation records a route signal then marks its case forwarded',async()=>{
 const context={URL,URLSearchParams,Request,Response,TextEncoder,TextDecoder,Intl,Date,AbortSignal,atob,btoa,console,crypto:require('node:crypto').webcrypto};vm.createContext(context);
 vm.runInContext(fs.readFileSync('jitt_hub/worker.js','utf8').replace('export default','const worker ='),context);
 const id='b998c2a2-65bd-4840-9e03-bc587faa1234';let current={id,status:'open'},events=[];
 context.supabaseFetch=async()=>[current];context.fetch=async(url,opt)=>{
  if(String(url).includes('/api/internal/hub-quality')){const b=JSON.parse(opt.body);assert.equal(b.operation,'record');assert.equal(b.id,'signal:route:123');events.push('record');return Response.json({item:current});}
  if(String(url).endsWith('/rpc/pwa_manage_quality_complaint')){const b=JSON.parse(opt.body);assert.equal(b.p_action,'forward');events.push('forward');current={id,status:'forwarded',forwarded_at:'2026-12-14T08:00:00Z'};return Response.json([current]);}
  throw Error('unexpected endpoint');};
 const request=new Request('https://hub.example/api/hub-quality',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:'signal:route:123',operation:'confirm-google'})});
 const response=await context.hubQualityAction(request,{SUPABASE_URL:'https://example.test',SUPABASE_SERVICE_ROLE_KEY:'key',PWA_API_URL:'https://pwa.example'},{username:'Admin',role:'admin'});
 assert.equal(response.status,200);assert.equal((await response.json()).item.status,'forwarded');assert.deepEqual(events,['record','forward']);
});

