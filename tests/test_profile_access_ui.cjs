const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('jitt_hub/daily-tasks.js','utf8');
test('inactive profile is excluded from settlement statuses even with a workflow row',()=>{
  const filters={innerHTML:''},select={innerHTML:''};
  const ctx={setTimeout,clearTimeout,dailyStatusFilter:'',dailyPreparedOnly:false,
    dailyTasksPayload:{settlementMonth:'2026-11',statuses:{rows:[{courier_id:1,courier_name:'Inactive'},{courier_id:2,courier_name:'Active'}]},
      roster:{rows:[{courier_id:1,courier_name:'Inactive',hub_profile_active:false},{courier_id:2,courier_name:'Active',hub_profile_active:true}]}},
    esc:String,rekiText:v=>v.toLowerCase(),c360Date:String,document:{addEventListener:()=>{},querySelector:s=>s==='#daily-status-counts'?filters:select},$:()=>({})};
  vm.createContext(ctx);vm.runInContext(source.slice(source.indexOf('const dailyWorkflowGateLabels')),ctx);
  const root={innerHTML:'',replaceChildren(){this.innerHTML=''}};
  ctx.renderDailyCourierStatuses(root,'',null);
  assert.match(root.innerHTML,/Active #2/);assert.doesNotMatch(root.innerHTML,/Inactive #1/);
  ctx.dailyTasksPayload.roster.rows[0].hub_profile_active=true;
  ctx.renderDailyCourierStatuses(root,'',null);assert.match(root.innerHTML,/Inactive #1/);
});
