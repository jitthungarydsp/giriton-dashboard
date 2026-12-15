const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('Complaint finance shows saved income and expense without inventing missing amounts',()=>{
  const source=fs.readFileSync('jitt_hub/status-dialog.js','utf8');
  const ctx={esc:value=>String(value),huf:value=>`${Number(value)} Ft`};vm.createContext(ctx);
  vm.runInContext(source.slice(source.indexOf('function statusDialogFinanceBlocks'),source.indexOf('function statusDialogFinance(p)')),ctx);
  const snapshot={items:[
    {section:'finance',item_key:'base',amount_value:477300},
    {section:'finance',item_key:'vehicle_fee',amount_value:-272700},
    {section:'finance',item_key:'correction_income',amount_value:0},
    {section:'finance',item_key:'income',amount_value:1023674},
    {section:'finance',item_key:'deductions',amount_value:-308900},
    {section:'tig',item_key:'base',amount_value:999999},
  ]};
  const html=ctx.statusDialogFinanceBlocks(snapshot);
  assert.match(html,/Bevétel/);assert.match(html,/Kiadás/);assert.match(html,/477300 Ft/);assert.match(html,/-272700 Ft/);
  assert.match(html,/1023674 Ft/);assert.match(html,/-308900 Ft/);assert.match(html,/Nincs adat/);
  assert.doesNotMatch(html,/999999 Ft/);assert.match(ctx.statusDialogFinanceBlocks(null),/Nincs elérhető/);
});
