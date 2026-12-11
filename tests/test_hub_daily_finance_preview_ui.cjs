const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const runtime=path.join(require('node:os').homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
test('Inline courier cards, modal breakdown and individual publication dialog',async()=>{
 const {chromium}=require(runtime),browser=await chromium.launch({channel:'chrome',headless:true});
 try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.setContent('<style>body{margin:24px;background:#0c0d18;color:#f1f1fa;font:15px system-ui;--bg:#0c0d18;--card:#131520;--ink:#f1f1fa;--muted:#a2a5bd;--line:#2b2d43;--blue:#b4a7ff;--blue-soft:#242044}table{width:100%}.c360-button{padding:10px;border:1px solid var(--line);border-radius:8px;color:inherit;background:var(--card)}dialog{background:var(--card);color:inherit;border:1px solid var(--line);border-radius:16px;padding:24px}dialog header{display:flex;justify-content:space-between}</style><select id="daily-status-select"></select><div id="daily-status-counts"></div><div id="roster"></div>');
 await page.addStyleTag({content:fs.readFileSync('jitt_hub/courier360-dashboard.css','utf8')});
 await page.addScriptTag({content:`var dailyStatusFilter='';var dailyTasksPayload={settlementMonth:'2026-11',statuses:{rows:[{courier_id:6909,courier_name:'Bajorhegyi Ádám',dashboard_status_label:'Elszámolás elfogadására vár'}]},roster:{rows:[{courier_id:6909,courier_name:'Bajorhegyi Ádám'}]}};
 window.saved=[];function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}function huf(v){return Number(v).toLocaleString('hu-HU')+' Ft';}function rekiText(v){return String(v).toLowerCase();}function c360Date(v){return v;}function loadDailyTasks(){}
 async function api(url,options){if(options?.method==='POST'){saved.push(JSON.parse(options.body));return {ok:true};}if(url.startsWith('/api/pwa-finance-source'))return {source:'excel',phase:'hidden'};
 return {source:'excel',phase:'hidden',row:{source:'Excel',courierId:6909,courierName:'Bajorhegyi Ádám',baseFeeHuf:20000,vehicleUsageFeeHuf:10000,finalAmountHuf:10000,tipHuf:0,bonus:0,malus:0,usageDetails:{counts:{routes:2},vehicle:[{label:'ABC123',quantity:2,unit:'túra',amount:-10000}],breakdowns:{base:[{label:'ABC123 · City',quantity:2,unit:'túra',amount:20000,note:'10 000 Ft / túra'}]}}}};}`});
 const daily=fs.readFileSync('jitt_hub/daily-tasks.js','utf8');await page.addScriptTag({content:daily.slice(daily.indexOf('function renderDailyCourierStatuses'),daily.indexOf("document.addEventListener('click'",daily.indexOf('function renderDailyCourierStatuses')))});
 await page.addScriptTag({content:fs.readFileSync('jitt_hub/excel-finance-cards.js','utf8')});
 await page.addScriptTag({content:fs.readFileSync('jitt_hub/daily-finance-preview.js','utf8')});
 await page.evaluate(()=>renderDailyCourierStatuses(document.querySelector('#roster'),'',null));
 await page.locator('[data-daily-finance-toggle]').click();await page.locator('[data-daily-finance-card="base"]').waitFor();
 const cards=page.locator('.daily-finance-card');assert(await cards.count()>10);
 const first=await cards.nth(0).boundingBox(),second=await cards.nth(1).boundingBox();assert.equal(Math.round(first.y),Math.round(second.y));
 await page.locator('[data-daily-finance-card="base"]').click();
 const detail=page.locator('#daily-finance-detail-dialog [data-daily-finance-modal-body]');
 assert.equal(await page.locator('#daily-finance-detail-dialog').evaluate(el=>el.open),true);assert.match(await detail.textContent(),/ABC123 · City/);assert.match(await detail.textContent(),/10 000 Ft/);
 await page.locator('#daily-finance-detail-dialog').getByRole('button',{name:'Bezárás'}).click();
 await page.locator('[data-daily-finance-card="vehicle_fee"]').click();assert.match(await detail.textContent(),/2 túra/);
 await page.keyboard.press('Escape');assert.equal(await page.locator('#daily-finance-detail-dialog').evaluate(el=>el.open),false);
 assert.equal(await page.locator('[data-daily-finance-card="vehicle_fee"]').evaluate(el=>el===document.activeElement),true);
 await page.screenshot({path:path.join(require('node:os').tmpdir(),'hub-inline-finance-preview.png'),fullPage:true});
 await page.locator('[data-daily-publish]').click();const dialog=page.locator('.daily-publication-dialog');await dialog.locator('[type="submit"]').waitFor();
 await dialog.locator('[name="phase"]').selectOption('original');await dialog.locator('[type="submit"]').click();
 await page.waitForFunction(()=>window.saved.length===1);const saved=await page.evaluate(()=>window.saved[0]);assert.equal(saved.courier,'6909');assert.equal(saved.month,'2026-11');assert.equal(saved.phase,'original');
 assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
