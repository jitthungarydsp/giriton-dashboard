const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('playwright');
test('operational overview merges sources, filters, and loads only the selected timeline',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1500,height:900}});
  const html=fs.readFileSync('jitt_hub/index.html','utf8');
  const section=html.slice(html.indexOf('<section class="board attendance-board" id="courier360-operational"'),html.indexOf('<section class="board" data-view="couriers"'));
  await page.setContent('<div id="app"><div id="attendance-courier-search"></div><select id="attendance-warehouse"><option value="">Minden</option><option>BUD2</option></select><button id="attendance-refresh">Frissítés</button>'+section.replace(' data-view="attendance" hidden',' data-view="attendance"')+'</div>');
  await page.addStyleTag({content:fs.readFileSync('jitt_hub/courier-attendance-operational.css','utf8')});
  await page.evaluate(()=>{
   window.$=s=>document.querySelector(s);window.esc=v=>String(v??'');window.c360SearchControls=()=>'<form><input id="attendance-c360-search-input"></form>';
   window.c360HubId=()=>'';window.c360AdjustmentQuery=()=>false;window.c360DatedCourierQuery=()=>false;window.c360SearchText=v=>String(v||'').toLowerCase();window.c360ActiveQuery=()=>'';window.c360Time=v=>String(v).slice(11,16)||'—';
   window.c360SearchState=()=>({liveRows:[],sequence:0});window.c360DismissSearch=()=>{};window.c360DailyRoutes=p=>'<p>Idővonal: '+p.operational.routeEvents.length+'</p>';
   window.openCourier360=(id)=>window.opened=id;window.calls=[];
   window.api=async url=>{calls.push(url);
    if(url.includes('scope=timeline'))return {date:'2026-12-28',courier:{id:'1'},operational:{routeEvents:[{}]},sources:[]};
    if(url.includes('courier360-active'))return {couriers:[{courierId:'1',courierName:'Első',status:'Rakodik',warehouse:'BUD2',at:'2026-12-28T11:00:00Z',routeId:'42',queueAt:'2026-12-28T10:00:00Z',source:'Kifli Hub',stale:false,loadingDetails:{ramp:'3',items:[{label:'Láda',value:'4'}]}},{courierId:'2',courierName:'Második',status:'Túrán',warehouse:'BUD1',at:'2026-12-28T11:00:00Z',source:'Kifli Hub',stale:true},{courierId:'3',courierName:'Harmadik',status:'Túrára vár',warehouse:'BUD1',at:'2026-12-28T11:00:00Z',source:'Kifli Hub',stale:false},{courierId:'4',courierName:'Eltérő',status:'Túrán',warehouse:'BUD1',waitingForRoute:true,waitingWarehouse:'BUD1',at:'2026-12-28T11:00:00Z',source:'Kifli Hub',stale:false}]};
    return {date:'2026-12-28',attendanceFresh:true,syncedAt:'2026-12-28T11:00:00Z',couriers:[{courierId:'1',courierName:'Első',status:'arrived',checkin:'09:10',shifts:[{start:'09:30',warehouse:'BUD2'}]}]};
   };
  });
  await page.addScriptTag({content:fs.readFileSync('jitt_hub/courier-attendance.js','utf8')});
  await page.evaluate(()=>openAttendance());
  await page.getByText('Rakodik',{exact:true}).first().waitFor();
  assert.equal(await page.locator('#attendance-rows tr').count(),4);
  assert.match(await page.locator('#attendance-rows').innerText(),/09:10/);
  assert.match(await page.locator('#attendance-rows').innerText(),/Nincs friss adat/);
  assert.equal(await page.evaluate(()=>calls.filter(x=>x.includes('scope=timeline')).length),0);
  await page.locator('.attendance-state-filters [data-attendance-filter=loading]').click();assert.equal(await page.locator('#attendance-rows tr').count(),1);
  await page.locator('[data-attendance-expand="1"]').click();await page.getByText('Idővonal: 1').waitFor();
  assert.equal(await page.locator('[data-attendance-expand="1"]').evaluate(e=>e.closest('tr').nextElementSibling.className),'attendance-inline-detail-row');
  assert.match(await page.locator('#attendance-detail').innerText(),/Rámpaszakasz: 3/);assert.match(await page.locator('#attendance-detail').innerText(),/Láda: 4/);
  assert.equal(await page.evaluate(()=>calls.filter(x=>x.includes('scope=timeline')).length),1);
  await page.locator('[data-attendance-courier="1"]').click();assert.equal(await page.evaluate(()=>window.opened),'1');
  await page.locator('[data-attendance-close]').click();assert.equal(await page.locator('#attendance-detail').isVisible(),false);
  await page.locator('.attendance-state-filters [data-attendance-filter=queue]').click();assert.match(await page.locator('#attendance-rows').innerText(),/Harmadik/);assert.match(await page.locator('#attendance-rows').innerText(),/Túrára vár/);assert.match(await page.locator('#attendance-rows').innerText(),/Eltérő/);assert.match(await page.locator('#attendance-rows').innerText(),/eltérő jelzés/);
  await page.evaluate(()=>closeAttendance());
 }finally{await browser.close()}
});
test('attendance-only identified couriers and explicit queue status remain visible',()=>{
 const vm=require('node:vm');const context={URL,URLSearchParams,Request,Response,fetch,TextEncoder,TextDecoder,Intl,Date,AbortSignal,atob,console};
 vm.createContext(context);vm.runInContext(fs.readFileSync('jitt_hub/worker.js','utf8').replace('export default','const worker ='),context);
 const result=context.courierAttendanceBoard({date:'2026-12-28',now:new Date('2026-12-28T11:00:00Z'),hub:[],directory:[{courier_id:123,courier_name:'Example'}],attendance:[{courier_name:'Example',checkin_start:'09:00',fetched_at:'2026-12-28T10:59:00Z'}]});
 assert.equal(result.couriers.length,1);assert.equal(result.couriers[0].courierId,'123');assert.equal(result.couriers[0].status,'arrived');
 assert.equal(context.courier360MonitorStatus('IN_QUEUE','',false,true),'Sorban vár');
});
