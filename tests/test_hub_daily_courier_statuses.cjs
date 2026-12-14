const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('jitt_hub/daily-tasks.js','utf8');
test('Courier status view shows current status, absent settlement and month-specific finance links',()=>{
 let handler,opened;const filterUi={innerHTML:""},selectUi={innerHTML:""};
 const ctx={dailyStatusFilter:'',dailyPreparedOnly:false,dailyTasksPayload:{settlementMonth:'2026-11',statuses:{rows:[{courier_id:9245,courier_name:'Noel',dashboard_status_label:'Elszámolás elfogadására vár'}]},roster:{rows:[{courier_id:9245,courier_name:'Noel'},{courier_id:6909,courier_name:'Ádám'}]}},
 esc:v=>String(v),rekiText:v=>v.toLowerCase(),c360Date:String,document:{addEventListener:(name,fn)=>{if(name==='click' && String(fn).includes('[data-daily-status-courier]'))handler=fn;},querySelector:selector=>selector==='#daily-status-counts'?filterUi:selectUi},$:()=>({}),closeWorkPanel:()=>{},openCourier360:(id,args)=>opened={id,...args}};
 vm.createContext(ctx);vm.runInContext(source.slice(source.indexOf('function renderDailyCourierStatuses')),ctx);
 const root={innerHTML:'',replaceChildren(){this.innerHTML='';}};
 ctx.renderDailyCourierStatuses(root,'',null);
 assert.match(filterUi.innerHTML,/Összes futár · 2/);
 assert.match(filterUi.innerHTML,/Elszámolás elfogadására vár · 1/);
 ctx.dailyStatusFilter='Elszámolás elfogadására vár';ctx.renderDailyCourierStatuses(root,'',null);assert(!root.innerHTML.includes('Ádám'));assert.match(root.innerHTML,/Státuszlevél küldése/);
 ctx.dailyStatusFilter='';ctx.renderDailyCourierStatuses(root,'',null);
 assert.match(root.innerHTML,/Elszámolás elfogadására vár/);assert.match(root.innerHTML,/Nincs rögzített elszámolás/);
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
