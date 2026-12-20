import assert from 'node:assert/strict';
import {buildExpenseInvoice,buildTemplateInvoice} from '../jitt_hub/hub-billingo-expense.mjs';
const args={courierId:'7644',month:'2026-11',type:'device',amount:2100,priceType:'gross',vat:'27%',partnerId:10,blockId:20,fulfillmentDate:'2026-11-30',dueDate:'2026-12-08'};
const result=buildExpenseInvoice(args);
assert.equal(result.items[0].unit_price,2100);assert.equal(result.items[0].unit_price_type,'gross');assert.equal(result.items[0].vat,'27%');
assert.notEqual(result.vendor_id,buildExpenseInvoice({...args,type:'expense'}).vendor_id);
assert.throws(()=>buildExpenseInvoice({...args,amount:0}));assert.throws(()=>buildExpenseInvoice({...args,vat:'?'}));
assert.throws(()=>buildExpenseInvoice({...args,fulfillmentDate:'2026-02-31'}));assert.throws(()=>buildExpenseInvoice({...args,dueDate:'2026-11-01'}));
console.log('Expense invoice builder: OK');
const template={id:'12345678-1234-4234-8234-123456789abc',lines:[{name:'Használati díj',sources:['vehicle_fee','device_fee']}]};
const snapshot={items:[{section:'finance',item_key:'vehicle_fee',amount_value:-10000},{section:'finance',item_key:'device_fee',amount_value:-2000}]};
const input={...args,priceType:'net',template,snapshot,paymentMethod:'wire_transfer',vatByLine:['27%']};
assert.equal(buildTemplateInvoice(input).items[0].unit_price,12000);
assert.equal(buildTemplateInvoice(input).items[0].unit_price_type,'gross');
const netExample={...input,snapshot:{items:[{section:'finance',item_key:'vehicle_fee',amount_value:-24500},{section:'finance',item_key:'device_fee',amount_value:-2100}]}};
delete netExample.priceType;
const netItem=buildTemplateInvoice(netExample).items[0];
assert.equal(netItem.unit_price,26600);assert.equal(netItem.unit_price_type,'gross');assert.equal(netItem.vat,'27%');
const atk=buildTemplateInvoice({...input,vatByLine:['ÁKK']}).items[0];
assert.equal(atk.vat,'ÁKK');assert.equal(atk.entitlement,'ATK');assert.equal(atk.unit_price,12000);
assert.equal(buildTemplateInvoice(input).items[0].entitlement,undefined);
assert.throws(()=>buildTemplateInvoice({...input,snapshot:{items:snapshot.items.slice(0,1)}}),/hiányzik/);
assert.throws(()=>buildTemplateInvoice({...input,vatByLine:[]}),/áfakulcsot/);
assert.throws(()=>buildTemplateInvoice({...input,vatByLine:['27%','27%'],template:{...template,lines:[...template.lines,...template.lines]}}),/ismételt/);

const damage={...input,template:{...template,lines:[{name:'Készpénzhiány',sources:['atm_effect']},{name:'Károkozás',sources:['correction_deduction','malus']}]},snapshot:{items:[{section:'finance',item_key:'atm_effect',amount_value:-3318},{section:'finance',item_key:'correction_deduction',amount_value:0},{section:'finance',item_key:'manual_malus',amount_value:0}]},vatByLine:['ÁKK','']};
assert.deepEqual(buildTemplateInvoice(damage).items.map(x=>[x.name,x.unit_price]),[['Készpénzhiány',3318]]);
assert.throws(()=>buildTemplateInvoice({...damage,snapshot:{items:damage.snapshot.items.slice(0,2)}}),/hiányzik/);

// Every template line is gross, including mixed VAT rates; caller cannot opt back into net.
const mixed={...input,priceType:'net',template:{...template,lines:[{name:'Bérlet',sources:['vehicle_fee']},{name:'Eszköz',sources:['device_fee']}]},vatByLine:['27%','ÁKK']};
assert.deepEqual(buildTemplateInvoice(mixed).items.map(x=>[x.unit_price,x.unit_price_type,x.vat]),[[10000,'gross','27%'],[2000,'gross','ÁKK']]);
for(const rate of ['27%','18%','5%','0%','AAM','TAM','ÁKK']) assert.equal(buildTemplateInvoice({...input,vatByLine:[rate]}).items[0].unit_price_type,'gross');
