const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const runtime=process.env.HUB_PLAYWRIGHT_RUNTIME||path.join(require('node:os').homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
test('Inline courier cards, modal breakdown and individual publication dialog',async()=>{
 const {chromium}=require(runtime),browser=await chromium.launch({channel:'chrome',headless:true});
 try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.setContent('<style>body{margin:24px;background:#0c0d18;color:#f1f1fa;font:15px system-ui;--bg:#0c0d18;--card:#131520;--ink:#f1f1fa;--muted:#a2a5bd;--line:#2b2d43;--blue:#b4a7ff;--blue-soft:#242044}table{width:100%}.c360-button{padding:10px;border:1px solid var(--line);border-radius:8px;color:inherit;background:var(--card)}dialog{background:var(--card);color:inherit;border:1px solid var(--line);border-radius:16px;padding:24px}dialog header{display:flex;justify-content:space-between}</style><select id="daily-status-select"></select><div id="daily-status-counts"></div><div id="roster"></div>');
 await page.addStyleTag({content:fs.readFileSync('jitt_hub/courier360-dashboard.css','utf8')});
 await page.addScriptTag({content:`var dailyStatusFilter='',dailyPreparedOnly=false;var dailyTasksPayload={settlementMonth:'2026-11',statuses:{rows:[{courier_id:6909,courier_name:'Bajorhegyi Ádám',dashboard_status_label:'Elszámolás elfogadására vár'}]},roster:{rows:[{courier_id:6909,courier_name:'Bajorhegyi Ádám'}]}};
 window.saved=[];function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}function huf(v){return Number(v).toLocaleString('hu-HU')+' Ft';}function rekiText(v){return String(v).toLowerCase();}function c360Date(v){return v;}function loadDailyTasks(){}
 var workbench={month:'2026-11',courier:'6909',defaultMonth:'2026-11',installmentsAvailable:true,state:'snapshot',hasChanges:false,revision:null,source:'excel',row:{source:'Excel',courierId:6909,courierName:'Bajorhegyi Ádám',baseFeeHuf:20000,vehicleUsageFeeHuf:10000,finalAmountHuf:9000,atmEffectHuf:-1000,tipHuf:0,bonus:0,malus:0,usageDetails:{counts:{routes:2},vehicle:[{label:'ABC123',quantity:2,unit:'túra',amount:-10000}],breakdowns:{base:[{label:'ABC123 · City',quantity:2,unit:'túra',amount:20000,note:'10 000 Ft / túra'}]}}}};
 const original=JSON.stringify(workbench);
 async function api(url,options){
   if(options?.method==='POST'){
     const body=JSON.parse(options.body);saved.push(body);
     if(body.action==='discard'){workbench=JSON.parse(original);return structuredClone(workbench);}
     if(body.action==='add'){workbench.hasChanges=true;workbench.state='draft';workbench.revision=(workbench.revision||0)+1;workbench.row.finalAmountHuf+=body.item.amount;if(body.item.key==='tip')workbench.row.tipHuf+=body.item.amount;workbench.row.manualCardItems=[{id:'00000000-0000-0000-0000-000000000001',key:body.item.key,label:body.item.note,amount:body.item.amount}];return structuredClone(workbench);}
     if(body.action==='split_existing'){workbench.revision++;return structuredClone(workbench);}
     if(body.action==='remove_existing'){workbench.revision++;workbench.row.finalAmountHuf-=500;workbench.row.tipHuf-=500;workbench.row.manualCardItems=[];return structuredClone(workbench);}
     if(body.action==='recalculate'){workbench.hasChanges=true;workbench.revision=(workbench.revision||0)+1;return structuredClone(workbench);}
     if(body.action==='publish'){workbench.hasChanges=false;workbench.state='snapshot';workbench.revision=null;return structuredClone(workbench);}
     return {ok:true};
   }
   if(url.startsWith('/api/pwa-finance-source'))return {source:'excel',phase:'hidden'};
   return structuredClone(workbench);
 }`});
 const daily=fs.readFileSync('jitt_hub/daily-tasks.js','utf8');await page.addScriptTag({content:daily.slice(daily.indexOf('const dailyWorkflowGateLabels'),daily.indexOf("document.addEventListener('click'",daily.indexOf('function renderDailyCourierStatuses')))});
 await page.addScriptTag({content:fs.readFileSync('jitt_hub/excel-finance-cards.js','utf8')});
 await page.addScriptTag({content:fs.readFileSync('jitt_hub/daily-finance-preview.js','utf8')});
 await page.evaluate(()=>{dailyTasksPayload.companyInvoices={rows:[{courier_id:'6909'}]};dailyTasksPayload.statuses.rows[0].dashboard_status_label='Kifizetésre vár';renderDailyCourierStatuses(document.querySelector('#roster'),'',null);});
 assert.equal(await page.locator('tr.daily-company-invoice-uploaded').count(),1);
 assert.match(await page.locator('tr.daily-company-invoice-uploaded').innerText(),/Céges számla feltöltve/);
 await page.evaluate(()=>{dailyTasksPayload.companyInvoices={rows:[]};renderDailyCourierStatuses(document.querySelector('#roster'),'',null);});
 assert.equal(await page.locator('tr.daily-company-invoice-uploaded').count(),0);
 const paymentStatus=page.locator('[data-status-courier="6909"][data-status-label="Kifizetésre vár"]');
 assert.equal(await paymentStatus.count(),1);
 assert.equal(await paymentStatus.getAttribute('data-status-month'),'2026-11');
 await page.locator('[data-daily-finance-toggle]').click();await page.locator('[data-daily-finance-card="base"]').waitFor();
 const cards=page.locator('.daily-finance-card');assert(await cards.count()>10);
 const income=page.locator('[data-finance-group="income"]'),expense=page.locator('[data-finance-group="expense"]');
 assert.equal(await income.count(),1);assert.equal(await expense.count(),1);
 assert.match(await expense.locator('[data-daily-finance-card="atm_effect"]').innerText(),/ATM hatás/);
 assert.match(await page.locator('[data-finance-subtotal="expense"]').innerText(),/11\s*000/);
 const first=await income.boundingBox(),second=await expense.boundingBox();assert.equal(Math.round(first.y),Math.round(second.y));
 assert.equal(await page.locator('.hub-excel-finance-total').count(),0);
 assert.equal(await page.locator('.hub-finance-totals [data-finance-subtotal]').count(),2);
 await page.locator('[data-daily-finance-card="base"]').click();
 const detail=page.locator('#daily-finance-detail-dialog [data-daily-finance-modal-body]');
 assert.equal(await page.locator('#daily-finance-detail-dialog').evaluate(el=>el.open),true);assert.match(await detail.textContent(),/ABC123 · City/);assert.match(await detail.textContent(),/10 000 Ft/);
 await page.locator('#daily-finance-detail-dialog').getByRole('button',{name:'Bezárás'}).click();
 await page.locator('[data-daily-finance-card="vehicle_fee"]').click();assert.match(await detail.textContent(),/2 túra/);
 await page.keyboard.press('Escape');assert.equal(await page.locator('#daily-finance-detail-dialog').evaluate(el=>el.open),false);
 assert.equal(await page.locator('[data-daily-finance-card="vehicle_fee"]').evaluate(el=>el===document.activeElement),true);
 await page.screenshot({path:path.join(require('node:os').tmpdir(),'hub-inline-finance-preview.png'),fullPage:true});
 await page.locator('[data-daily-publish]').first().click();const dialog=page.locator('.daily-publication-dialog');await dialog.locator('[type="submit"]').waitFor();
 await dialog.locator('[name="phase"]').selectOption('original');await dialog.locator('[type="submit"]').click();
 await page.waitForFunction(()=>window.saved.length===1);const saved=await page.evaluate(()=>window.saved[0]);assert.equal(saved.courier,'6909');assert.equal(saved.month,'2026-11');assert.equal(saved.phase,'original');
 await dialog.getByRole('button',{name:'Bezárás'}).click();
 await page.locator('[data-daily-finance-card="tip"]').click();
 const form=page.locator('.daily-card-item-form');
 assert.equal(await form.locator('[name="validFrom"]').inputValue(),'2026-11-01');assert.equal(await form.locator('[name="validTo"]').inputValue(),'2026-11-30');
 await page.screenshot({path:path.join(require('node:os').tmpdir(),'hub-finance-item-form.png'),fullPage:true});
 await form.locator('[name="amount"]').fill('500');await form.locator('[name="note"]').fill('Kézi bónusz');
 await form.locator('[name="split"]').check();await form.locator('[name="installments"]').fill('3');
 assert(await form.locator('[name="validTo"]').isDisabled());
 await form.getByRole('button',{name:'Mentés',exact:true}).click();
 assert.equal((await page.evaluate(()=>window.saved.at(-1))).item.installments,3);
 await page.locator('[data-workbench-action="discard"]').waitFor();
 assert.match(await page.locator('[data-finance-subtotal="income"]').textContent(),/20.*500/);
 await page.locator('[data-daily-finance-card="tip"]').click();
 const splitForm=page.locator('.daily-card-item-form').filter({hasText:'Meglévő kézi tétel bontása'});
 await splitForm.locator('[name="installments"]').fill('3');await splitForm.getByRole('button',{name:'Tétel bontása'}).click();
 await page.waitForFunction(()=>window.saved.some(x=>x.action==='split_existing'));
 const split=await page.evaluate(()=>window.saved.find(x=>x.action==='split_existing'));
 assert.equal(split.item.id,'00000000-0000-0000-0000-000000000001');assert.equal(split.item.installments,3);
 await page.locator('[data-daily-finance-card="tip"]').click();
 const deleteForm=page.locator('.daily-card-item-form').filter({hasText:'Kézi tétel törlése'});
 await deleteForm.getByRole('button',{name:'Tétel törlése'}).click();
 await page.waitForFunction(()=>window.saved.some(x=>x.action==='remove_existing'));
 const removed=await page.evaluate(()=>window.saved.find(x=>x.action==='remove_existing'));
 assert.equal(removed.item.id,'00000000-0000-0000-0000-000000000001');assert.equal(removed.item.key,'tip');
 await page.locator('[data-workbench-action="discard"]').click();await page.waitForFunction(()=>!document.querySelector('[data-workbench-action="discard"]'));
 assert.match(await page.locator('[data-finance-subtotal="income"]').textContent(),/20.*000/);
 await page.locator('[data-workbench-action="recalculate"]').click();await page.locator('[data-workbench-action="discard"]').waitFor();
 await page.locator('[data-daily-publish]').first().click();await dialog.locator('[name="phase"]').selectOption('original');await dialog.locator('[type="submit"]').click();
 await page.waitForFunction(()=>window.saved.some(x=>x.action==='publish'));assert.equal((await page.evaluate(()=>window.saved.find(x=>x.action==='publish'))).revision,1);
 assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
