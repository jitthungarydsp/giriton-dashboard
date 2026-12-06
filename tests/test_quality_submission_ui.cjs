const test=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');
const root=path.join(__dirname,'..');const source=fs.readFileSync(path.join(root,'pwa/app.js'),'utf8');
const functions=source.slice(source.indexOf('function showQualitySubmissionProgress('),source.indexOf('function routeStoryDistance('));
const complaintMonth=source.slice(source.indexOf('function qualityComplaintMonthIsOpen('),source.indexOf('async function refreshCourierQualityComplaints('));
let runtime=path.join(require('node:os').homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
if(!fs.existsSync(runtime)){try{runtime=require.resolve('playwright')}catch{}}

async function setup(browser){
 const page=await browser.newPage({viewport:{width:390,height:844}});
 await page.clock.setFixedTime(new Date('2026-12-06T09:00:00Z'));
 await page.route('http://localhost/',route=>route.fulfill({contentType:'text/html',body:`<meta name="viewport" content="width=device-width,initial-scale=1"><style>${fs.readFileSync(path.join(root,'pwa/styles.css'),'utf8')}</style><main class="app-shell">Futárportál</main>`}));
 await page.goto('http://localhost/');
 await page.evaluate(()=>{
  window.$=selector=>document.querySelector(selector);
  window.escapeHtml=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;');
  window.qualityShiftTimes=()=>'';window.pastQualityDetails=rows=>rows;
  window.QUALITY_COMPLAINT_START_MONTH='2026-11';
  window.previewCourierValue=()=>'';
  window.state={statistics:{month:'2026-12',qualitySummary:{details:{uncleanedTimeWindowLate:[{date:'2026-12-04',routeId:'1629393',label:'Route 1629393',note:'9 cím · 222 perc'}]}}}};
  window.requests=[];window.pending=[];
  window.api=(url,options)=>{requests.push({url,body:options.body,silentLoading:options.silentLoading});return new Promise((resolve,reject)=>pending.push({resolve,reject}))};
  window.refreshCourierQualityComplaints=async()=>{throw Error('A listafrissítés hibája nem változtathatja sikertelenné a mentést')};
 });
 await page.addScriptTag({content:complaintMonth+functions+'\nopenQualityReclamation("uncleanedTimeWindowLate");'});
 await selectDay(page,'Teszt reklamáció');
 return page;
}

async function selectDay(page, message) {
 await page.locator('[data-quality-day] summary').click();
 await page.locator('[data-quality-day-note]').fill(message);
 await page.locator('[data-quality-day-selected]').check();
}

test('submission opens a top-layer loading modal immediately; confirmed save shows success and prevents duplicate posts',{skip:!fs.existsSync(runtime)},async()=>{
 const {chromium}=require(runtime);const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await setup(browser);
  assert.ok(await page.locator('[data-quality-reclamation-submit]').evaluate(node=>node.classList.contains('primary')));
  await page.locator('[data-quality-reclamation-submit]').click();
  await page.locator('#quality-submission-dialog[open]').waitFor();
  assert.equal(await page.locator('#quality-submission-dialog').getAttribute('aria-busy'),'true');
  assert.equal(await page.evaluate(()=>{const card=document.querySelector('#quality-submission-dialog').getBoundingClientRect();return Boolean(document.elementFromPoint(card.x+card.width/2,card.y+card.height/2)?.closest('#quality-submission-dialog'))}),true);
  await page.keyboard.press('Escape');assert.equal(await page.locator('#quality-submission-dialog').evaluate(node=>node.open),true);
  await page.evaluate(()=>document.querySelector('[data-quality-reclamation-submit]').dispatchEvent(new MouseEvent('click',{bubbles:true})));
  assert.equal(await page.evaluate(()=>requests.length),1);
  if(process.env.QUALITY_LOADING_SCREENSHOT)await page.screenshot({path:process.env.QUALITY_LOADING_SCREENSHOT});
  await page.evaluate(()=>pending.shift().resolve({ok:true,id:'11111111-1111-4111-8111-111111111111'}));
  await page.getByText('Sikeres beküldés',{exact:true}).waitFor();
  assert.equal(await page.locator('#quality-reclamation-dialog').evaluate(node=>node.open),false);
  assert.equal(await page.locator('#quality-submission-dialog').getAttribute('aria-busy'),'false');
  assert.equal(await page.locator('[data-quality-submission-spinner]').isVisible(),false);
  assert.equal(await page.evaluate(()=>requests.every(request=>request.silentLoading===true)),true);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),true);
  if(process.env.QUALITY_SUCCESS_SCREENSHOT)await page.screenshot({path:process.env.QUALITY_SUCCESS_SCREENSHOT});
  await page.locator('[data-quality-submission-close]').click();
  await page.waitForFunction(()=>!document.querySelector('#quality-reclamation-dialog').open);
 }finally{await browser.close()}
});

