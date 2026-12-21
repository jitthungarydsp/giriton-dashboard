const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const runtime = process.env.HUB_PLAYWRIGHT_RUNTIME || path.join(require('node:os').homedir(),
  '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

test('November PWA sends multi-category complaints and unlocks payment after both invoices', async () => {
  const {chromium} = require(runtime);
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage({viewport:{width:320,height:820}});
    const html = fs.readFileSync('pwa/index.html','utf8');
    const start = html.indexOf('<ol id="workflow-steps"');
    const end = html.indexOf('<p id="workflow-updated-at"',start);
    await page.setContent('<div id="settlement-content">' + html.slice(start,end) + '</div>');
    await page.addStyleTag({path:'pwa/styles.css'});
    await page.addScriptTag({content:`
      const $ = sel => document.querySelector(sel);
      const escapeHtml = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"','&quot;');
      const formatHuf = value => value + ' Ft';
      const renderTigBreakdown = () => '<p>Számlázási adatok</p>';
      const renderInvoiceRequirements = () => {};
      const documentList = docs => docs.map(doc => doc.title).join(', ');
      const showWorkflowMessage = () => {};
      const state = {workflow: {
        month:'2026-11',
        novemberSettlement:{available:true,reference:'JITT_42_202611_123456',canAccept:true,canComplain:true,accepted:false,invoiceState:'empty'},
        financialBreakdown:{snapshotId:'s1',routeRows:[{day:'2026-11-13',routeId:'1605207',warehouse:'BUD2',routeType:'City',vehiclePlate:'AIGH124',baseFeeHuf:9500}],cards:[
          {key:'base',label:'Alapdíj',amountHuf:9500,items:[{label:'City összesítés',amountHuf:9500},{label:'Kézi módosítás',amountHuf:500,isManual:true}]},
          {key:'tip',label:'Borravaló',amountHuf:200,items:[]},
          {key:'vehicle_fee',label:'Autóhasználat',amountHuf:-300,items:[]}
        ]}, complaints:{settlement:[],tig:[]}
      }};
      window.requests = [];
      const renderWorkflow = () => renderNovemberSettlement(state.workflow);
      async function api(url, opts) {
        const payload = opts.body ? JSON.parse(opts.body) : null;
        requests.push({url,payload});
        const workflow = structuredClone(state.workflow);
        if (url.endsWith('withdraw')) workflow.complaints.settlement = workflow.complaints.settlement.filter(item => !url.includes(item.id));
        else if (url.endsWith('november-summary-accept')) workflow.novemberSettlement.accepted = true;
        else workflow.complaints[payload.action].unshift({id:'case-' + requests.length,message:payload.message,status:'new'});
        return {workflow};
      }`});
    await page.addScriptTag({path:'pwa/november-settlement.js'});
    await page.evaluate(() => renderWorkflow());
    await page.getByText('JITT_42_202611_123456').waitFor();
    await page.evaluate(() => { state.workflow.settlementModificationInProgress = true; state.workflow.novemberSettlement.canAccept = false; renderWorkflow(); });
    assert.equal(await page.locator('[data-november-accept]').count(), 0);
    assert(await page.locator('[data-november-case="settlement"]').isEnabled());
    assert.match(await page.locator('#november-summary').innerText(), /módosítása folyamatban/);
    assert.match(await page.locator('#november-summary').innerText(), /Túraalap/);
    await page.evaluate(() => { state.workflow.settlementModificationInProgress = false; state.workflow.novemberSettlement.canAccept = true; renderWorkflow(); });
    await page.locator('.november-line summary').first().click();
    const card = page.locator('.november-line[open]').first();
    assert((await card.locator('table').boundingBox()).y < (await card.locator('summary').boundingBox()).y);
    assert.match(await card.innerText(), /2026-11-13/);
    assert.match(await card.innerText(), /Kézi módosítás/);
    assert.doesNotMatch(await card.innerText(), /City összesítés/);
    assert.match(await page.evaluate(() => novemberCard({key:'base',label:'Alapdíj',amountHuf:9500,items:[{label:'Mentett tétel',amountHuf:9500}]}, [])), /Mentett tétel/);
    await page.locator('[data-november-case="settlement"]').click();
    const complaint = page.locator('#november-complaint');
    await complaint.getByRole('checkbox').nth(0).check();
    await complaint.getByRole('checkbox').nth(1).check();
    await complaint.locator('textarea').fill('Ellenőrzést kérek.');
    await complaint.locator('[type="submit"]').click();
    await page.locator('[data-november-case][data-tone="pending"]').waitFor();
    assert(await page.locator('[data-november-accept]').isDisabled());
    assert.equal((await page.evaluate(() => requests[0].payload.categories)).length, 2);
    await page.evaluate(() => {
      const previous = state.workflow.complaints.settlement[0];
      Object.assign(previous, {status:'closed', admin_response:'Az első ügy válasza.'});
      renderWorkflow();
    });
    await page.getByRole('button', {name:'Új reklamáció · Bevétel'}).click();
    await complaint.getByText('Lezárt reklamációk (1)').click();
    assert(await complaint.getByText('Az első ügy válasza.').isVisible());
    await complaint.getByRole('checkbox').first().check();
    await complaint.locator('textarea').fill('Újabb eltérést találtam.');
    await complaint.locator('[type="submit"]').click();
    await page.locator('[data-november-case][data-tone="pending"]').waitFor();
    assert(await page.locator('[data-november-accept]').isDisabled());
    await page.locator('[data-november-case="settlement"]').click();
    assert(await complaint.getByText('Újabb eltérést találtam.').isVisible());
    assert.equal(await complaint.locator('[data-november-send]').count(), 0);
    await complaint.locator('[data-november-withdraw]').click();
    await page.locator('[data-november-accept]').click();
    await page.locator('#november-invoices').waitFor();
    assert.equal(await page.locator('.november-step-done').count(), 1);
    assert(await page.locator('#november-summary').isHidden());
    const summaryToggle = page.locator('[data-november-summary-toggle]');
    await summaryToggle.click();
    assert(await page.locator('#november-summary').isVisible());
    assert.match(await page.locator('#november-summary').innerText(), /Túraalap/);
    assert.equal(await summaryToggle.getAttribute('aria-expanded'), 'true');
    await page.getByRole('button', {name:'Lezárt reklamációk · Bevétel'}).click();
    assert(await complaint.getByText('Az első ügy válasza.').isVisible());
    assert.equal(await complaint.locator('[data-november-send]').count(), 0);
    await complaint.getByRole('button', {name:'Bezárás'}).click();
    assert(await page.locator('#november-invoices').isVisible());
    await page.locator('.november-guide > summary').click();
    const invoiceGuide = page.locator('#november-invoice-guide');
    assert.match(await invoiceGuide.innerText(), /Bevételi tételek részletezése/);
    assert.match(await invoiceGuide.innerText(), /Túraalap/);
    assert.match(await invoiceGuide.innerText(), /Borravaló/);
    await invoiceGuide.locator('.november-line summary').first().click();
    assert.match(await invoiceGuide.innerText(), /2026-11-13/);
    await summaryToggle.click();
    assert(await page.locator('#november-summary').isHidden());
    assert.equal((await page.evaluate(() => requests.at(-1).payload.snapshotId)), 's1');
    assert(await page.locator('#invoice-submit-form').isVisible());
    await page.evaluate(() => { state.workflow.settlementModificationInProgress = true; state.workflow.novemberSettlement.canAccept = false; renderWorkflow(); });
    assert(await page.locator('#november-summary').isVisible());
    assert.match(await page.locator('#november-summary').innerText(), /módosítása folyamatban/);
    assert.equal(await page.locator('[data-november-accept]').count(), 0);
    assert(await page.locator('#invoice-submit-form').isVisible());
    await page.evaluate(() => { state.workflow.settlementModificationInProgress = false; state.workflow.novemberSettlement.canAccept = true; renderWorkflow(); });
    await page.evaluate(() => { state.workflow.workflowGates = {summary:{locked:false},invoice_manage:{locked:false},invoice_upload:{locked:true}}; renderWorkflow(); });
    assert(await page.locator('#invoice-submit-form').isVisible());
    assert(await page.locator('#invoice-submit-form button[type="submit"]').isDisabled());
    await page.evaluate(() => { state.workflow.workflowGates.invoice_upload.locked = false; renderWorkflow(); });
    assert(await page.locator('#invoice-submit-form button[type="submit"]').isEnabled());
    await page.evaluate(() => { state.workflow.workflowGates.summary.locked = true; renderWorkflow(); });
    assert(await page.locator('#invoice-submit-form button[type="submit"]').isDisabled());
    await page.evaluate(() => { state.workflow.workflowGates.summary.locked = false; renderWorkflow(); });
    await page.evaluate(() => { state.workflow.workflowHeld = true; renderWorkflow(); });
    assert(await page.locator('#invoice-number').isDisabled());
    assert(await page.locator('#invoice-submit-form button[type="submit"]').isDisabled());
    assert.match(await page.locator('#november-invoice-status').innerText(),/zárolta/);
    await page.evaluate(() => { state.workflow.workflowHeld = false; renderWorkflow(); });
    assert(await page.locator('#invoice-number').isEnabled());
    await page.evaluate(() => { state.workflow.states = {manual_process_hold:{status:'done'}}; renderWorkflow(); });
    assert(await page.locator('#invoice-submit-form button[type="submit"]').isDisabled());
    assert.match(await page.locator('#november-invoice-status').innerText(),/zárolta/);
    await page.evaluate(() => { state.workflow.states = {}; renderWorkflow(); });
    assert(await page.locator('#invoice-submit-form button[type="submit"]').isEnabled());
    await page.evaluate(() => {
      Object.assign(state.workflow.novemberSettlement,{invoiceState:'failed',invoiceNote:'Automatikus számlaellenőrzési hiba: hibás adószám'});
      renderWorkflow();
    });
    assert(await page.locator('#invoice-submit-form').isHidden());
    assert.match(await page.locator('#november-invoice-status').innerText(),/hibás adószám/);
    await page.evaluate(() => {
      Object.assign(state.workflow.novemberSettlement,{invoiceState:'retry',invoiceNote:'Javítsd az adószámot'});
      renderWorkflow();
    });
    assert(await page.locator('#invoice-submit-form').isVisible());
    assert.match(await page.locator('#november-invoice-status').innerText(),/Javítsd az adószámot/);
    await page.evaluate(() => {
      state.workflow.efoInvoiceSkip=true;
      renderWorkflow();
    });
    assert(await page.locator('#november-invoices').isHidden());
    assert(await page.locator('#november-payment').isVisible());
    assert.equal(await page.locator('#workflow-steps li').count(),2);
    await page.evaluate(() => {
      state.workflow.efoInvoiceSkip=false;
      Object.assign(state.workflow.novemberSettlement,{invoiceState:'approved',paymentReady:false});
      renderWorkflow();
    });
    assert(await page.locator('#invoice-submit-form').isHidden());
    assert(await page.locator('#november-payment').isHidden());
    await page.evaluate(() => {
      Object.assign(state.workflow.novemberSettlement, {paymentReady:true,expenseInvoices:[{name:'kiadas.pdf',downloadUrl:'/api/workflow/file'}]});
      renderWorkflow();
    });
    await page.locator('#november-payment').waitFor();
    assert(await page.getByRole('link',{name:'kiadas.pdf'}).isVisible());
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.evaluate(() => {
      Object.assign(state.workflow, {viewerReadOnly:true,documents:{invoice:[{title:'Bevételi számla'}]}});
      Object.assign(state.workflow.novemberSettlement,{accepted:false,paymentReady:false});
      renderWorkflow();
    });
    assert(await page.locator('#november-summary').isVisible());
    assert(await page.locator('#november-invoices').isVisible());
    assert(await page.locator('#november-payment').isVisible());
    assert(await page.locator('#november-income-documents').getByText('Bevételi számla').isVisible());
    assert(await page.locator('#invoice-submit-form').isVisible());
    assert(await page.locator('#invoice-submit-form button[type="submit"]').isDisabled());
    assert(await page.locator('[data-november-accept]').isDisabled());
    await page.evaluate(() => resetNovemberSettlement());
    assert(await page.locator('#invoice-submit-panel #invoice-submit-form').count() === 1);
  } finally {
    await browser.close();
  }
});

