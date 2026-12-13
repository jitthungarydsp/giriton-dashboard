const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('bulk publication uses all couriers, reports individual failures and preserves selected month',async()=>{
 const script=fs.readFileSync('jitt_hub/daily-tasks.js','utf8');const start=script.indexOf("document.querySelector('[data-hub-pwa-bulk]')?.addEventListener");const end=script.indexOf('\nfunction renderDailyCourierStatuses',start);
 let handler;const status={textContent:''},source={value:'excel'},phase={value:'original'},save={},monthControl={},button={disabled:false};
 const panel={dataset:{month:'2026-11'},querySelector:s=>({'[data-hub-pwa-bulk-status]':status,'[data-hub-pwa-source]':source,'[data-hub-pwa-phase]':phase,'[data-hub-pwa-save]':save})[s]};button.closest=()=>panel;button.addEventListener=(_,fn)=>handler=fn;
 const calls=[];const context={document:{querySelector:s=>s==='[data-hub-pwa-bulk]'?button:monthControl},window:{confirm:()=>true},dailyTasksPayload:{settlementMonth:'2026-11',roster:{rows:[{courier_id:1,courier_name:'A'},{courier_id:2,courier_name:'B'}]},statuses:{rows:[{courier_id:1}]}},api:async(_,options)=>{const body=JSON.parse(options.body);calls.push(body);if(body.courier==='2')throw Error('hiba');return {publication:{saved:1,unchanged:0}}},loadDailyTasks:async()=>{}};
 vm.runInNewContext(script.slice(start,end),context);await handler({currentTarget:button});
 assert.deepEqual(calls.map(x=>x.courier),['1','2']);assert(calls.every(x=>x.month==='2026-11'&&x.phase==='original'));assert.match(status.textContent,/1 új snapshot.*1 sikertelen.*B #2: hiba/);assert.equal(button.disabled,false);
 phase.value='hidden';calls.length=0;await handler({currentTarget:button});assert.equal(calls.length,0);assert.match(status.textContent,/elfogadást engedő/);
});
