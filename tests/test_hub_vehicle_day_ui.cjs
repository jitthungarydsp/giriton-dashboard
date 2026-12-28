const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');const {chromium}=require('playwright');
test('select a Hub shift and save its vehicle',async()=>{const browser=await chromium.launch({channel:'chrome',headless:true});try{
 const page=await browser.newPage();const html=fs.readFileSync('jitt_hub/index.html','utf8');const section=html.slice(html.indexOf('<section class="board" id="car360-board"'),html.indexOf('<section class="board" data-view="invoice-templates"'));
 await page.setContent(section.replace('data-view="car360" hidden','data-view="car360"'));
 await page.evaluate(()=>{window.$=s=>document.querySelector(s);window.esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));window.c360Today=()=> '2026-12-21';window.saved=null;window.api=async(path,opt)=>{if(opt?.method==='POST'){window.saved=JSON.parse(opt.body);return {}}return {rows:[{id:'00000000-0000-0000-0000-000000000001',courierId:'7725',name:'Nagy István',warehouse:'BUD1',from:'08:00',to:'16:00',plate:window.saved?.plate||'',actual:[]}],fleet:[{plate:'ABC123',label:'ABC-123',warehouse:'BUD1'}]}}});
 await page.addScriptTag({content:fs.readFileSync('jitt_hub/vehicle-calendar.js','utf8')});await page.evaluate(()=>document.dispatchEvent(new Event('DOMContentLoaded')));await page.evaluate(()=>window.openCar360());await page.locator('[data-car360-id]').click();await page.selectOption('#car360-hub-plate','ABC123');await page.locator('#car360-hub-assign button').click();await page.getByText('Az autót hozzárendeltük a műszakhoz.').waitFor();assert.equal((await page.evaluate(()=>window.saved)).plate,'ABC123');assert.match(await page.locator('#car360-hub-rows').innerText(),/ABC123/);
 }finally{await browser.close()}});

test('sort, search and pagination keep all Hub shifts accessible',async()=>{const browser=await chromium.launch({channel:'chrome',headless:true});try{
 const page=await browser.newPage();const html=fs.readFileSync('jitt_hub/index.html','utf8');const section=html.slice(html.indexOf('<section class="board" id="car360-board"'),html.indexOf('<section class="board" data-view="invoice-templates"'));
 await page.setContent(section.replace('data-view="car360" hidden','data-view="car360"'));
 await page.evaluate(()=>{window.$=s=>document.querySelector(s);window.esc=v=>String(v??'');window.c360Today=()=> '2026-12-21';window.api=async()=>({rows:Array.from({length:10},(_,i)=>({id:String(i),courierId:String(i),name:'Futár '+String(i).padStart(2,'0'),warehouse:'BUD1',from:'08:00',to:'16:00',plate:'',actual:[]})),fleet:[]})});
 await page.addScriptTag({content:fs.readFileSync('jitt_hub/vehicle-calendar.js','utf8')});await page.evaluate(()=>document.dispatchEvent(new Event('DOMContentLoaded')));await page.evaluate(()=>window.openCar360());await page.getByText('1–8 / 10').waitFor();await page.locator('#car360-next').click();assert.match(await page.locator('#car360-hub-rows').innerText(),/Futár 09/);await page.locator('#car360-hub-search').fill('Futár 09');assert.match(await page.locator('#car360-page-info').innerText(),/1–1 \/ 1/);assert.match(await page.locator('#car360-hub-rows').innerText(),/Futár 09/);
 }finally{await browser.close()}});

