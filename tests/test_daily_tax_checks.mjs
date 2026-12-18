import assert from 'node:assert/strict';
process.env.SUPABASE_URL='https://example.test';
process.env.SUPABASE_SERVICE_ROLE_KEY='server-secret';
let record,results=[];
globalThis.fetch=async (input,opts={})=>{
  const url=String(input);
  if(url.includes('/organization'))return Response.json({name:'Test'});
  if(url.includes('/utils/check-tax-number/')){
    if(url.endsWith('/00000000'))return Response.json({errors:[{field:'taxNumber',message:'The tax number format is invalid.'}]},{status:422});
    return Response.json({result:'validation_ok'});
  }
  if(url.includes('/pwa_billing_provider')){
    if(opts.method==='POST'){record=JSON.parse(opts.body);return new Response(null,{status:201});}
    return Response.json(record?[record]:[]);
  }
  if(url.includes('/courier_master'))return Response.json([{courier_id:'1',tax_number:'12345678'},{courier_id:'2',tax_number:'00000000'},{courier_id:'3',tax_number:null},{courier_id:'4',tax_number:'   '}]);
  if(url.includes('/hub_courier_tax_check')){results.push(JSON.parse(opts.body));return new Response(null,{status:201});}
  throw new Error('Unexpected request');
};
const {hubBillingoAction}=await import('../jitt_hub/hub-billingo.mjs');
assert.equal((await hubBillingoAction(process.env,{action:'saveCompanyKey',apiKey:'fake-key'})).status,200);
await import('../scripts/run_daily_tax_checks.mjs');
assert.deepEqual(results.map(x=>x.status),['valid','invalid']);
console.log('Daily job: valid and invalid responses stored correctly');
