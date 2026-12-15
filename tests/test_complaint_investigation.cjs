const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('Investigation uses the saved month and renders route and quality details',()=>{
  const source=fs.readFileSync('jitt_hub/status-dialog.js','utf8');
  const ctx={esc:value=>String(value??''),c360Date:String,complaintStatusLabel:row=>row.status,complaintActionLabel:x=>x};vm.createContext(ctx);
  vm.runInContext(source.slice(source.indexOf('function statusDialogInvestigation'),source.indexOf('function statusDialogFinanceBlocks')),ctx);
  const p={periodStart:'2026-11-01',complaints:[{status:'new',document_type:'settlement',message:'Teszt'}],
    complaintFinanceDetails:{savedRow:{usageDetails:{routeRows:[{day:'2026-11-22',routeType:'Express',routeId:'123'},{day:'2026-11-23',routeType:'City',routeId:'124'}]}}},
    complaintStatistics:{qualitySummary:{noShowCount:1,lateShiftCount:0,cleanedTimeWindowLateCount:null,uncleanedTimeWindowLateCount:2,details:{noShow:[{date:'2026-11-20',label:'Műszak',note:'nem jelent meg'}]}}}};
  const html=ctx.statusDialogInvestigation(p);
  assert.match(html,/Express túra az elszámolásban: Igen · 1 túra/);assert.match(html,/Vasárnapi túra az elszámolásban: Igen · 1 túra/);
  assert.match(html,/No-show: Igen · 1/);assert.match(html,/Műszakkésés: Nem/);assert.match(html,/Mentesített késés: Nincs adat/);
  assert.match(html,/2026-11-22/);assert.match(html,/Elszámolási reklamációk: 1/);
  assert.match(ctx.statusDialogInvestigation({periodStart:'2026-11-01'}),/Nincs elérhető mentett adat/);
});
