const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source=fs.readFileSync('jitt_hub/courier360.js','utf8');
const code=source.slice(source.indexOf('function c360NovemberStatusDialog'),source.indexOf('function c360Finance(p)'));
const context={esc:value=>String(value??''),paymentDocumentLink:(_p,d)=>`Document ${d.id}`};
vm.createContext(context);vm.runInContext(code,context);
test('November status presents failed invoice for admin decision',()=>{
 const p={periodStart:'2026-11-01',courier:{id:'42'},financeSnapshot:{id:'snapshot'},
   payment:{transfer:{document:{id:'doc-1'}}},
   workflowStates:{settlement:{status:'done'},tig:{status:'done'},invoice_submit:{status:'done'},invoice_check:{status:'open',status_note:'Hiba'}}};
 let html=context.c360NovemberStatusDialog(p);
 assert.match(html,/Teljesítés-összesítő/);assert.match(html,/Számlakezelés/);assert.match(html,/Kifizetés/);
 assert.match(html,/Document doc-1/);assert.match(html,/Hiba/);
 assert.match(html,/Számla elfogadása/);assert.match(html,/Visszaküldés számlafeltöltésre/);
 p.workflowStates.invoice_check.status='done';html=context.c360NovemberStatusDialog(p);
 assert.doesNotMatch(html,/data-c360-november-review/);
});
