const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('a supercoordinator rendszámkeresése megjeleníti a futárt',async()=>{
 const source=fs.readFileSync('jitt_hub/courier360.js','utf8');
 const search=source.slice(source.indexOf('async function c360RenderSearch('),source.indexOf('async function c360RefreshLive('));
 const state={sequence:0,expanded:false,filter:''},results={hidden:true,innerHTML:''},status={textContent:''};
 const form={id:'global-search',querySelector:s=>s.includes('results')?results:status,closest:()=>({querySelectorAll:()=>[]}),dispatchEvent:()=>{}};
 const input={value:'AIHT643',form,dataset:{},isConnected:true};let requested='';
 const c={URLSearchParams,AbortSignal,Event,setTimeout:(fn)=>fn(),c360SearchState:()=>state,c360ActiveQuery:()=>'',c360DatedCourierQuery:()=>null,c360AdjustmentQuery:()=>null,c360SearchMatches:()=>[],c360EmbeddedCourierId:()=>'',c360HubId:()=>'',c360RouteQuery:()=>null,c360OperationalMonth:()=> '2026-12',monthLabel:x=>x,
 c360SearchRows:(target,rows)=>{target.hidden=!rows.length;target.innerHTML=rows.map(r=>r.courierName).join(', ')},api:async url=>{requested=url;return {couriers:[{courierId:'9224',courierName:'Teszt Futár',vehiclePlate:'AIHT643',lastUsedOn:'2026-12-27'}]}}};
 vm.createContext(c);vm.runInContext(search,c);await c.c360RenderSearch(input);
 assert.match(requested,/plate=AIHT643/);assert.match(results.innerHTML,/Teszt Futár/);assert.equal(results.hidden,false);assert.match(status.textContent,/1 találat/);
});
