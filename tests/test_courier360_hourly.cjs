const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const c={URL,URLSearchParams,Request,Response,fetch,TextEncoder,TextDecoder,Intl,Date,AbortSignal,atob,console};
vm.createContext(c);vm.runInContext(fs.readFileSync('jitt_hub/worker.js','utf8').replace('export default','const worker ='),c);
test('hourly rate uses saved net and completed attendance, reports missing and ambiguous records',async()=>{
 let rows=[{work_date:'2026-11-02',checkin_start:'13:48:00',checkin_end:'21:45:00'},{work_date:'2026-11-03',checkin_start:'22:00:00',checkin_end:'02:00:00'},{work_date:'2026-11-04',checkin_start:'08:00:00',checkin_end:null}];
 c.supabaseFetch=async(_env,_schema,table,params)=>table==='courier_master'?[{courier_id:9458,courier_name:'Lukács 9458 Máté'}]:table==='giriton_attendance_raw'?rows:[];
 c.loadLatestFinanceSnapshots=async()=>[{created_at:'2026-12-01',items:[{section:'finance',amount_kind:'huf',item_key:'payable',amount_value:119500}]}];
 let result=await c.courier360HourlyRate({},'9458','2026-11-01');
 assert.equal(result.seconds,43020);assert.equal(result.days,2);assert.equal(result.incomplete,1);assert.equal(result.hourlyHuf,10000);
 rows=[rows[0],rows[0]];result=await c.courier360HourlyRate({},'9458','2026-11-01');assert.equal(result.available,false);assert.match(result.reason,/Több jelenléti/);
});
