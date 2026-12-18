const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('Template editor combines selected expenses and saves a reusable template',async()=>{
  const els=new Map(),events={},saved=[];
  const element=key=>{if(!els.has(key))els.set(key,{value:'',textContent:'',innerHTML:'',disabled:false});return els.get(key);};
  const board={querySelector:element,addEventListener:(name,fn)=>events[name]=fn};
  const nav={addEventListener(){}};
  const context={document:{querySelector:s=>s.includes('data-view')?board:nav},Intl,URLSearchParams,Set,Number,String,Array,Object,Promise,JSON,console,
    esc:v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c])),
    api:async(path,options)=>{
      if(path.startsWith('/api/courier360-profile?'))return {profile:{company_name:'Futár Kft.',tax_number:'12345678-1-12'}};
      if(path.startsWith('/api/hub-finance-workbench?'))return {state:'snapshot',row:{vehicleUsageFeeHuf:10000,deviceFeeHuf:2000}};
      if(options?.method==='POST'){saved.push(JSON.parse(options.body));return {template:{id:'test-id'}};}
      return {templates:[]};
    }};
  vm.runInNewContext(fs.readFileSync('jitt_hub/invoice-templates.js','utf8'),context);
  const click=async selector=>events.click({target:{closest:()=>({dataset:{},disabled:false,matches:value=>value===selector})}});
  const drop=(key,index=0)=>events.drop({target:{closest:()=>({dataset:{itDrop:String(index)}})},preventDefault(){},dataTransfer:{getData:()=>key}});
  drop('vehicle_fee');drop('device_fee');drop('vehicle_fee');
  assert.equal((element('[data-it-lines]').innerHTML.match(/Autóhasználati díj eltávolítása/g)||[]).length,1);
  events.input({target:{matches:()=>true,dataset:{itLineName:'0'},value:'Közös díj'}});
  element('[data-it-name]').value='Díjsablon';element('[data-it-block]').value='Futárok';
  element('[data-it-courier]').value='7644';element('[data-it-month]').value='2026-11';
  await click('[data-it-preview]');
  assert.match(element('[data-it-buyer]').textContent,/Futár Kft\./);
  assert.match(element('[data-it-lines]').innerHTML,/12\s?000 Ft/);
  await click('[data-it-add-line]');
  await click('[data-it-save]');
  assert.equal(saved.length,1);assert.equal(saved[0].lines.length,1);assert.equal(saved[0].name,'Díjsablon');assert.equal(saved[0].blockName,'Futárok');assert.deepEqual([...saved[0].lines[0].sources],['vehicle_fee','device_fee']);
});
