import assert from 'node:assert/strict';
const {hubBillingoAction}=await import('../jitt_hub/hub-billingo.mjs');
const env={SUPABASE_URL:'https://example.test',SUPABASE_SERVICE_ROLE_KEY:'server-secret'};
let stored=null, billingStatus=200, calls=[];
globalThis.fetch=async (input,options)=>{
  const url=String(input); calls.push({url,method:options.method,headers:options.headers});
  if(url.startsWith('https://api.billingo.hu/')){
    assert.equal(options.headers['X-API-KEY'],'test-secret');
    return new Response(JSON.stringify({name:'Test'}),{status:billingStatus,headers:{'content-type':'application/json'}});
  }
  if(options.method==='POST'){stored=JSON.parse(options.body);return new Response(null,{status:204});}
  return new Response(JSON.stringify(stored?[stored]:[]),{status:200});
};
let result=await hubBillingoAction(env,{action:'saveCompanyKey',apiKey:'felirat: érvénytelen kulcs'});
assert.equal(result.status,400);assert.equal(result.body.diagnostics.code,'INVALID_API_KEY_FORMAT');assert.equal(calls.length,0);
result=await hubBillingoAction(env,{action:'checkTax',taxNumber:'12345678'});
assert.equal(result.status,409);
result=await hubBillingoAction(env,{action:'saveCompanyKey',apiKey:'test-secret'});
assert.equal(result.status,200);assert.equal(stored.courier_id,'__hub_company_v2__');assert.ok(!stored.encrypted_api_key.includes('test-secret'));
result=await hubBillingoAction(env,{action:'checkTax',taxNumber:'12345678-1-12'});
assert.equal(result.status,200);assert.equal(result.body.result.name,'Test');assert.ok(calls.some(c=>c.url.includes('/utils/check-tax-number/12345678-1-12')));
billingStatus=402;result=await hubBillingoAction(env,{action:'checkTax',taxNumber:'12345678'});
assert.equal(result.status,402);assert.equal(result.body.diagnostics.billingoStatus,402);assert.ok(!JSON.stringify(result).includes('test-secret'));
globalThis.fetch=async ()=>new Response(null,{status:302,headers:{location:'https://example.test'}});
result=await hubBillingoAction(env,{action:'saveCompanyKey',apiKey:'test-secret'});
assert.equal(result.body.diagnostics.code,'BILLINGO_REDIRECT');assert.equal(result.body.diagnostics.billingoStatus,302);
globalThis.fetch=async ()=>{throw new DOMException('secret must not leak','TimeoutError');};
result=await hubBillingoAction(env,{action:'saveCompanyKey',apiKey:'test-secret'});
assert.equal(result.body.diagnostics.code,'BILLINGO_TIMEOUT');assert.ok(!JSON.stringify(result).includes('secret must not leak'));
console.log('Hub Billingo encryption, lookup, 402, redirect and timeout: OK');