test('live refresh shows its source and does not overwrite an unfinished vehicle choice',async()=>{const browser=await chromium.launch({channel:'chrome',headless:true});try{
 const page=await browser.newPage();const html=fs.readFileSync('jitt_hub/index.html','utf8');const section=html.slice(html.indexOf('<section class="board" id="car360-board"'),html.indexOf('<section class="board" data-view="invoice-templates"'));
 await page.setContent(section.replace('data-view="car360" hidden','data-view="car360"'));
 await page.evaluate(()=>{window.$=s=>document.querySelector(s);window.esc=v=>String(v??'');window.c360Today=()=> '2026-12-28';window.calls=0;window.setInterval=fn=>{window.refreshTick=fn;return 1};
  window.api=async()=>{window.calls++;return {boxSource:'muszakpro',liveAvailable:true,rows:[{id:'one',courierId:'9862',name:'Futár',warehouse:'BUD1',from:'08:45',to:'09:00',plate:'',actual:window.calls>1?['ABC123']:[],actualSource:window.calls>1?'live':'',actualObservedAt:'2026-12-28T07:05:22Z'}],fleet:[{plate:'ABC123',label:'ABC-123',warehouse:'BUD1'}]}}});
 await page.addScriptTag({content:fs.readFileSync('jitt_hub/vehicle-calendar.js','utf8')});await page.evaluate(()=>document.dispatchEvent(new Event('DOMContentLoaded')));await page.evaluate(()=>window.openCar360());await page.locator('[data-car360-id]').click();await page.selectOption('#car360-hub-plate','ABC123');await page.locator('#car360-hub-plate').evaluate(el=>el.blur());
 await page.evaluate(()=>window.refreshTick());assert.equal(await page.evaluate(()=>window.calls),1);assert.equal(await page.locator('#car360-hub-plate').inputValue(),'ABC123');
 await page.selectOption('#car360-hub-plate','');await page.locator('#car360-hub-plate').evaluate(el=>el.blur());await page.evaluate(()=>window.refreshTick());
 await page.getByText('Élő Hub · 08:05').first().waitFor();assert.match(await page.locator('#car360-hub-rows').innerText(),/ABC123/);
  await page.evaluate(()=>{document.querySelector('#car360-board').hidden=true;window.refreshTick()});assert.equal(await page.evaluate(()=>window.calls),2);
  await page.evaluate(()=>{document.querySelector('#car360-board').hidden=false;document.querySelector('#car360-hub-date').value='2026-12-27';window.refreshTick()});assert.equal(await page.evaluate(()=>window.calls),2);
 }finally{await browser.close()}});

test('planner stages one car for every daily shift, supports undo and saves explicitly',async()=>{const browser=await chromium.launch({channel:'chrome',headless:true});try{
 const page=await browser.newPage();const html=fs.readFileSync('jitt_hub/index.html','utf8');const section=html.slice(html.indexOf('<section class="board" id="car360-board"'),html.indexOf('<section class="board" data-view="invoice-templates"'));
 await page.setContent(section.replace('data-view="car360" hidden','data-view="car360"'));
 await page.evaluate(()=>{window.$=s=>document.querySelector(s);window.esc=v=>String(v??'');window.c360Today=()=> '2026-12-29';window.confirm=()=>true;window.saved=[];
  window.payload={sheetAvailable:true,boxSource:'muszakpro',occupiedPlates:['BUSY123'],rows:[{id:'one',courierId:'1',name:'Első futár',warehouse:'BUD1',from:'08:00',to:'08:15',plate:'',actual:[]},{id:'two',courierId:'1',name:'Első futár',warehouse:'BUD1',from:'14:00',to:'14:15',plate:'',actual:[]},{id:'three',courierId:'2',name:'Második futár',warehouse:'BUD2',from:'08:00',to:'08:15',plate:'',actual:[]}],fleet:[{plate:'ABC123',label:'ABC-123',warehouse:'BUD1'},{plate:'BUSY123',label:'BUSY-123',warehouse:'BUD1'}]};
  window.api=async(_path,opt)=>{if(opt?.method==='POST'){const body=JSON.parse(opt.body);window.saved.push(body);return {}}return structuredClone(window.payload)};});
 await page.addScriptTag({content:fs.readFileSync('jitt_hub/vehicle-calendar.js','utf8')});await page.evaluate(()=>document.dispatchEvent(new Event('DOMContentLoaded')));await page.evaluate(()=>window.openCar360());await page.locator('[data-car-view="planner"]').click();
 assert.equal(await page.locator('[data-plan-car="ABC123"]').count(),1);assert.equal(await page.locator('[data-plan-car="BUSY123"]').count(),0);
 await page.locator('[data-plan-car="ABC123"]').dragTo(page.locator('[data-plan-drop="one"]'));assert.equal(await page.locator('[data-plan-remove]').count(),2);assert.equal(await page.evaluate(()=>window.saved.length),0);
 await page.locator('[data-plan-remove="one"]').click();assert.equal(await page.locator('[data-plan-remove]').count(),0);
 await page.locator('[data-plan-car="ABC123"]').click();await page.locator('[data-plan-drop="two"]').click();await page.evaluate(()=>window.payload.occupiedPlates=['ABC123']);await page.locator('[data-plan-save]').click();await page.getByText('0 mentve. Sikertelen:',{exact:false}).waitFor();assert.equal(await page.evaluate(()=>window.saved.length),0);assert.equal(await page.locator('[data-plan-remove]').count(),2);
 await page.evaluate(()=>window.payload.occupiedPlates=[]);await page.locator('[data-plan-save]').click();await page.getByText('2 mentve.',{exact:false}).waitFor();
 assert.deepEqual((await page.evaluate(()=>window.saved)).map(item=>item.bookingId),['one','two']);
 }finally{await browser.close()}});

