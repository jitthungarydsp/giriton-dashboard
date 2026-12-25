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
