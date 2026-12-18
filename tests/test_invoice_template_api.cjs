const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('jitt_hub/worker.js','utf8');
const start=source.indexOf("    if(url.pathname==='/api/hub/invoice-templates'){");
const end=source.indexOf("    if(url.pathname==='/api/billingo-tax-check')",start);
test('Template API enforces admin, source uniqueness and persists valid lines',async()=>{
  assert.ok(start>=0&&end>start);let user={username:'admin',role:'admin'},writes=[];
  const c={URL,Set,Array,String,JSON,Number,crypto:globalThis.crypto,env:{SUPABASE_URL:'https://test.invalid',SUPABASE_SERVICE_ROLE_KEY:'secret'},PUBLIC_SCHEMA:'public',
    cleanEnv:v=>String(v||''),requireDashboardUser:async()=>({user}),jsonResponse:(body,status=200)=>({body,status}),supabaseFetch:async()=>[],
    fetch:async(url,options)=>{writes.push(JSON.parse(options.body));return {ok:true,json:async()=>[writes.at(-1)]}}};
  const handle=vm.runInNewContext('(async (request,url)=>{'+source.slice(start,end)+'})',c);
  const call=(body,origin='https://hub.invalid')=>handle({method:'POST',headers:{get:k=>k==='origin'?origin:null},json:async()=>body},new URL('https://hub.invalid/api/hub/invoice-templates'));
  user={username:'reader',role:'viewer'};assert.equal((await call({})).status,403);
  user={username:'admin',role:'admin'};assert.equal((await call({},'https://other.invalid')).status,403);
  assert.equal((await call({blockName:'Futárok',name:'Díj',lines:[{name:'Tétel',sources:['vehicle_fee','vehicle_fee']}]})).status,422);
  const result=await call({blockName:'Futárok',name:'Díj',lines:[{name:'Tétel',sources:['vehicle_fee','device_fee']}]});
  assert.equal(result.status,200);assert.equal(writes.length,1);assert.deepEqual([...writes[0].lines[0].sources],['vehicle_fee','device_fee']);
});
