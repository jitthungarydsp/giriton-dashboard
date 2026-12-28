const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const runtime=process.env.HUB_PLAYWRIGHT_RUNTIME||path.join(require('node:os').homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
test('Courier finance pins summary and totals and opens Excel route details and edits the shared draft in a modal',async()=>{
 const {chromium}=require(runtime),browser=await chromium.launch({channel:'chrome',headless:true});
 try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.setContent('<style>body{margin:0;background:#0c0d18;color:#f1f1fa;font:15px system-ui;--bg:#0c0d18;--card:#131520;--ink:#f1f1fa;--muted:#a2a5bd;--line:#2b2d43;--blue:#b4a7ff;--blue-soft:#242044}.c360-two{display:grid;grid-template-columns:1.4fr 1fr;gap:18px}.c360-finance-summary{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}.panel{padding:18px;border:1px solid var(--line);border-radius:12px;background:var(--card)}#courier360-page{margin:20px auto;width:95%}.c360-finance-steps{display:flex;list-style:none;gap:24px}.c360-sticky-heading{height:60px}</style><main id="courier360-page"><div class="c360-sticky-heading">Futár 360 · Pénzügy</div><div class="c360-content"></div></main>');
 await page.addStyleTag({content:fs.readFileSync('jitt_hub/courier360.css','utf8')});
 await page.addStyleTag({content:fs.readFileSync('jitt_hub/status-dialog.css','utf8')});
 await page.addStyleTag({content:fs.readFileSync('jitt_hub/courier360-dashboard.css','utf8')});
 await page.addStyleTag({content:fs.readFileSync('jitt_hub/courier360-redesign.css','utf8')});
 await page.addScriptTag({content:`function esc(v){return String(v??'');}function huf(v){return v+' Ft';}function c360Date(v){return v||'';}function monthLabel(v){return v;}function c360Pair(a,b){return '<p>'+a+': '+b+'</p>';}function c360Go(){return '';}function c360Missing(v){return v;}var courier360State={month:'2026-11',tab:'finance'};function $(s){return document.querySelector(s)}function c360Table(cols,rows){return '<table><thead><tr>'+cols.map(c=>'<th>'+c+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table>';}var calls=[];var savedRow;`});
 await page.addScriptTag({content:fs.readFileSync('jitt_hub/excel-finance-cards.js','utf8')});
 await page.addScriptTag({content:fs.readFileSync('jitt_hub/daily-finance-preview.js','utf8')});
 await page.addScriptTag({content:fs.readFileSync('jitt_hub/c360-finance-workflow.js','utf8')});
 const status=fs.readFileSync('jitt_hub/status-dialog.js','utf8');await page.addScriptTag({content:status.slice(status.indexOf('function paymentDocumentLink'),status.indexOf('function statusDialogPayment'))});
 const src=fs.readFileSync('jitt_hub/courier360.js','utf8');
 await page.addScriptTag({content:src.slice(src.indexOf('function c360HubExcelFinance'),src.indexOf('function c360Finance(p)'))});
 await page.addScriptTag({content:src.slice(src.indexOf('function c360Finance(p)'),src.indexOf('async function c360LoadFinanceDetails'))});
 await page.addScriptTag({content:src.slice(src.indexOf('let c360FinanceStickyObserver;'))});
 await page.evaluate(()=>{
  const p={courier:{id:'6909',name:'Teszt Elek'},financeSnapshot:{id:'s1'},payment:{snapshotId:'s1',canClose:true,amountHuf:10000,blockingReasons:[],events:[],recipientName:'Teszt Elek',bankAccount:'12345678-12345678',invoiceNumber:'INV-1',transfer:{document:{id:'inv1',file_name:'szamla.pdf'},expectedHuf:10000,actualHuf:10000,result:'match'}},documents:[],periodStart:'2026-11-01',workflowStates:{settlement:{status:'done'},tig:{status:'done'}},finance:{status:'Elszámolás elfogadására vár'},hubExcelFinanceLoaded:true,hubExcelFinance:{month:'2026-11',courier:'6909',defaultMonth:'2026-11',state:'snapshot',hasChanges:false,revision:null,row:{source:'Excel',courierId:'6909',baseFeeHuf:20000,finalAmountHuf:10000,vehicleUsageFeeHuf:10000,usageDetails:{routeRows:[{day:'2026-11-02',warehouse:'BUD1',vehicleFleet:'Saját flottás',vehicleModel:'Ford Transit',vehiclePlate:'ABC123',routeType:'City',routeId:'1620100',baseFeeHuf:20000,tipHuf:400}],vehicle:[{label:'ABC123',quantity:2,unit:'túra',amount:-10000}]}}}};
  courier360State.payload=p;savedRow=structuredClone(p.hubExcelFinance);
  document.querySelector('.c360-content').innerHTML=c360Finance(p);c360ObserveFinanceSticky();
 });
 const groups=page.locator('.hub-finance-group');
 assert.equal(await groups.count(),2);
 assert.equal(await groups.nth(0).locator('h4').innerText(),'Bevétel');
 assert.equal(await groups.nth(1).locator('h4').innerText(),'Kiadás');
 assert.equal(await groups.nth(0).getByRole('button',{name:'Számla feltöltése'}).count(),1);
 assert.equal(await groups.nth(1).getByRole('button',{name:'Kiadási számla feltöltése',exact:true}).count(),1);
 assert.equal(await groups.nth(1).getByRole('button',{name:'Eszközhasználati számla feltöltése',exact:true}).count(),1);
 assert.equal(await groups.nth(1).locator('[data-daily-finance-card="vehicle_fee"]').count(),1);
 const incomeSubtotal=page.locator('[data-finance-subtotal="income"] strong');
 const expenseSubtotal=page.locator('[data-finance-subtotal="expense"] strong');
 assert.equal(await incomeSubtotal.innerText(),'20000 Ft');
 assert.equal(await expenseSubtotal.innerText(),'-10000 Ft');
 const incomePosition=await incomeSubtotal.boundingBox(),expensePosition=await expenseSubtotal.boundingBox();
 assert(incomePosition.x<expensePosition.x);
 assert(Math.abs(incomePosition.y-expensePosition.y)<1);
 for(const [index, kind] of ['income','expense'].entries()){
  const column=await groups.nth(index).boundingBox();
  const subtotal=await page.locator(`[data-finance-subtotal="${kind}"]`).boundingBox();
  assert(Math.abs(subtotal.x-column.x)<1);
  assert(Math.abs(subtotal.width-column.width)<1);
 }
 const detail=page.locator('#daily-finance-detail-dialog');
 await page.locator('[data-daily-finance-card="base"]').click();
 assert.match(await detail.textContent(),/Ford Transit/);
 assert.match(await detail.textContent(),/1620100/);
 assert.equal(await detail.getByRole('columnheader',{name:'Borravaló'}).count(),1);
 await page.keyboard.press('Escape');
 await detail.waitFor({state:'hidden'});
 assert.equal(await page.getByRole('heading',{name:'TIG és számlák',exact:true}).count(),0);
 const amountsPanel=await page.locator('.c360-hub-excel-finance').boundingBox();
 const financeContent=await page.locator('.c360-content').boundingBox();
 assert.equal(amountsPanel.width,financeContent.width);
 assert.equal(await page.locator('.c360-finance-steps').count(),0);
 assert.equal(await page.locator('[data-c360-finance-step="invoice_submit"]').count(),1);
 await page.evaluate(()=>{
  document.querySelector('.hub-finance-groups').style.minHeight='1200px';
  scrollTo(0,600);
 });
 await page.waitForFunction(()=>window.scrollY===600);
 const header=await page.locator('.c360-sticky-heading').boundingBox(),summary=await page.locator('.c360-finance-summary').boundingBox();
 assert(summary.y>=header.y+header.height-2);assert(summary.y<200);
 const workbenchHeader=await page.locator('[data-c360-hub-excel-finance] > header').boundingBox();
 const groupHeader=await groups.nth(0).locator('header').boundingBox();
 const totals=await page.locator('.hub-finance-totals').boundingBox();
 assert(workbenchHeader.y>=summary.y+summary.height-2);
 assert(groupHeader.y>=workbenchHeader.y+workbenchHeader.height-2);
 assert(Math.abs(totals.y+totals.height-1000)<2);
 assert.equal(await page.locator('.hub-finance-totals').getByText('Kifizetendő',{exact:true}).count(),0);
 await page.evaluate(()=>{
  document.querySelector('.hub-finance-groups').style.minHeight='';
  scrollTo(0,0);
  const content=document.querySelector('.c360-content'),section=document.createElement('section');
  section.id='c360-section-finance';section.dataset.loaded='true';content.before(section);section.append(content);
  courier360State.tab='live';
 });
 await page.addScriptTag({content:`async function api(url,opt){
  if(url.startsWith('/api/courier360-expense-invoices?')){
   if(opt?.method==='POST'){calls.push({action:'expense_upload', filename:opt.body.get('invoice_file').name,type:opt.body.get('invoice_type')});return {ok:true};}
   return {files:calls.filter(row=>row.action==='expense_upload').map(row=>({file:'stored--'+row.filename,name:row.filename,type:row.type}))};
  }
  if(!opt)return url.startsWith('/api/pwa-finance-source')?{source:'excel',phase:'original'}:structuredClone(courier360State.payload.hubExcelFinance);
  const payload=opt.body instanceof FormData?JSON.parse(opt.body.get('payload')):JSON.parse(opt.body);calls.push({url,...payload});
  const p=courier360State.payload;
  if(url==='/api/hub-finance-workbench'){
   if(payload.action==='discard')return structuredClone(savedRow);
   const result=structuredClone(p.hubExcelFinance);result.hasChanges=true;result.state='draft';result.revision=1;if(payload.item){result.row.finalAmountHuf+=payload.item.amount;result.row.vehicleUsageFeeHuf+=payload.item.amount;}return result;
  }
  if(payload.action==='settlement_preview')return {snapshotId:'s1',settlementPreviewHtml:'<h1>Elszámolásom</h1>'};
  if(payload.action==='overview')return {snapshotId:'s1',hasDraft:p.hubExcelFinance.hasChanges,tigPreviewHtml:'<h1>Futár TIG előnézet</h1>',tigBreakdown:{available:true,rows:[{label:'Havi összeg',netHuf:10000,vatHuf:0,grossHuf:10000}]},invoiceRequirements:{transferGrossHuf:10000,requiresCashInvoice:false}};
  if(payload.action==='recheck_invoice')return {validation:{ok:true,checks:[{title:'Összeg',status:'ok',detail:'Egyezik'}]}};
  return {ok:true,message:'Mentve'};
 }async function loadCourier360(){const p=courier360State.payload;delete p.financeWorkflow;document.querySelector('.c360-content').innerHTML=c360Finance(p);await c360LoadFinanceWorkflow(p);}`});
 await groups.nth(1).getByRole('button',{name:'Kiadási számla feltöltése',exact:true}).click();
 const expenseDialog=page.getByRole('dialog',{name:'Kiadási számlák'});
 await expenseDialog.locator('[name="invoice_number"]').fill('TEST-1');await expenseDialog.locator('[name="invoice_file"]').setInputFiles({name:'kiadas.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-test')});
 await expenseDialog.getByRole('button',{name:'Számla feltöltése'}).click();
 await expenseDialog.getByRole('link',{name:'kiadas.pdf'}).waitFor();
 assert.equal(await page.evaluate(()=>calls.find(c=>c.action==='expense_upload').filename),'kiadas.pdf');
 await expenseDialog.getByRole('button',{name:'Bezárás'}).click();
 await expenseDialog.waitFor({state:'hidden'});
 await groups.nth(1).getByRole('button',{name:'Eszközhasználati számla feltöltése',exact:true}).click();
 const deviceDialog=page.getByRole('dialog',{name:'Eszközhasználati díj számlái'});
 assert.equal(await deviceDialog.getByRole('link',{name:'kiadas.pdf'}).count(),0);
 await deviceDialog.locator('[name="invoice_number"]').fill('TEST-2');await deviceDialog.locator('[name="invoice_file"]').setInputFiles({name:'eszkoz.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-test')});
 await deviceDialog.getByRole('button',{name:'Számla feltöltése'}).click();
 await deviceDialog.getByRole('link',{name:'eszkoz.pdf'}).waitFor();
 assert.equal(await page.evaluate(()=>calls.find(c=>c.filename==='eszkoz.pdf').type),'device');
 await deviceDialog.getByRole('button',{name:'Bezárás'}).click();

 await page.locator('[data-daily-finance-card="vehicle_fee"]').click();
 assert.match(await detail.textContent(),/ABC123/);
 await detail.locator('[name="amount"]').fill('500');await detail.locator('[name="note"]').fill('Autó korrekció');await detail.getByRole('button',{name:'Mentés',exact:true}).click();
 await detail.waitFor({state:'hidden'});
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.action==='publish').length),0);
 await page.locator('[data-workbench-action="discard"]').waitFor();assert.match(await page.locator('.c360-finance-total').textContent(),/10500/);
 assert.equal(await expenseSubtotal.innerText(),'-10500 Ft');
 await page.locator('[data-workbench-action="discard"]').click();await page.waitForFunction(()=>!document.querySelector('[data-workbench-action="discard"]'));assert.match(await page.locator('.c360-finance-total').textContent(),/10000/);
 assert.equal(await expenseSubtotal.innerText(),'-10000 Ft');
 await page.locator('[data-workbench-action="recalculate"]').click();await page.locator('[data-workbench-action="discard"]').waitFor();await page.locator('[data-workbench-action="discard"]').click();await page.waitForFunction(()=>!document.querySelector('[data-workbench-action="discard"]'));
 await groups.nth(0).getByRole('button',{name:'Számla feltöltése'}).click();
 const expenseReturn=page.getByRole('button',{name:'Vissza az elszámoláshoz'});
 await expenseReturn.click();
 await groups.nth(0).getByRole('heading',{name:'Bevétel'}).waitFor();
 const openWorkflow = step => page.evaluate(step => {
  const button = document.createElement('button');
  button.dataset.c360FinanceStep = step;
  document.body.append(button);
  button.click();
  button.remove();
 }, step);
 await page.evaluate(()=>{calls=[]});
 await openWorkflow('pwa_settlement');await page.frameLocator('[data-c360-settlement-preview]').getByRole('heading',{name:'Elszámolásom'}).waitFor();assert.equal(await page.evaluate(()=>calls.filter(c=>!['overview','settlement_preview'].includes(c.action)).length),0);
 await page.evaluate(()=>{calls=[]});
 await openWorkflow('tig');await page.getByRole('button',{name:'TIG generálása',exact:true}).waitFor();await page.frameLocator('[data-c360-tig-preview]').getByRole('heading',{name:'Futár TIG előnézet'}).waitFor();assert.equal(await page.evaluate(()=>calls.filter(c=>c.action!=='overview').length),0);
 await page.getByRole('button',{name:'TIG generálása',exact:true}).click();await page.waitForFunction(()=>calls.some(c=>c.action==='generate_tig'));
 await openWorkflow('invoice_submit');const upload=page.locator('[data-c360-invoice-upload]');await upload.waitFor();await upload.locator('[name="invoiceNumber"]').fill('INV-2');await upload.locator('[name="grossAmount"]').fill('10000');await upload.locator('[name="note"]').fill('Admin feltöltés');await upload.locator('[name="invoice_file"]').setInputFiles({name:'szamla.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-test')});await page.screenshot({path:path.join(require('node:os').tmpdir(),'hub-c360-invoice-upload.png'),fullPage:true});await upload.getByRole('button',{name:'Számla feltöltése',exact:true}).click();await page.waitForFunction(()=>calls.some(c=>c.action==='upload_invoice'));
 await openWorkflow('invoice_check');await page.getByRole('button',{name:'Ellenőrzés és jóváhagyás'}).click();await page.getByRole('heading',{name:'Az ellenőrzés sikeres',exact:true}).waitFor();
 await openWorkflow('invoice_payment');await page.locator('[data-c360-payment-record] [name="note"]').fill('Kifizetve 10000 Ft');await page.getByRole('button',{name:'Kifizetés rögzítése',exact:true}).click();await page.waitForFunction(()=>calls.some(c=>c.url==='/api/courier360-payment-close'));
 const requests=await page.evaluate(()=>calls);assert(requests.every(c=>c.courierId==='6909'&&c.month==='2026-11'));
 assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
