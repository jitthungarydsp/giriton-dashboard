const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function setup(existing){
 const c={URL,URLSearchParams,Request,Response,TextEncoder,TextDecoder,Intl,Date,AbortSignal,atob,btoa,console,crypto:require('node:crypto').webcrypto}; vm.createContext(c);
 vm.runInContext(fs.readFileSync('jitt_hub/worker.js','utf8').replace('export default','const worker ='),c);
 const id='b998c2a2-65bd-4840-9e03-bc587faa1234'; let row=existing?{id,status:'open',affected_items:[{date:'2026-12-02',routeId:'1626303'}],delivery:{state:'uncertain'}}:null;let writes=[];
 c.supabaseFetch=async(_env,_schema,table)=>table==='courier_route_alerts'?[{id:194,courier_id:6686,courier_name:'Teszt',route_id:'1626303',alert_type:'delay',message:'Raktári késés történt',status:'new',created_at:'2026-12-02T05:56:00Z'}]:[row];
 c.fetch=async(url,opt)=>{const body=JSON.parse(opt.body);if(url.endsWith('/rpc/pwa_find_quality_route_complaint'))return Response.json(row?[row]:[]);
  if(url.endsWith('/rpc/pwa_manage_quality_complaint')){writes.push('forward');row={...row,status:'forwarded',forwarded_at:'2026-12-14T08:00:00Z'};return Response.json([row]);}
  if(url.includes('/pwa_quality_complaints?')){writes.push('insert');assert.equal(body.affected_items[0].signalId,'194');assert.equal(body.status,'forwarded');row={...body,id};return Response.json([row]);}
  throw Error('unexpected request');};
 return {c,writes,env:{SUPABASE_URL:'https://example.test',SUPABASE_SERVICE_ROLE_KEY:'key'}};
}
for(const existing of [true,false])test(`manual confirmation saves route signal ${existing?'with existing case':'as new case'} without PWA dependency`,async()=>{
 const {c,writes,env}=setup(existing);
 const request=()=>new Request('https://hub.example/api/hub-quality',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:'signal:route:194',operation:'confirm-google'})});
 let response=await c.hubQualityAction(request(),env,{username:'Admin',role:'admin'});assert.equal(response.status,200);assert.equal((await response.json()).item.status,'forwarded');
 response=await c.hubQualityAction(request(),env,{username:'Admin',role:'admin'});assert.equal(response.status,200);assert.deepEqual(writes,[existing?'forward':'insert']);
});
