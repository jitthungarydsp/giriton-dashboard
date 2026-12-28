const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('playwright');
test('warehouse view uses fresh verified ramps, separates waiting and unknown and selects courier',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1500,height:950}});
  const html=fs.readFileSync('jitt_hub/index.html','utf8');
  const section=html.slice(html.indexOf('<section class="board attendance-board" id="courier360-operational"'),html.indexOf('<section class="board" data-view="couriers"'));
  await page.route('**/warehouse-van.png',route=>route.fulfill({status:200,contentType:'image/png',body:fs.readFileSync('jitt_hub/warehouse-van.png')}));
  await page.setContent('<base href="http://test.local/"><div id="app"><div id="attendance-courier-search"></div><select id="attendance-warehouse"><option value="">Minden</option></select><button id="attendance-refresh">Frissítés</button>'+section.replace(' data-view="attendance" hidden',' data-view="attendance"')+'</div>');
  const image='data:image/png;base64,'+fs.readFileSync('jitt_hub/warehouse-ramp-background.png').toString('base64');
  await page.addStyleTag({content:'body{background:#0b0c1c;color:#f5f2ff;font-family:Arial,sans-serif}'+fs.readFileSync('jitt_hub/warehouse-ramp-view.css','utf8').replace('/warehouse-ramp-background.png',image)});
  await page.evaluate(()=>{
    window.$=s=>document.querySelector(s);window.esc=v=>String(v??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
    window.c360SearchControls=()=>'<form><input id="attendance-c360-search-input"></form>';window.c360HubId=()=>'';window.c360AdjustmentQuery=()=>false;window.c360DatedCourierQuery=()=>false;window.c360SearchText=v=>String(v||'').toLowerCase();window.c360ActiveQuery=()=>'';window.c360Time=()=>'';window.c360Date=()=> '12:00';window.c360SearchState=()=>({liveRows:[]});window.c360DismissSearch=()=>{};
    window.openCourier360=id=>window.opened=id;
    window.liveRows=[
      {courierId:'1',courierName:'Első',status:'Rakodik',warehouse:'BUD1',at:'2026-12-28T11:00:00Z',vehiclePlate:'ABC123',stale:false,loadingDetails:{ramp:'2',items:[{label:'Láda',value:'4'}]}},
      {courierId:'2',courierName:'Második',status:'Rakodik',warehouse:'BUD1',at:'2026-12-28T11:00:00Z',stale:false},
      {courierId:'3',courierName:'Harmadik',status:'Túrára vár',warehouse:'BUD1',at:'2026-12-28T11:00:00Z',stale:false},
      {courierId:'4',courierName:'Másik raktár',status:'Rakodik',warehouse:'BUD2',at:'2026-12-28T11:00:00Z',stale:false,loadingDetails:{ramp:'1',items:[]}},
      {courierId:'5',courierName:'Régi adat',status:'Rakodik',warehouse:'BUD1',at:'2026-12-28T08:00:00Z',stale:true,loadingDetails:{ramp:'1',items:[]}},
      {courierId:'6',courierName:'Eltérő jelzés',status:'Túrán',warehouse:'BUD1',waitingForRoute:true,waitingWarehouse:'BUD1',at:'2026-12-28T11:00:00Z',stale:false},
      {courierId:'8530',courierName:'György Roland',status:'Nincs aktív jelzés',warehouse:'BUD2',at:'2026-12-28T12:57:09Z',stale:false,departureAssignment:{routeId:'1654248',warehouse:'BUD2',vehiclePlate:'AUEY002',observedAt:'2026-12-28T12:57:09Z',loadingDetails:{ramp:null,items:[],counts:[{label:'Rendelés',value:'11'}],times:[]}}}
    ];window.api=async url=>url.includes('courier360-active')?{couriers:structuredClone(window.liveRows)}:{date:'2026-12-28',attendanceFresh:true,syncedAt:'2026-12-28T11:00:00Z',couriers:[]};
  });
  await page.addScriptTag({content:fs.readFileSync('jitt_hub/courier-attendance.js','utf8')});
  await page.addScriptTag({content:fs.readFileSync('jitt_hub/warehouse-ramp-view.js','utf8')});
  await page.evaluate(()=>openAttendance());await page.locator('[data-warehouse-view=map]').click();
  await page.getByText('Rámpaszakasz 2',{exact:true}).waitFor();assert.equal(await page.locator('#warehouse-docks [data-warehouse-courier="1"]').count(),1);
  const firstVehicle=page.locator('#warehouse-docks [data-warehouse-courier="1"]'),tooltip=firstVehicle.locator('[role=tooltip]');
  assert.equal(await tooltip.isVisible(),false);await firstVehicle.hover();await tooltip.waitFor({state:'visible'});assert.match(await tooltip.innerText(),/Első/);assert.match(await tooltip.innerText(),/Láda: 4/);
  assert.equal(await firstVehicle.locator('img').evaluate(img=>img.complete&&img.naturalWidth>0),true);
  await page.mouse.move(1,1);await firstVehicle.focus();await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab');assert.equal(await tooltip.isVisible(),true);
  assert.doesNotMatch(await page.locator('#warehouse-docks').innerText(),/Rámpaszakasz 1|Régi adat/);
  assert.match(await page.locator('#warehouse-unknown').innerText(),/Második/);
  assert.match(await page.locator('#warehouse-waiting').innerText(),/Harmadik/);
  assert.match(await page.locator('#warehouse-waiting').innerText(),/Eltérő jelzés/);assert.match(await page.locator('#warehouse-waiting').innerText(),/eltérő jelzés/);
  await page.evaluate(()=>{const row=window.liveRows.find(item=>item.courierId==='3');row.status='Rakodik';row.loadingDetails={ramp:'3',items:[]}});
  await page.locator('#warehouse-ramp-refresh').click();await page.getByText('Rámpaszakasz 3',{exact:true}).waitFor();
  assert.equal(await page.locator('#warehouse-docks [data-warehouse-courier="3"]').count(),1);assert.doesNotMatch(await page.locator('#warehouse-waiting').innerText(),/Harmadik/);
  await page.locator('#warehouse-docks [data-warehouse-courier="1"]').click();
  assert.match(await page.locator('#warehouse-courier-detail').innerText(),/ABC123/);
  assert.match(await page.locator('#warehouse-courier-detail').innerText(),/Láda: 4/);
  if(process.env.WAREHOUSE_PREVIEW)await page.screenshot({path:process.env.WAREHOUSE_PREVIEW,fullPage:true});
  await page.locator('[data-warehouse-open="1"]').click();assert.equal(await page.evaluate(()=>window.opened),'1');
  await page.evaluate(()=>{const first=window.liveRows.find(r=>r.courierId==='1');first.status='Nincs aktív jelzés';first.loadingDetails=null;first.departureAssignment={routeId:'1654163',warehouse:'BUD1',vehiclePlate:'AUJK176',observedAt:'2026-12-28T11:00:00Z',loadingDetails:{ramp:'11',items:[{label:'Száraz kocsi',value:'A-263 · parkoló: 2-PRK-A-1'}],counts:[{label:'Nem szkennelt rendelés',value:'0'}],times:[]}};const third=window.liveRows.find(r=>r.courierId==='3');third.status='Nincs aktív jelzés';third.loadingDetails=null;third.departureAssignment={routeId:'1654157',warehouse:'BUD1',loadingDetails:{ramp:'22',items:[],counts:[],times:[]}}});
  await page.locator('#warehouse-ramp-refresh').click();await page.getByText('Rámpaszakasz 11',{exact:true}).waitFor();await page.getByText('Rámpaszakasz 22',{exact:true}).waitFor();
  await page.locator('#warehouse-docks [data-warehouse-courier="1"]').click();assert.match(await page.locator('#warehouse-courier-detail').innerText(),/A-263.*2-PRK-A-1/);assert.match(await page.locator('#warehouse-courier-detail').innerText(),/AUJK176/);assert.match(await page.locator('#warehouse-courier-detail').innerText(),/Túra kiosztva/);
  await page.selectOption('#warehouse-ramp-select','BUD2');assert.equal(await page.locator('#warehouse-docks [data-warehouse-courier="4"]').count(),1);assert.equal(await page.locator('#warehouse-docks [data-warehouse-courier="1"]').count(),0);
  assert.equal(await page.locator('#warehouse-docks [data-warehouse-courier="8530"]').count(),1);assert.match(await page.locator('#warehouse-docks').innerText(),/Rámpa nem ismert · szemléltető hely/);
  await page.locator('#warehouse-docks [data-warehouse-courier="8530"]').click();assert.match(await page.locator('#warehouse-courier-detail').innerText(),/AUEY002/);assert.match(await page.locator('#warehouse-courier-detail').innerText(),/Nincs adat/);
  await page.evaluate(()=>{for(let n=21;n<=24;n++)window.liveRows.push({courierId:String(9000+n),courierName:'Rámpás '+n,status:'Rakodik',warehouse:'BUD2',at:'2026-12-28T12:57:09Z',stale:false,loadingDetails:{ramp:String(n),items:[]}})});
  await page.locator('#warehouse-ramp-refresh').click();await page.getByText('Rámpaszakasz 21',{exact:true}).waitFor();assert.equal(await page.locator('#warehouse-docks [data-warehouse-courier="8530"]').count(),1);assert.match(await page.locator('#warehouse-extra-docks').innerText(),/Rámpaszakasz/);
  await page.locator('[data-warehouse-view=list]').click();assert.equal(await page.locator('#attendance-list-view').isVisible(),true);await page.evaluate(()=>closeAttendance());
 }finally{await browser.close()}
});
