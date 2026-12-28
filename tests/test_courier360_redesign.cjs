const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('playwright');
test('redesigned complaint list filters and keeps the existing handling action',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});try{
  const page=await browser.newPage();await page.setContent('<main id="courier360-page"><div id="content"></div></main>');
  await page.evaluate(()=>{window.esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));window.c360Date=v=>v||'—';window.hours=v=>`${v} óra`;window.c360Missing=v=>v;});
  const source=fs.readFileSync('jitt_hub/courier360.js','utf8');await page.addScriptTag({content:source.slice(source.indexOf('function c360ComplaintAnswered('),source.indexOf('function c360Logs('))});
  await page.evaluate(()=>document.querySelector('#content').innerHTML=c360Complaints({courier:{id:'7725'},complaints:[{id:'one',document_type:'Túrakésés',status:'open',message:'Első',created_at:'2026-12-01'},{id:'two',document_type:'Számla',status:'closed',message:'Második',created_at:'2026-12-02',admin_response:'Megoldva'}]}));
  assert.equal(await page.locator('[data-c360-complaint]:visible').count(),2);
  await page.getByRole('button',{name:'Nyitott',exact:true}).click();assert.equal(await page.locator('[data-c360-complaint]:visible').count(),1);
  await page.locator('[data-c360-complaint-search]').fill('nem található');assert.equal(await page.locator('[data-c360-complaint]:visible').count(),0);assert.equal(await page.locator('[data-c360-complaint-empty]').isVisible(),true);
  await page.locator('[data-c360-complaint-search]').fill('');await page.getByRole('button',{name:'Összes',exact:true}).click();
  await page.locator('[data-c360-complaint]').first().locator('summary').click();assert.equal(await page.locator('[data-status-complaint="one"]').isVisible(),true);
 }finally{await browser.close()}
});
test('vehicle cards distinguish assigned Hub vehicle, actual tour vehicle and uncertain source',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});try{
  const page=await browser.newPage();await page.setContent('<div id="result"></div>');await page.evaluate(()=>{window.esc=v=>String(v??'');window.c360Missing=v=>v});
  const source=fs.readFileSync('jitt_hub/courier360.js','utf8');await page.addScriptTag({content:source.slice(source.indexOf('function c360CarDay('),source.indexOf('function c360CarsTable('))});
  await page.evaluate(()=>document.querySelector('#result').innerHTML=c360CarDay({boxSource:'muszakpro',rows:[{courierId:'7725',warehouse:'BUD1',from:'08:00',plate:'ABC123',plateSource:'sheet',actual:['DEF456'],sheetConflict:true},{courierId:'2',plate:'OTHER'}]},'7725'));
  const text=await page.locator('#result').innerText();assert.match(text,/ABC123/);assert.match(text,/MűszakPro/);assert.match(text,/DEF456/);assert.match(text,/eltér/);assert.doesNotMatch(text,/OTHER/);
 }finally{await browser.close()}
});
test('redesigned routes and navigation remain usable on narrow screens',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  await page.setContent('<main id="courier360-page" data-c360-view="routes"><nav class="c360-tabs"><button class="c360-tab active">Túrák és címek</button><button class="c360-tab">Statisztika</button><button class="c360-tab">Pénzügy</button><button class="c360-tab">Dokumentumok és napló</button></nav><div class="c360-routes-layout"><article class="panel">Túrák</article><section class="c360-routes-current">Címek</section></div></main>');
  await page.addStyleTag({content:fs.readFileSync('jitt_hub/courier360-redesign.css','utf8')});
  const layout=await page.locator('.c360-routes-layout').evaluate(el=>({columns:getComputedStyle(el).gridTemplateColumns,box:el.getBoundingClientRect().width,viewport:innerWidth}));
  assert.equal(layout.columns.split(' ').length,1);assert(layout.box<=layout.viewport);
  const tabs=await page.locator('.c360-tabs').evaluate(el=>({scroll:el.scrollWidth,client:el.clientWidth,overflow:getComputedStyle(el).overflowX}));
  assert.equal(tabs.overflow,'auto');assert(tabs.scroll>=tabs.client);
 }finally{await browser.close()}
});
test('live view uses separate real-data cards without inventing shift duration',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});try{
  const page=await browser.newPage();await page.setContent('<main id="courier360-page" data-c360-view="live"><div id="content"></div></main>');
  await page.evaluate(()=>{window.esc=v=>String(v??'');window.nf={format:String};window.c360Date=v=>v||'—';window.c360Time=v=>String(v||'—').slice(0,5);window.c360Missing=v=>v;window.c360DailyRoutes=()=>'<button data-c360-monthly-route="10">Rögzített túrák</button>';window.c360Calendar=()=>'<button data-c360-day="2026-12-29">29</button>';window.c360Pair=(a,b)=>'<div>'+a+': '+b+'</div>';window.c360Source=()=>'';});
  const src=fs.readFileSync('jitt_hub/courier360.js','utf8');await page.addScriptTag({content:src.slice(src.indexOf('function c360Live('),src.indexOf('const c360PerformanceTitles='))});
  await page.evaluate(()=>document.querySelector('#content').innerHTML=c360Live({date:'2026-12-29',periodStart:'2026-12-01',complaints:[],operational:{shifts:[{date:'2026-12-29',start:'08:45',end:'09:00',warehouse:'BUD1',source:'Hub'}],nextShift:null,route:{id:'10',warehouse:'BUD1',active:true,completedStops:2,totalStops:5}}}));
  assert.equal(await page.locator('.c360-live-shifts,.c360-live-route-card,.c360-live-calendar,.c360-live-day-summary').count(),4);
  assert.match(await page.locator('.c360-live-shifts').innerText(),/08:45–09:00/);assert.match(await page.locator('.c360-live-shifts').innerText(),/indulási idősávok/);
  assert.equal(await page.locator('[data-c360-day]').count(),1);assert.equal(await page.locator('[data-c360-monthly-route="10"]').count(),1);
 }finally{await browser.close()}
});
test('all courier sections stay stacked and finance content survives navigation',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});try{
  const page=await browser.newPage();await page.setContent('<main id="courier360-page"></main>');
  await page.evaluate(()=>{window.$=s=>document.querySelector(s);window.$$=s=>[...document.querySelectorAll(s)];window.esc=v=>String(v??'');window.hubSuperCoordinator=false;window.c360Today=()=> '2026-12-29';window.c360OperationalMonth=()=> '2026-12';window.c360PinnedCouriers=new Map();window.c360DayOpener=null;
   window.courier360State={tab:'live',date:'2026-12-29',month:'2026-12',payload:{courier:{id:'1',name:'Futár'},periodStart:'2026-12-01',date:'2026-12-29',sources:[],operational:{fresh:true},legacyAliases:[],payment:{}}};
   window.c360Tabs=[['live','Élő helyzet'],['cars','Autók'],['routes','Túrák'],['statistics','Statisztika'],['finance','Pénzügy'],['complaints','Reklamáció'],['logs','Napló']];
   for(const name of ['c360Live','c360Cars','c360Routes','c360Statistics','c360Finance','c360Complaints','c360Logs','c360Profile','c360Header','c360TabHeading'])window[name]=()=>'<p>'+name+'</p>';
   window.c360Performance=()=>'';window.c360PerformancePayload=p=>p;window.c360PerformanceMessage=()=>'';window.c360LoadMonthlyTab=(_p,tab)=>{(window.loaded||=[]).push(tab)};window.c360LoadCalendar=()=>{};window.c360LoadFinanceDetails=()=>{};window.c360LoadHubExcelFinance=()=>{};window.c360LoadFinanceWorkflow=()=>{};window.c360ObserveFinanceSticky=()=>{};window.c360LoadPortrait=()=>{};window.c360RefreshLive=()=>{};
   window.IntersectionObserver=class{observe(){} unobserve(){} disconnect(){}};Element.prototype.scrollIntoView=function(){window.lastScroll=this.id};});
  const src=fs.readFileSync('jitt_hub/courier360.js','utf8');await page.addScriptTag({content:src.slice(src.indexOf('function c360CanSeeTab('),src.indexOf('let c360PerformanceRefreshPending='))});
  await page.evaluate(()=>renderCourier360());
  assert.deepEqual(await page.locator('[data-c360-section]').evaluateAll(nodes=>nodes.map(node=>node.dataset.c360Section)),['live','cars','routes','statistics','finance','complaints','logs']);
  assert.equal(await page.locator('.c360-section-nav').count(),7);assert.equal(await page.locator('#c360-section-cars .c360-section-link[aria-current=location]').innerText(),'▱ Autók');
  await page.evaluate(()=>{document.querySelector('#c360-section-finance .c360-content').textContent='Megőrzött tervezet';c360SelectTab('cars');});
  assert.equal(await page.locator('#c360-section-finance .c360-content').innerText(),'Megőrzött tervezet');assert.equal(await page.evaluate(()=>window.lastScroll),'c360-section-cars');
  await page.evaluate(()=>{c360EnsureSection('statistics');c360EnsureSection('statistics')});assert.equal((await page.evaluate(()=>window.loaded)).filter(x=>x==='statistics').length,1);
  await page.evaluate(()=>{window.hubSuperCoordinator=true;renderCourier360()});assert.equal(await page.locator('#c360-section-finance').count(),0);
 }finally{await browser.close()}
});
test('route selection updates the inline panel and ignores an older response',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});try{
  const page=await browser.newPage();await page.setContent('<button data-c360-inline-route="1" data-route-date="2026-12-29"></button><button data-c360-inline-route="2" data-route-date="2026-12-29"></button><div id="c360-inline-route"></div>');
  await page.evaluate(()=>{window.$=s=>document.querySelector(s);window.esc=v=>String(v??'');window.courier360State={sequence:3,payload:{courier:{id:'10'},operational:{}}};window.pending={};window.api=url=>new Promise(resolve=>{window.pending[new URL(url,'https://example.test').searchParams.get('route')]=resolve});window.c360CurrentRoute=p=>'<p>Túra '+p.operational.route.id+'</p>';});
  const src=fs.readFileSync('jitt_hub/courier360.js','utf8');await page.addScriptTag({content:src.slice(src.indexOf('let c360InlineRouteRequest='),src.indexOf('const c360FinanceCards='))});
  await page.evaluate(()=>{const buttons=document.querySelectorAll('[data-c360-inline-route]');c360ShowInlineRoute(buttons[0]);c360ShowInlineRoute(buttons[1]);window.pending['2']({courierId:'10',date:'2026-12-29',route:{id:'2'}})});
  await page.getByText('Túra 2',{exact:true}).waitFor();await page.evaluate(()=>window.pending['1']({courierId:'10',date:'2026-12-29',route:{id:'1'}}));
  assert.equal(await page.locator('#c360-inline-route').innerText(),'Túra 2');assert.equal(await page.locator('[data-c360-inline-route="2"]').getAttribute('aria-pressed'),'true');
 }finally{await browser.close()}
});

