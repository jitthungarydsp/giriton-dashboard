const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

test('attendance aggregation excludes ambiguous names and marks incomplete or duplicate days',async()=>{
  const c={URL,URLSearchParams,Request,Response,fetch,TextEncoder,TextDecoder,Intl,Date,AbortSignal,atob,console};
  vm.createContext(c);vm.runInContext(fs.readFileSync('jitt_hub/worker.js','utf8').replace('export default','const worker ='),c);
  c.supabaseFetch=async(_env,_schema,table)=>table==='courier_master'?[{courier_id:1,courier_name:'A'},{courier_id:2,courier_name:'B'},{courier_id:3,courier_name:'C'},{courier_id:4,courier_name:'C'}]:[
    {courier_name:'A',work_date:'2026-11-01',checkin_start:'22:00:00',checkin_end:'02:00:00'},
    {courier_name:'A',work_date:'2026-11-02',checkin_start:'08:00:00',checkin_end:'10:00:00'},
    {courier_name:'B',work_date:'2026-11-03',checkin_start:'08:00:00',checkin_end:null},
    {courier_name:'B',work_date:'2026-11-03',checkin_start:'08:00:00',checkin_end:'09:00:00'},
    {courier_name:'C',work_date:'2026-11-01',checkin_start:'08:00:00',checkin_end:'10:00:00'}];
  const data=await (await c.financeAttendance(new Request('https://example.test/api/finance-attendance?month=2026-11'),{})).json();
  assert.equal(data.periodStart,'2026-11-01');assert.equal(data.rows.length,2);
  assert.equal(data.rows[0].seconds,21600);assert.equal(data.rows[0].incomplete,false);assert.equal(data.rows[1].incomplete,true);
});

test('finance charts disclose missing details and gross hourly rate uses matching revenue and hours',async()=>{
  const elements=new Map();for(const id of ['#month','#finance-expense-all','#finance-expense-all-legend','#finance-expense-all-note','#finance-income-all','#finance-income-all-legend','#finance-income-all-note','#finance-impact-hourly'])elements.set(id,{style:{},dataset:{},innerHTML:'',textContent:'',value:'2026-11'});
  const c={document:{querySelector:id=>elements.get(id)},window:{},Date,Map,Number,Math,encodeURIComponent};vm.createContext(c);
  vm.runInContext(fs.readFileSync('jitt_hub/finance-impact.js','utf8'),c);
  const data={periodStart:'2026-11-01',totals:{income:600,deductions:100},couriers:[
    {courierId:'1',snapshotIsPublished:true,financeIncomeAvailable:true,income:200,base:180,tip:20,vehicleFee:20,deviceFee:10,atm:20},
    {courierId:'2',snapshotIsPublished:true,financeIncomeAvailable:true,income:400,base:400,vehicleFee:null,deviceFee:null}]};
  const payload={periodStart:'2026-11-01',rows:[{courierId:'1',seconds:7200,incomplete:false},{courierId:'2',seconds:3600,incomplete:true}]};
  c.renderFinanceImpact(data,'2026-11',async()=>payload,n=>String(n),new Intl.NumberFormat('hu-HU'),n=>String(n),true);
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(elements.get('#finance-expense-all-legend').innerHTML,/Nem részletezett/);
  assert.match(elements.get('#finance-expense-all-note').textContent,/1 mentésben/);
  assert.match(elements.get('#finance-impact-hourly').innerHTML,/100 \/ óra/);
  assert.match(elements.get('#finance-impact-hourly').innerHTML,/1 \/ 2/);
});
