const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

test('újraszámolás a jelenlegi beállításokból számolja a bruttó díjakat',()=>{
  const values={vehicle:'l1_passive',city:'30',region:'0',addresses:'15',delay:'3000',compliance:'3000',rating:'500',loyalty:'1000',phone:'300',vat:'27'};
  const handlers={};
  const form={elements:{loyaltyEnabled:{checked:true},addressEligible:{checked:true},discount:{checked:false}},addEventListener:(name,fn)=>handlers[name]=fn,reportValidity:()=>true};
  const out={innerHTML:'',textContent:''};
  const document={querySelector:s=>s==='#route-calculator-form'?form:out,addEventListener:(name,fn)=>{if(name==='DOMContentLoaded')fn();}};
  const context={document,FormData:class {constructor(){return Object.entries(values)}},Intl};
  vm.runInNewContext(fs.readFileSync('jitt_hub/route-calculator.js','utf8'),context);
  let prevented=false;
  handlers.submit({preventDefault(){prevented=true;}});
  assert.equal(prevented,true);
  assert.match(out.innerHTML,/Bevétel részletei/);
  assert.match(out.innerHTML,/Kiadás · autó- és telefondíj/);
  assert.match(out.innerHTML,/537\s*000 Ft/);
  assert.match(out.innerHTML,/209\s*550 Ft/);
  assert.match(out.innerHTML,/327\s*450 Ft/);
  form.elements.loyaltyEnabled.checked=false;
  handlers.submit({preventDefault(){}});
  assert.match(out.innerHTML,/297\s*450 Ft/);
});
