const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('jitt_hub/index.html','utf8');
const source=html.slice(html.indexOf('async function api(path,opt={})'),html.indexOf('function showLogin('));
const reply=(status,payload={})=>({status,ok:status===200,json:async()=>payload,headers:{get:()=>null}});

test('Hub GET recovers from temporary 503 without dropping the returned dashboard',async()=>{
  let calls=0;
  const context={fetch:async()=>++calls<3?reply(503):reply(200,{couriers:[{courierId:'2875'}]}),setTimeout:fn=>fn()};
  vm.runInNewContext(source,context);
  const result=await context.api('/api/settlement-dashboard?month=2026-11');
  assert.equal(calls,3);
  assert.equal(result.couriers[0].courierId,'2875');
});

test('Hub bounds failed reads and retains server diagnostics',async()=>{
  let calls=0;
  const context={fetch:async()=>{calls++;return {...reply(503),json:async()=>{throw Error('HTML response');},headers:{get:key=>key==='cf-ray'?'trace-id':null}};},setTimeout:fn=>fn()};
  vm.runInNewContext(source,context);
  await assert.rejects(context.api('/api/settlement-dashboard'),error=>error.status===503&&/átmenetileg/.test(error.message)&&/trace-id/.test(error.message));
  assert.equal(calls,3);
});

test('Hub never repeats writes or authentication errors',async()=>{
  for(const [status,options,detail] of [[503,{method:'POST'},'Mentés átmenetileg nem elérhető'],[401,{},'Bejelentkezés szükséges.']]) {
    let calls=0;
    const context={fetch:async()=>{calls++;return reply(status,{error:detail});},setTimeout:()=>{throw Error('Unexpected retry');}};
    vm.runInNewContext(source,context);
    await assert.rejects(context.api('/api/test',options),error=>error.message===detail);
    assert.equal(calls,1);
  }
});