test('approved layout keeps five compact live cards and three car columns without a scrolling profile rail',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});try{
  const page=await browser.newPage({viewport:{width:1900,height:1000}});
  await page.setContent('<main id="courier360-page" data-c360-view="live"><section id="c360-section-live"><div class="c360-dashboard"><div id="c360-live-content"><div class="c360-live-layout"><section class="panel c360-live-shifts">Műszak</section><section class="panel c360-live-route-card">Túrák</section><section class="panel c360-live-calendar">Naptár</section><section class="panel c360-live-day-summary">Összesítő</section></div></div><aside class="c360-profile" id="c360-profile-rail">Futár</aside></div></section><div class="c360-cars-layout"><article class="panel">Autó</article><article class="panel">Műszak</article><article class="panel">Előzmények</article></div></main>');
  for(const name of ['courier360.css','courier360-dashboard.css','courier360-redesign.css'])await page.addStyleTag({content:fs.readFileSync('jitt_hub/'+name,'utf8')});
  const rects=await page.locator('#c360-profile-rail,.c360-live-layout>.panel').evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return {x:r.x,y:r.y,height:r.height,overflow:getComputedStyle(node).overflowY}}));
  assert.equal(rects.length,5);assert.ok(rects.every(r=>Math.abs(r.y-rects[0].y)<2));assert.notEqual(rects[0].overflow,'auto');
  const cars=await page.locator('.c360-cars-layout>.panel').evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().x));assert.ok(cars[0]<cars[1]&&cars[1]<cars[2]);
 }finally{await browser.close()}
});
