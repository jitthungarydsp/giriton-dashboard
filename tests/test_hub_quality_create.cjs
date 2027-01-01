const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

test('quality event offers creation only for a complete unclaimed event',()=>{
 const source=fs.readFileSync('jitt_hub/courier360.js','utf8');
 const part=source.slice(source.indexOf('const c360QualityEvents'),source.indexOf('function c360StatisticsCards'));
 const ctx={document:{addEventListener(){}},esc:String,c360Date:String};vm.createContext(ctx);vm.runInContext(part,ctx);
 const event={date:'2026-12-23',routeId:'1652394',complaints:[],complaintsComplete:true};
 const context={topic:'uncleanedTimeWindowLate',key:'uncleaned:0',courier:{id:'7244'}};
 assert.match(ctx.c360QualityComplaints(event,context),/Reklamáció felvétele/);
 assert.doesNotMatch(ctx.c360QualityComplaints({...event,complaintsComplete:false},context),/Reklamáció felvétele/);
 assert.doesNotMatch(ctx.c360QualityComplaints({...event,routeId:''},context),/Reklamáció felvétele/);
 assert.doesNotMatch(ctx.c360QualityComplaints({...event,complaints:[{id:'case',status:'open'}]},context),/Reklamáció felvétele/);
});

test('new complaint uses selected event and opens the existing Reki case',async()=>{
 const source=fs.readFileSync('jitt_hub/reki.js','utf8');
 const part=source.slice(source.indexOf('function openRekiCreate('),source.indexOf('function rekiGoogleFormUrl('));
 const status={textContent:''},button={disabled:false},form={elements:{message:{value:'Futár indoklása',readOnly:false},category:{value:'Túra alatti késés',disabled:false}},isConnected:true,reportValidity:()=>true,querySelector:s=>s.includes('status')?status:button};
 const root={innerHTML:'',querySelector:()=>form},title={textContent:''},dialog={open:false,showModal(){this.open=true}};
 const id='00000000-0000-4000-8000-000000000001';let submitted,opened,refreshed=0;
 const ctx={crypto:{randomUUID:()=>id},esc:String,rekiTopics:{uncleanedTimeWindowLate:'Címkésés'},rekiFormCategories:{'Túra alatti késés':[]},
   $:s=>s==='#reki-dialog'?dialog:s==='#reki-case'?root:title,loadReki:()=>{},rekiDataRows:data=>data.cases,
   api:async(url,options)=>{if(options){submitted=JSON.parse(options.body);return {ok:true,id:'saved'};}return {cases:[{id:'saved',status:'open'}]};},
   openRekiCase:row=>{opened=row;}};
 vm.createContext(ctx);vm.runInContext(part,ctx);
 ctx.openRekiCreate({event:{date:'2026-12-23',routeId:'1652394',label:'Túra #1652394',note:'2 cím'},topic:'uncleanedTimeWindowLate',courier:{id:'7244',name:'Futár'},month:'2026-12'},()=>{refreshed++;});
 assert.equal(dialog.open,true);await form.onsubmit({preventDefault(){}});
 assert.equal(submitted.operation,'create');assert.equal(submitted.data.courier,'7244');assert.equal(submitted.data.items[0].routeId,'1652394');assert.equal(submitted.data.request_id,id);
 assert.equal(opened.id,'saved');assert.equal(refreshed,1);
});
