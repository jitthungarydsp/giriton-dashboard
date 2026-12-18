// Hub-only Billingo integration. The reserved record is separate from courier profiles.
const recordId='__hub_company_v2__';
const encoder=new TextEncoder();
const encode=bytes=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/g,'');
const decode=text=>Uint8Array.from(atob(text.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(text.length/4)*4,'=')),c=>c.charCodeAt(0));
class HubBillingoError extends Error {
  constructor(message,status,code,details={}){super(message);this.status=status;this.code=code;this.details=details;}
}
async function encryptionKey(secret){
  const hash=await crypto.subtle.digest('SHA-256',encoder.encode('jitt-hub-billingo-key-v1:'+secret));
  return crypto.subtle.importKey('raw',hash,{name:'AES-GCM'},false,['encrypt','decrypt']);
}
async function encrypt(value,secret){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const encrypted=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},await encryptionKey(secret),encoder.encode(value)));
  return 'hub-aes-gcm-v1:'+encode(iv)+':'+encode(encrypted);
}
async function decrypt(value,secret){
  const [version,iv,cipher]=String(value||'').split(':');
  if(version!=='hub-aes-gcm-v1'||!iv||!cipher)throw new Error('Unsupported key format');
  return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(iv)},await encryptionKey(secret),decode(cipher)));
}
export async function billingRequest(path,key){
  let response;
  try { response=await fetch('https://api.billingo.hu/v3'+path,{method:'GET',redirect:'manual',headers:{'X-API-KEY':key,accept:'application/json'},signal:AbortSignal.timeout(30000)}); }
  catch (error) {
    const name=String(error?.name||'Error');
    const timeout=name==='TimeoutError'||name==='AbortError';
    const errorType=/^[A-Za-z][A-Za-z0-9]{0,40}$/.test(name)?name:'Error';
    const code=timeout?'BILLINGO_TIMEOUT':'BILLINGO_CONNECTION_ERROR';
    throw new HubBillingoError(timeout?'A Billingo-kérés időtúllépés miatt megszakadt.':'A Hub nem tudott kapcsolódni a Billingóhoz.',503,code,{errorType});
  }
  if(response.status>=300&&response.status<400)throw new HubBillingoError('A Billingo átirányítást adott; a kulcs védelmében a Hub nem követte.',502,'BILLINGO_REDIRECT',{billingoStatus:response.status});
  if(!response.ok){
    const message=response.status===402?'A Billingo-előfizetés nem tartalmazza a kért API-műveletet.':response.status===401?'A Billingo API-kulcs érvénytelen vagy hiányzik.':`A Billingo kérése sikertelen (HTTP ${response.status}).`;
    throw new HubBillingoError(message,response.status>=500?502:response.status,'BILLINGO_HTTP_ERROR',{billingoStatus:response.status});
  }
  try { const result=await response.json(); if(!result||typeof result!=='object'||Array.isArray(result))throw new Error(); return result; }
  catch {throw new HubBillingoError('A Billingo nem értelmezhető választ adott.',502,'BILLINGO_INVALID_JSON',{billingoStatus:response.status});}
}
async function databaseRequest(env,method,body){
  const service=String(env.SUPABASE_SERVICE_ROLE_KEY||'').trim();
  const base=String(env.SUPABASE_URL||'').trim().replace(/\/+$/,'');
  if(!service||!base)throw new HubBillingoError('A Hub adatbázis-beállítása hiányzik.',503,'MISSING_DATABASE_CONFIG');
  const url=new URL(base+'/rest/v1/pwa_billing_provider');
  if(method==='GET'){url.searchParams.set('courier_id','eq.'+recordId);url.searchParams.set('select','encrypted_api_key');url.searchParams.set('limit','1');}
  else url.searchParams.set('on_conflict','courier_id');
  let response;
  try {response=await fetch(url,{method,headers:{apikey:service,authorization:'Bearer '+service,'content-type':'application/json',...(method==='POST'?{prefer:'resolution=merge-duplicates,return=minimal'}:{})},...(body?{body:JSON.stringify(body)}:{})});}
  catch {throw new HubBillingoError('A Hub adatbázisa nem érhető el.',503,'DATABASE_CONNECTION_ERROR');}
  if(!response.ok)throw new HubBillingoError('A céges kulcs adatbázis-művelete sikertelen.',502,'DATABASE_HTTP_ERROR',{databaseStatus:response.status});
  if(method==='GET'){
    try {const value=await response.json();if(!Array.isArray(value))throw new Error();return value;}
    catch {throw new HubBillingoError('A Hub adatbázisának válasza nem értelmezhető.',502,'DATABASE_INVALID_JSON');}
  }
}
export async function getHubCompanyKey(env){
  const secret=String(env.SUPABASE_SERVICE_ROLE_KEY||'').trim();
  if(!secret)throw new HubBillingoError('A Hub titkosítási beállítása hiányzik.',503,'MISSING_ENCRYPTION_KEY');
  const rows=await databaseRequest(env,'GET');
  if(!rows[0]?.encrypted_api_key)throw new HubBillingoError('Előbb mentsd el a céges Billingo API-kulcsot a Hubban.',409,'COMPANY_KEY_MISSING');
  try {return await decrypt(rows[0].encrypted_api_key,secret);}
  catch {throw new HubBillingoError('A céges kulcs nem olvasható; mentsd el újra a Hubban.',503,'COMPANY_KEY_DECRYPT_ERROR');}
}
export async function hubBillingoAction(env,{action,apiKey,taxNumber}){
  try{
    const secret=String(env.SUPABASE_SERVICE_ROLE_KEY||'').trim();
    if(!secret)throw new HubBillingoError('A Hub titkosítási beállítása hiányzik.',503,'MISSING_ENCRYPTION_KEY');
    if(action==='saveCompanyKey'){
      if(typeof apiKey!=='string'||!/^[\x21-\x7e]{1,512}$/.test(apiKey))throw new HubBillingoError('Csak a Billingo API-kulcsot másold be, szóköz, sortörés és felirat nélkül.',400,'INVALID_API_KEY_FORMAT');
      await billingRequest('/organization',apiKey);
      const encrypted=await encrypt(apiKey,secret);
      await databaseRequest(env,'POST',{courier_id:recordId,provider:'billingo',encrypted_api_key:encrypted,updated_at:new Date().toISOString()});
      return {status:200,body:{saved:true}};
    }
    const key=await getHubCompanyKey(env);
    const result=await billingRequest('/utils/check-tax-number/'+encodeURIComponent(taxNumber),key);
    return {status:200,body:{result}};
  }catch(error){
    if(error instanceof HubBillingoError)return {status:error.status,body:{error:error.message,diagnostics:{stage:'hub',code:error.code,...error.details}}};
    return {status:503,body:{error:'A Hub Billingo-művelete nem sikerült.',diagnostics:{stage:'hub',code:'HUB_BILLINGO_ERROR'}}};
  }
}