test('admin preview submits the selected courier; non-admin preview stays blocked',{skip:!fs.existsSync(runtime)},async()=>{
 const {chromium}=require(runtime);const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await setup(browser);
  await page.evaluate(()=>{
   document.querySelector('#quality-reclamation-dialog').close();
   state.user={role:'admin'};window.previewCourierValue=()=> '7644';
   openQualityReclamation('uncleanedTimeWindowLate');
  });
  await selectDay(page,'Admin próba');
  assert.equal(await page.locator('[data-quality-reclamation-submit]').isEnabled(),true);
  await page.locator('[data-quality-reclamation-submit]').click();
  assert.equal(await page.evaluate(()=>JSON.parse(requests[0].body).courier),'7644');
  await page.evaluate(()=>pending.shift().resolve({ok:true,id:'admin-saved'}));
  await page.getByText('Sikeres beküldés',{exact:true}).waitFor();
  assert.equal(await page.locator('#quality-reclamation-dialog').evaluate(n=>n.open),false);
  await page.locator('[data-quality-submission-close]').click();
  await page.evaluate(()=>{state.user={role:'courier'};openQualityReclamation('uncleanedTimeWindowLate')});
  assert.equal(await page.locator('[data-quality-reclamation-submit]').isDisabled(),true);
 }finally{await browser.close()}
});

test('partial photo upload never reports success; retry resumes without creating another complaint',{skip:!fs.existsSync(runtime)},async()=>{
 const {chromium}=require(runtime);const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await setup(browser);
  await page.locator('[data-quality-day-photos]').setInputFiles(['a.png','b.png'].map(name=>({name,mimeType:'image/png',buffer:Buffer.from('fixture')})));
  await page.locator('[data-quality-reclamation-submit]').click();
  await page.evaluate(()=>pending.shift().resolve({ok:true,id:'photo-complaint'}));
  await page.waitForFunction(()=>requests.length===2);await page.evaluate(()=>pending.shift().resolve({ok:true}));
  await page.waitForFunction(()=>requests.length===3);await page.evaluate(()=>pending.shift().reject(Error('Képfeltöltési hiba')));
  await page.getByText('A beküldés nem fejeződött be',{exact:true}).waitFor();
  assert.equal(await page.getByText('Sikeres beküldés',{exact:true}).count(),0);
  await page.locator('[data-quality-submission-close]').click();
  assert.equal(await page.locator('#quality-reclamation-dialog').evaluate(node=>node.open),true);
  assert.equal(await page.locator('[data-quality-day-note]').inputValue(),'Teszt reklamáció');
  await page.locator('[data-quality-reclamation-submit]').click();
  await page.waitForFunction(()=>requests.length===4);
  assert.equal(await page.evaluate(()=>requests.filter(request=>request.url==='/api/quality/complaints').length),1);
  await page.evaluate(()=>pending.shift().resolve({ok:true}));
  await page.getByText('Sikeres beküldés',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>requests.filter(request=>request.url.endsWith('/photos')).length),3);
 }finally{await browser.close()}
});

test('an unconfirmed response keeps the same draft available for retry',{skip:!fs.existsSync(runtime)},async()=>{
 const {chromium}=require(runtime);const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await setup(browser);await page.locator('[data-quality-reclamation-submit]').click();
  await page.evaluate(()=>pending.shift().resolve({ok:true}));
  await page.getByText('A beküldés nem fejeződött be',{exact:true}).waitFor();
  await page.locator('[data-quality-submission-close]').click();
  assert.equal(await page.locator('[data-quality-day-note]').inputValue(),'Teszt reklamáció');
  assert.equal(await page.locator('[data-quality-reclamation-submit]').isEnabled(),true);
 }finally{await browser.close()}
});
