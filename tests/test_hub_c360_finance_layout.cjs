const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const runtime=path.join(require('node:os').homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
test('Courier finance pins summary and submenu and shows selected breakdown in right rail',async()=>{
 const {chromium}=require(runtime),browser=await chromium.launch({channel:'chrome',headless:true});
 try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.setContent('<style>body{margin:0;background:#0c0d18;color:#f1f1fa;font:15px system-ui;--bg:#0c0d18;--card:#131520;--ink:#f1f1fa;--muted:#a2a5bd;--line:#2b2d43;--blue:#b4a7ff;--blue-soft:#242044}.c360-two{display:grid;grid-template-columns:1.4fr 1fr;gap:18px}.c360-finance-summary{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}.panel{padding:18px;border:1px solid var(--line);border-radius:12px;background:var(--card)}#courier360-page{margin:20px auto;width:95%}.c360-finance-steps{display:flex;list-style:none;gap:24px}.c360-sticky-heading{height:60px}</style><main id="courier360-page"><div class="c360-sticky-heading">Futár 360 · Pénzügy</div><div class="c360-content"></div></main>');
 await page.addStyleTag({content:fs.readFileSync('jitt_hub/courier360-dashboard.css','utf8')});
 await page.addScriptTag({content:`function esc(v){return String(v??'');}function huf(v){return v+' Ft';}function c360Date(v){return v||'';}function c360Pair(a,b){return '<p>'+a+': '+b+'</p>';}function c360Go(){return '';}function c360Missing(v){return v;}var courier360State={month:'2026-11'};`});
 await page.addScriptTag({content:fs.readFileSync('jitt_hub/excel-finance-cards.js','utf8')});
 const src=fs.readFileSync('jitt_hub/courier360.js','utf8');
 await page.addScriptTag({content:src.slice(src.indexOf('function c360HubExcelFinance'),src.indexOf('async function c360LoadHubExcelFinance'))});
 await page.addScriptTag({content:src.slice(src.indexOf('function c360Finance(p)'),src.indexOf('async function c360LoadFinanceDetails'))});
 await page.addScriptTag({content:src.slice(src.indexOf('let c360FinanceStickyObserver;'))});
 await page.evaluate(()=>{
  const p={courier:{id:'6909'},periodStart:'2026-11-01',workflowStates:{},finance:{status:'Elszámolás elfogadására vár'},hubExcelFinanceLoaded:true,hubExcelFinance:{row:{source:'Excel',courierId:'6909',baseFeeHuf:20000,finalAmountHuf:10000,vehicleUsageFeeHuf:10000,usageDetails:{vehicle:[{label:'ABC123',quantity:2,unit:'túra',amount:-10000}]}}}};
  document.querySelector('.c360-content').innerHTML=c360Finance(p);c360ObserveFinanceSticky();
 });
 await page.locator('[data-daily-finance-card="vehicle_fee"]').click();
 assert.match(await page.locator('[data-c360-finance-selected]').textContent(),/ABC123/);
 assert.equal(await page.locator('dialog[open]').count(),0);
 const left=await page.locator('.c360-hub-excel-finance').boundingBox(),right=await page.locator('.c360-finance-right').boundingBox();assert(right.x>=left.x+left.width);
 await page.evaluate(()=>scrollTo(0,600));await page.waitForTimeout(100);
 const header=await page.locator('.c360-sticky-heading').boundingBox(),summary=await page.locator('.c360-finance-summary').boundingBox(),steps=await page.locator('.c360-finance-steps').boundingBox();
 assert(summary.y>=header.y+header.height-2);assert(steps.y>=summary.y+summary.height-2);assert(summary.y<200);
 assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