test('planner reports partial save and retries remaining shift after a server rejection',async()=>{const browser=await chromium.launch({channel:'chrome',headless:true});try{
 const page=await browser.newPage();const html=fs.readFileSync('jitt_hub/index.html','utf8');const section=html.slice(html.indexOf('<section class="board" id="car360-board"'),html.indexOf('<section class="board" data-view="invoice-templates"'));
 await page.setContent(section.replace('data-view="car360" hidden','data-view="car360"'));
 await page.evaluate(()=>{window.$=s=>document.querySelector(s);window.esc=v=>String(v??'');window.c360Today=()=> '2026-12-29';window.confirm=()=>true;window.failed=false;
  window.payload={sheetAvailable:true,boxSource:'muszakpro',occupiedPlates:[],rows:[{id:'one',courierId:'1',name:'Futár',warehouse:'BUD1',from:'08:00',to:'08:15',plate:'',actual:[]},{id:'two',courierId:'1',name:'Futár',warehouse:'BUD1',from:'14:00',to:'14:15',plate:'',actual:[]}],fleet:[{plate:'ABC123',label:'ABC-123',warehouse:'BUD1'}]};
  window.api=async(_path,opt)=>{if(opt?.method==='POST'){const body=JSON.parse(opt.body);if(body.bookingId==='two'&&!window.failed){window.failed=true;throw Error('Átmeneti hiba')}window.payload.rows.find(r=>r.id===body.bookingId).plate=body.plate;return {}}return structuredClone(window.payload)};});
 await page.addScriptTag({content:fs.readFileSync('jitt_hub/vehicle-calendar.js','utf8')});await page.evaluate(()=>document.dispatchEvent(new Event('DOMContentLoaded')));await page.evaluate(()=>window.openCar360());await page.locator('[data-car-view="planner"]').click();
 await page.locator('[data-plan-car="ABC123"]').click();await page.locator('[data-plan-drop="one"]').click();await page.locator('[data-plan-save]').click();await page.getByText('1 mentve. Sikertelen:',{exact:false}).waitFor();assert.equal(await page.locator('[data-plan-remove]').count(),1);
 await page.locator('[data-plan-save]').click();await page.getByText('1 mentve.',{exact:true}).waitFor();assert.equal(await page.locator('[data-plan-remove]').count(),0);
 }finally{await browser.close()}});

test('planner does not silently assign only part of a cross-warehouse day',async()=>{const browser=await chromium.launch({channel:'chrome',headless:true});try{
 const page=await browser.newPage();const html=fs.readFileSync('jitt_hub/index.html','utf8');const section=html.slice(html.indexOf('<section class="board" id="car360-board"'),html.indexOf('<section class="board" data-view="invoice-templates"'));
 await page.setContent(section.replace('data-view="car360" hidden','data-view="car360"'));
 await page.evaluate(()=>{window.$=s=>document.querySelector(s);window.esc=v=>String(v??'');window.c360Today=()=> '2026-12-29';window.api=async()=>({sheetAvailable:true,boxSource:'muszakpro',occupiedPlates:[],rows:[{id:'one',courierId:'1',name:'Futár',warehouse:'BUD1',from:'08:00',to:'08:15',plate:'',actual:[]},{id:'two',courierId:'1',name:'Futár',warehouse:'BUD2',from:'14:00',to:'14:15',plate:'',actual:[]}],fleet:[{plate:'ABC123',label:'ABC-123',warehouse:'BUD1'}]})});
 await page.addScriptTag({content:fs.readFileSync('jitt_hub/vehicle-calendar.js','utf8')});await page.evaluate(()=>document.dispatchEvent(new Event('DOMContentLoaded')));await page.evaluate(()=>window.openCar360());await page.locator('[data-car-view="planner"]').click();await page.locator('[data-plan-car="ABC123"]').click();await page.locator('[data-plan-drop="one"]').click();
 await page.getByText('A futárnak másik raktárban is van műszakja; egy autó nem rendelhető biztonságosan mindegyikhez.').waitFor();assert.equal(await page.locator('[data-plan-remove]').count(),0);
 }finally{await browser.close()}});
