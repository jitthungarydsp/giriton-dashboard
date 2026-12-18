const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const code=fs.readFileSync('jitt_hub/worker.js','utf8');const a=code.indexOf('async function hubExpenseInvoices('),b=code.indexOf('\nasync function hubFinanceWorkflow(',a);
test('Template upload is archived for the courier and preserves device classification',async()=>{
  assert.ok(a>=0&&b>a);const files=[],templateId='12345678-1234-4234-8234-123456789abc';let emailCount=0;
  const c={URL,Response,Request,FormData,File,crypto:globalThis.crypto,JSON,String,Number,Array,PUBLIC_SCHEMA:'public',
    cleanEnv:v=>String(v||''),jsonResponse:(body,status=200)=>({body,status}),supabaseFetch:async()=>[{id:templateId}],hubFinanceRpc:async()=>{emailCount++},
    fetch:async(url,options)=>{if(String(url).includes('/storage/v1/object/list/'))return {ok:true,json:async()=>files.map(name=>({name}))};if(options?.method==='POST'){files.push(String(url).split('/').pop());return {ok:true};}throw Error('unexpected');}};
  const fn=vm.runInNewContext('('+code.slice(a,b)+')',c);
  const form=new FormData();form.set('invoice_type','device');form.set('template_id',templateId);form.set('invoice_file',new File(['%PDF-1.4'],'invoice.pdf',{type:'application/pdf'}));
  const request=new Request('https://hub.invalid/api/courier360-expense-invoices?courier=7644&month=2026-11',{method:'POST',headers:{origin:'https://hub.invalid'},body:form});
  const env={SUPABASE_URL:'https://db.invalid',SUPABASE_SERVICE_ROLE_KEY:'secret'};
  const uploaded=await fn(request,env,{username:'admin'});assert.equal(uploaded.status,200);assert.equal(emailCount,0);assert.match(files[0],/--device__template_/);
  const listing=await fn(new Request('https://hub.invalid/api/courier360-expense-invoices?courier=7644&month=2026-11'),env);
  assert.equal(listing.body.files[0].type,'device');assert.equal(listing.body.files[0].templateId,templateId);assert.equal(listing.body.files[0].name,'invoice.pdf');
});
