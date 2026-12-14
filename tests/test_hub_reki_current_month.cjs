const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('month picker includes current and preceding Budapest month regardless of available metrics',()=>{
 const html=fs.readFileSync('jitt_hub/index.html','utf8');const start=html.indexOf('    function updateHubMonthOptions('),end=html.indexOf('    updateHubMonthOptions();',start);assert(start>=0&&end>start);
 const picker={value:'2026-10',options:[{value:'2026-10'},{value:'2026-09'}],set innerHTML(value){this.html=value;this.options=[...value.matchAll(/value="([^"]+)"/g)].map(m=>({value:m[1]}));}};
 const date=class extends Date{constructor(...a){super(...(a.length?a:['2026-12-13T23:30:00Z']))}};
 const context={$:()=>picker,Intl,Date:date,esc:String,monthLabel:String};vm.runInNewContext(html.slice(start,end)+'\nupdateHubMonthOptions(["2026-10"]);',context);
 assert.deepEqual(picker.options.map(o=>o.value),['2026-12','2026-11','2026-10','2026-09']);assert.equal(picker.value,'2026-10');
 vm.runInNewContext('updateHubMonthOptions(["2026-08"]);',context);assert.equal(picker.options.filter(o=>o.value==='2026-12').length,1);assert.equal(picker.options.at(-1).value,'2026-08');
});
