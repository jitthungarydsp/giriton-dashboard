const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const runtime=process.env.HUB_PLAYWRIGHT_RUNTIME||path.join(require('node:os').homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
test('Monthly timeline locks all couriers and saves the Budapest release time',async()=>{
  const {chromium}=require(runtime),browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage();
    await page.setContent('<div id="daily-workflow-timeline"></div><select id="daily-status-select"></select><div id="daily-status-counts"></div><div id="roster"></div>');
    await page.addScriptTag({content:`var dailyStatusFilter='',dailyPreparedOnly=false;var dailyTasksPayload={settlementMonth:'2026-11',statuses:{rows:[]},roster:{rows:[]},workflowHolds:{rows:[]},workflowGates:{rows:[]}};function esc(x){return String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');}function rekiText(x){return String(x).toLowerCase()}function c360Date(x){return x}window.requests=[];async function api(url,options){requests.push({url,body:JSON.parse(options.body)});return {ok:true}}async function loadDailyTasks(){}`});
    const source=fs.readFileSync('jitt_hub/daily-tasks.js','utf8');
    await page.addScriptTag({content:source.slice(source.indexOf('function dailyHoldLoading'),source.indexOf("document.addEventListener('click'",source.indexOf('function renderDailyCourierStatuses')))});
    await page.evaluate(()=>renderDailyWorkflowTimeline(dailyTasksPayload));
    assert.equal(await page.locator('[data-daily-workflow-gate]').count(),3);
    await page.evaluate(()=>dailyOpenWorkflowGate('invoice_upload'));
    await page.locator('dialog input[name="unlockAt"]').fill('2099-12-16T08:30');
    await page.locator('dialog button[value="lock"]').click();
    const request=await page.evaluate(()=>requests[0]);
    assert.equal(request.url,'/api/month-workflow-gate');assert.equal(request.body.month,'2026-11');assert.equal(request.body.stage,'invoice_upload');assert.equal(request.body.locked,true);assert.equal(request.body.unlockAt,'2099-12-16T07:30:00.000Z');
    assert.equal(request.body.couriers,undefined);
  }finally{await browser.close();}
});
