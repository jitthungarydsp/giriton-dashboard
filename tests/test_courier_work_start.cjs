const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync('jitt_hub/worker.js','utf8');
function setup({old='2026-01-01',changed=true,audit=true}={}){
 const calls=[];
 const context={Date,URL,Response,PUBLIC_SCHEMA:'public',SETTLEMENT_SCHEMA:'settlement',cleanEnv:x=>String(x).replace(/\/$/,''),jsonResponse:(body,status=200)=>({body,status}),
 supabaseFetch:async()=>old==='missing'?[]:[{courier_id:'9179',work_start_date:old}],fetch:async(url,opt)=>{calls.push({url:String(url),...opt});if(opt.method==='PATCH')return {ok:true,json:async()=>changed?[{courier_id:'9179'}]:[]};return {ok:audit};}};
 vm.runInNewContext(src.slice(src.indexOf('async function courier360SaveWorkStart('),src.indexOf('async function courier360Portrait(')),context);
 return {save:(body)=>context.courier360SaveWorkStart({SUPABASE_URL:'https://test',SUPABASE_SERVICE_ROLE_KEY:'secret'},{username:'admin'},body),calls};
}
test('validates, saves and audits the actual work start with compare-and-set',async()=>{
 const x=setup({old:null});const response=await x.save({courier:'9179',workStartDate:'2024-05-04',expectedWorkStartDate:null});
 assert.equal(response.status,200);assert.equal(response.body.workStartDate,'2024-05-04');assert.equal(response.body.auditSaved,true);
 assert.match(x.calls[0].url,/work_start_date=is.null/);assert.equal(JSON.parse(x.calls[0].body).work_start_date,'2024-05-04');
 assert.equal(JSON.parse(x.calls[1].body).changed_fields.work_start_date.new,'2024-05-04');
});
test('rejects invalid dates, missing profiles and concurrent edits',async()=>{
 let x=setup();assert.equal((await x.save({courier:'9179',workStartDate:'2026-02-31',expectedWorkStartDate:'2026-01-01'})).status,400);assert.equal(x.calls.length,0);
 x=setup({old:'missing'});assert.equal((await x.save({courier:'9179',workStartDate:'2024-05-04',expectedWorkStartDate:null})).status,404);
 x=setup();assert.equal((await x.save({courier:'9179',workStartDate:'2024-05-04',expectedWorkStartDate:null})).status,409);assert.equal(x.calls.length,0);
 x=setup({old:null,changed:false});assert.equal((await x.save({courier:'9179',workStartDate:'2024-05-04',expectedWorkStartDate:null})).status,409);
});
