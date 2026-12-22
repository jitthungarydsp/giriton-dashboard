const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('all advance requests and unlinked plans are returned without a month filter',async()=>{
 const code=fs.readFileSync('jitt_hub/worker.js','utf8');const part=code.slice(code.indexOf('async function dailySalaryAdvances('),code.indexOf('async function latestHubExcelMonth(',code.indexOf('async function dailySalaryAdvances(')));const seen=[];
 const data={courier_salary_advance_plan:[{id:'p1',status:'open',start_date:'2026-01-01'},{id:'p2',status:'done',start_date:'2025-01-01'}],courier_salary_advance_installment:[{plan_id:'p1',period_start:'2026-03-01',amount_huf:100,status:'open'},{plan_id:'p1',amount_huf:20,status:'done'}],courier_salary_advance_request:[{id:'r1',plan_id:'p1',status:'closed',start_date:'2026-01-01'},{id:'r2',status:'rejected',start_date:'2024-01-01'}]};
 const c={SETTLEMENT_SCHEMA:'settlement',supabaseFetch:async(_e,_s,t,p)=>{seen.push(p);return data[t]},key:v=>String(v||''),money:Number};vm.createContext(c);vm.runInContext(part,c);const rows=await c.dailySalaryAdvances({});assert.equal(rows.length,3);assert.equal(rows.find(r=>r.id==='r1').remaining,100);assert.ok(rows.some(r=>r.id==='r2'));assert.ok(rows.some(r=>r.id==='p2'&&r.standalonePlan));assert.ok(seen.every(p=>!p.and&&!p.status));
});

test('new advance request requires admin and stores a requested record for the selected courier',async()=>{
 const code=fs.readFileSync('jitt_hub/worker.js','utf8');const part=code.slice(code.indexOf('async function courier360SalaryAdvance('),code.indexOf('function courier360FinanceComparison(',code.indexOf('async function courier360SalaryAdvance(')));
 let saved=null;const c={URL,AbortSignal,SETTLEMENT_SCHEMA:'settlement',PUBLIC_SCHEMA:'public',key:v=>String(v||'').trim(),cleanEnv:v=>String(v||''),jsonResponse:(body,status=200)=>({body,status}),supabaseFetch:async()=>[{courier_id:7644,courier_name:'Minta futár'}],fetch:async(_url,opt)=>{saved=JSON.parse(opt.body);return {ok:true}}};vm.createContext(c);vm.runInContext(part,c);
 const payload={id:'00000000-0000-4000-8000-000000000001',action:'create',amount:90000,months:3,start:'2026-12',note:'Minta'};const request=new Request('https://hub.example/api/courier360-salary-advance?courier=7644',{method:'POST',headers:{origin:'https://hub.example','content-type':'application/json'},body:JSON.stringify(payload)});
 const forbidden=await c.courier360SalaryAdvance(request.clone(),{SUPABASE_SERVICE_ROLE_KEY:'key',SUPABASE_URL:'https://db.example'},{role:'courier',username:'x'});assert.equal(forbidden.status,403);assert.equal(saved,null);
 const success=await c.courier360SalaryAdvance(request,{SUPABASE_SERVICE_ROLE_KEY:'key',SUPABASE_URL:'https://db.example'},{role:'admin',username:'admin'});assert.equal(success.status,200);assert.equal(saved.courier_id,'7644');assert.equal(saved.status,'requested');assert.equal(saved.monthly_amount_huf,30000);assert.equal(saved.start_date,'2026-12-01');
});

test('approved advance row alone gets the green-border marker',()=>{
 const code=fs.readFileSync('jitt_hub/daily-tasks.js','utf8');const part=code.slice(code.indexOf('function dailyTaskRow('),code.indexOf('function renderDailyRoster('));
 const c={dailyTaskGroup:'advances',dailyTasksPayload:{},esc:v=>String(v??''),advanceStatuses:{approved:'Jóváhagyott igény',requested:'Elbírálásra vár'},c360Date:v=>v,huf:v=>String(v)};vm.createContext(c);vm.runInContext(part,c);
 assert.match(c.dailyTaskRow({courier_id:7644,status:'approved',start_date:'2026-12-01'},0),/daily-advance-approved/);
 assert.doesNotMatch(c.dailyTaskRow({courier_id:7644,status:'requested',start_date:'2026-12-01'},0),/daily-advance-approved/);
});

test('paid and closed requests are excluded from the advance list without changing row indexes',()=>{
 const code=fs.readFileSync('jitt_hub/daily-tasks.js','utf8');const part=code.slice(code.indexOf('function dailyVisibleRows('),code.indexOf('function renderDailyTasks('));const c={};vm.createContext(c);vm.runInContext(part,c);
 const source=[{status:'closed'},{status:'approved'},{status:'paid'},{status:'rejected'},{status:'requested'},{status:'done'}];
 const result=c.dailyVisibleRows('advances',source);assert.deepEqual(Array.from(result,x=>x.index),[1,3,4]);assert.equal(c.dailyVisibleRows('quality',source).length,6);
});
