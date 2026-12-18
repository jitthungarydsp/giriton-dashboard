import {getHubCompanyKey} from '../jitt_hub/hub-billingo.mjs';

const env=process.env;
const base=String(env.SUPABASE_URL||'').trim().replace(/\/+$/,'');
const service=String(env.SUPABASE_SERVICE_ROLE_KEY||'').trim();
if(!base||!service)throw new Error('Hiányzik az adatbázis-kapcsolat.');
const headers={apikey:service,authorization:'Bearer '+service,'content-type':'application/json'};
async function database(path,options={}){
  const res=await fetch(base+'/rest/v1/'+path,{...options,headers:{...headers,...options.headers},signal:AbortSignal.timeout(30000)});
  if(!res.ok)throw new Error(`Adatbázis-hiba (HTTP ${res.status}).`);
  return options.method==='POST'||res.status===204?null:res.json();
}
const key=String(env.BILLINGO_API_KEY||'').trim()||await getHubCompanyKey(env);
let rows=[],offset=0;
while(true){
  const page=await database('courier_master?select=courier_id,tax_number&order=courier_id.asc&limit=1000&offset='+offset);
  rows.push(...page);if(page.length<1000)break;offset+=page.length;
}
const withTax=rows.filter(row=>String(row.tax_number||'').trim());
const missing=rows.length-withTax.length;
console.log(`Futárok: ${rows.length}; adószám megadva: ${withTax.length}; adószám nélkül kihagyva: ${missing}.`);
let valid=0,invalid=0,unknown=0;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
for(const row of withTax){
  const tax=String(row.tax_number).trim();
  let state='unknown';
  if(!/^(?:\d{8}|\d{11}|\d{8}-\d-\d{2})$/.test(tax)) state='invalid';
  else {
    let response;
    try {response=await fetch('https://api.billingo.hu/v3/utils/check-tax-number/'+encodeURIComponent(tax),{headers:{'X-API-KEY':key,accept:'application/json'},redirect:'manual',signal:AbortSignal.timeout(30000)});}
    catch {response=null;}
    if(response?.status===401||response?.status===402||response?.status===403||response?.status===429)throw new Error(`Billingo jogosultság/keret hiba (HTTP ${response.status}); a job megszakadt.`);
    if(response?.ok){
      const body=await response.json().catch(()=>null);
      if(body?.result==='validation_ok')state='valid';
      else if(body?.result==='invalid_tax_number')state='invalid';
    }else if(response?.status===422){
      const body=await response.json().catch(()=>null);
      if(Array.isArray(body?.errors)&&body.errors.some(e=>e.field==='taxNumber'&&e.message==='The tax number format is invalid.'))state='invalid';
    }
    await delay(400);
  }
  if(state==='valid')valid++;else if(state==='invalid')invalid++;else unknown++;
  await database('hub_courier_tax_check?on_conflict=courier_id',{method:'POST',headers:{prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({courier_id:String(row.courier_id),tax_number:tax,status:state,checked_at:new Date().toISOString()})});
}
console.log(`Adószámok ellenőrizve: érvényes ${valid}, érvénytelen ${invalid}, nem megállapítható ${unknown}.`);
if(unknown)process.exitCode=1;
