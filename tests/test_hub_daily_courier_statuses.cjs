const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('jitt_hub/daily-tasks.js','utf8');
test('Courier status view shows current status, absent settlement and month-specific finance links',()=>{
 let handler,opened;const filterUi={innerHTML:""},selectUi={innerHTML:""};
 const ctx={setTimeout,clearTimeout,dailyStatusFilter:'',dailyPreparedOnly:false,dailyTasksPayload:{settlementMonth:'2026-11',statuses:{rows:[{courier_id:9245,courier_name:'Noel',dashboard_status_label:'Elszámolás elfogadására vár'}]},roster:{rows:[{courier_id:9245,courier_name:'Noel'},{courier_id:6909,courier_name:'Ádám'}]}},
 esc:v=>String(v),rekiText:v=>v.toLowerCase(),c360Date:String,document:{addEventListener:(name,fn)=>{if(name==='click' && String(fn).includes('[data-daily-status-courier]'))handler=fn;},querySelector:selector=>selector==='#daily-status-counts'?filterUi:selectUi},$:()=>({}),closeWorkPanel:()=>{},openCourier360:(id,args)=>opened={id,...args}};
 vm.createContext(ctx);vm.runInContext(source.slice(source.indexOf('const dailyWorkflowGateLabels')),ctx);
 const root={innerHTML:'',replaceChildren(){this.innerHTML='';}};
 ctx.renderDailyCourierStatuses(root,'',null);
 assert.match(filterUi.innerHTML,/Összes futár · 2/);
 assert.match(filterUi.innerHTML,/A lakatok nem tölthetők be/);
 ctx.dailyTasksPayload.workflowHolds={rows:[{courier_id:6909,status:'done'}]};
 ctx.dailyTasksPayload.workflowGates={rows:[{action_key:'manual_gate_invoice_upload',status:'done',status_note:'{}'}]};
 ctx.renderDailyCourierStatuses(root,'',null);
 assert.match(filterUi.innerHTML,/1 zárolva, 1 nyitva/);
 assert.equal(filterUi.holdGroups.get('').length,2);
 assert.equal(filterUi.holdGroups.get('Elszámolás elfogadására vár').join(','),'9245');
 assert.equal(ctx.dailyBudapestToUtc('2026-12-16T00:00'),'2026-12-15T23:00:00.000Z');
 assert.throws(()=>ctx.dailyBudapestToUtc('2026-03-29T02:30'));
 assert.throws(()=>ctx.dailyBudapestToUtc('2026-10-25T02:30'));
 assert.match(filterUi.innerHTML,/Elszámolás elfogadására vár · 1/);
 ctx.dailyStatusFilter='Elszámolás elfogadására vár';ctx.renderDailyCourierStatuses(root,'',null);assert(!root.innerHTML.includes('Ádám'));assert.match(root.innerHTML,/Státuszlevél küldése/);
 ctx.dailyStatusFilter='';ctx.renderDailyCourierStatuses(root,'',null);
 assert.match(root.innerHTML,/Elszámolás elfogadására vár/);assert.match(root.innerHTML,/Nincs rögzített elszámolás/);
 ctx.dailyTasksPayload.statuses.rows[0].dashboard_status_label='Reklamáció';ctx.renderDailyCourierStatuses(root,'',null);
 assert.match(root.innerHTML,/data-status-courier="9245" data-status-label="Reklamáció" data-status-month="2026-11"/);
 for(const status of ['Számla ellenőrzésre vár','Számlaellenőrzésre vár']){
  ctx.dailyTasksPayload.statuses.rows[0].dashboard_status_label=status;ctx.renderDailyCourierStatuses(root,'',null);
  assert(root.innerHTML.includes(`data-status-courier="9245" data-status-label="${status}" data-status-month="2026-11" aria-haspopup="dialog"`));
 }
 ctx.dailyTasksPayload.statuses.rows[0].dashboard_status_label='Elszámolás elfogadására vár';
 ctx.dailyTasksPayload.financeDrafts={rows:[{courier_id:9245}]};ctx.renderDailyCourierStatuses(root,'',null);
 assert.match(root.innerHTML,/<tr class="daily-finance-in-progress"><th>.*Noel #9245/);
 assert.match(root.innerHTML,/Pénzügyi szerkesztés folyamatban/);
 ctx.dailyTasksPayload.financeDrafts={rows:[]};ctx.renderDailyCourierStatuses(root,'',null);
 assert.doesNotMatch(root.innerHTML,/daily-finance-in-progress-label/);
 assert.match(root.innerHTML,/Nem tölthető be/);
 ctx.dailyTasksPayload.preparedSnapshots={rows:[{courier_id:6909,created_at:'2026-12-14T08:00:00Z'}]};
 ctx.renderDailyCourierStatuses(root,'',null);assert.match(root.innerHTML,/Elmentve · 2026-12-14T08:00:00Z/);assert.match(root.innerHTML,/Nincs mentett snapshot/);
 ctx.dailyPreparedOnly=true;ctx.renderDailyCourierStatuses(root,'',null);assert.match(root.innerHTML,/Ádám/);assert(!root.innerHTML.includes('Noel'));assert.match(filterUi.innerHTML,/Összes futár · 1/);
 ctx.dailyTasksPayload.preparedSnapshots={error:'Forráshiba'};ctx.renderDailyCourierStatuses(root,'',null);assert.match(root.innerHTML,/nem tölthető be/);ctx.dailyPreparedOnly=false;
 ctx.renderDailyCourierStatuses(root,'noel',null);assert(!root.innerHTML.includes('Ádám'));
 handler({target:{closest:()=>({dataset:{dailyStatusCourier:'9245'}})}});
 assert.equal(opened.id,'9245');assert.equal(opened.tab,'finance');assert.equal(opened.month,'2026-11');
 ctx.dailyTasksPayload.statuses={error:'Forráshiba'};ctx.renderDailyCourierStatuses(root,'',null);assert.match(root.innerHTML,/Forráshiba/);
});
