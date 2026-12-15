const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('Settlement complaints can be pinned individually with their own month and complaint',()=>{
  const bar={hidden:true,innerHTML:''},buttons=[];
  const context={Map,esc:v=>String(v??''),$:(selector)=>selector==='#c360-pinned'?bar:{hidden:true},$$:()=>buttons};
  vm.createContext(context);
  const courier=fs.readFileSync('jitt_hub/courier360.js','utf8');
  vm.runInContext(courier.slice(0,courier.indexOf('const c360Today')),context);
  const first={id:'complaint-one',courier_id:9458,courier_name:'Lukács Máté',document_month:'2026-11-01'};
  assert.equal(context.pinSettlementComplaint(first),true);
  assert.equal(bar.hidden,false);assert.match(bar.innerHTML,/Lukács Máté/);assert.match(bar.innerHTML,/9458/);
  assert.equal(context.pinSettlementComplaint({id:'complaint-two',courier_id:6909,courier_name:'Bajorhegyi Ádám',document_month:'2026-10-01'}),true);
  assert.match(bar.innerHTML,/9458/);assert.match(bar.innerHTML,/6909/);
  const saved=vm.runInContext('c360PinnedCouriers.get("9458")',context);
  assert.equal(saved.month,'2026-11');assert.equal(saved.complaintId,'complaint-one');
  assert.equal(context.pinSettlementComplaint({...first,courier_id:'invalid'}),false);
  assert.equal(vm.runInContext('c360PinnedCouriers.size',context),2);
});
