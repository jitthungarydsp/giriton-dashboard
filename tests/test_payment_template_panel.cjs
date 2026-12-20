const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const runtime=process.env.HUB_PLAYWRIGHT_RUNTIME||path.join(require('node:os').homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
test('Payment panel loads a template, displays net and VAT, and keeps PDF upload optional',async()=>{
  const {chromium}=require(runtime),browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:900,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.setContent('<section class="payment-view"><button data-payment-template>open</button><div data-payment-template-panel></div></section>');
    await page.addStyleTag({content:fs.readFileSync('jitt_hub/status-dialog.css','utf8')});
    await page.addScriptTag({content:`var statusDialogPayload={courier:{id:'7644',name:'Teszt'},periodStart:'2026-11-01',financeSnapshot:{id:'id',items:[{section:'finance',item_key:'vehicle_fee',amount_value:-24500},{section:'finance',item_key:'device_fee',amount_value:-2100}]}};function esc(v){return String(v??'').replace(/[&<>"']/g,'');}function huf(v){return Number(v).toLocaleString('hu-HU')+' Ft';}async function api(url){if(url.includes('billingo-template-invoice'))return {partners:[{id:2,name:'Teszt',taxcode:'12345678-1-42'}],blocks:[{id:1,name:'Számlák'}],profile:{company_address:'MAGYARORSZÁG, 2461 TÁRNOK ZALAGYÖNGYE UTCA 65'},issuances:[{template_id:'a',state:'issued',billingo_document_id:123},{template_id:'b',state:'pending'}],historyAvailable:true};if(url.includes('invoice-templates'))return {templates:[{id:'a',name:'Bérlet',block_name:'Tömb',lines:[{name:'Bérlet',sources:['vehicle_fee','device_fee']}]},{id:'b',name:'Egyéb',block_name:'Tömb',lines:[{name:'Egyéb',sources:['device_fee']}]}]};if(url.includes('profile'))return {profile:{company_name:'Teszt'}};return {files:[]};}`});
    await page.addScriptTag({content:fs.readFileSync('jitt_hub/payment-invoice-template.js','utf8')});
    await page.locator('[data-payment-template]').click();
    await page.locator('[data-pit-id="a"] .pit-invoice-check').waitFor();
    assert.equal(await page.locator('[data-pit-id="a"]').getAttribute('title'),'Számla kiállítva a Billingóban');
    assert.equal(await page.locator('[data-pit-id="b"] .pit-invoice-check').count(),0);
    await page.locator('[data-pit-id="a"]').click();
    await page.locator('[data-pit-vat-line="0"]').selectOption('27%');
    const preview=await page.locator('[data-pit-vat-preview="0"]').innerText();
    assert.match(preview,/Nettó:\s*20\s*945/);assert.match(preview,/ÁFA:\s*5\s*655/);assert.match(preview,/Bruttó:\s*26\s*600/);
    for (const [rate,net,vat] of [['18%','22 542','4 058'],['5%','25 333','1 267'],['0%','26 600','0']]) {
      await page.locator('[data-pit-vat-line="0"]').selectOption(rate);
      const text=(await page.locator('[data-pit-vat-preview="0"]').innerText()).replace(/\s+/g,'');
      assert.ok(text.includes('Nettó:'+net.replaceAll(' ','')),text);assert.ok(text.includes('ÁFA:'+vat.replaceAll(' ','')+'Ft'),text);assert.ok(text.includes('Bruttó:26600Ft'),text);
    }
    await page.locator('[data-pit-vat-line="0"]').selectOption('ÁKK');
    const atkPreview=await page.locator('[data-pit-vat-preview="0"]').innerText();
    assert.match(atkPreview,/ÁFA:\s*0\s*Ft/);assert.match(atkPreview,/Bruttó:\s*26\s*600/);
    assert.equal(await page.locator('.pit-upload').evaluate(e=>e.open),false);
    assert.equal(await page.locator('[data-pit-partner] option').count(),2);
    assert.equal(await page.locator('[data-pit-postcode]').inputValue(),'2461');
    assert.equal(await page.locator('[data-pit-city]').inputValue(),'TÁRNOK');
    assert.equal(await page.locator('[data-pit-street]').inputValue(),'ZALAGYÖNGYE UTCA 65');
    await page.locator('[data-pit-id="b"]').click();
    assert.match(await page.locator('[data-pit-selection]').innerText(),/2/);
    assert.equal(await page.locator('[name="template_choice"]').inputValue(),'b');
    await page.locator('[data-pit-remove="b"]').click();
    assert.equal(await page.locator('[data-pit-remove="b"]').count(),0);
    assert.equal(await page.locator('[name="template_choice"]').inputValue(),'a');
    assert.match(await page.locator('[data-pit-selection]').innerText(),/1/);
    await page.locator('[data-pit-id="b"]').click();
    await page.locator('[name="template_choice"]').selectOption('a');
    await page.locator('[data-pit-vat-line="0"]').selectOption('27%');
    await page.locator('[data-pit-remove="b"]').click();
    assert.equal(await page.locator('[data-pit-vat-line="0"]').inputValue(),'27%');
    await page.locator('[data-pit-remove="a"]').click();
    assert.equal(await page.locator('[name="template_choice"]').inputValue(),'');
    assert.equal(await page.locator('[data-pit-issue]').isDisabled(),true);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
test('Manual invoice upload reports missing number and submits without a template',async()=>{
 const {chromium}=require(runtime),browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage();await page.setContent('<section class="payment-view"><button data-payment-template>open</button><div data-payment-template-panel></div></section>');
  await page.addScriptTag({content:`var uploads=[];var statusDialogPayload={courier:{id:'7725',name:'Teszt'},periodStart:'2026-11-01',financeSnapshot:{id:'x',items:[]}};function esc(v){return String(v??'').replace(/[&<>"']/g,'');}function huf(v){return String(v)+' Ft';}async function api(url,opt={}){if(url.includes('billingo-template-invoice'))return {partners:[],blocks:[],profile:{},issuances:[],historyAvailable:true};if(url.includes('invoice-templates'))return {templates:[]};if(url.includes('expense-invoices')&&opt.method==='POST'){uploads.push(Object.fromEntries(opt.body.entries()));return {ok:true};}return {files:[]};}`});
  await page.addScriptTag({content:fs.readFileSync('jitt_hub/payment-invoice-template.js','utf8')});
  await page.locator('[data-payment-template]').click();await page.locator('.pit-upload > summary').click();
  await page.locator('[name=invoice_file]').setInputFiles({name:'invoice.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-test')});
  await page.locator('.pit-upload button[type=submit]').click();
  assert.match(await page.locator('[data-pit-upload-status]').innerText(),/sorszámát/);
  await page.locator('[name=invoice_number]').fill('2026-23');await page.locator('.pit-upload button[type=submit]').click();
  await page.getByText('A számlát feltöltöttük a futárnak.').waitFor();
  assert.equal(await page.evaluate(()=>uploads.length),1);
  assert.equal(await page.evaluate(()=>uploads[0].invoice_number),'2026-23');
  assert.equal(await page.evaluate(()=>uploads[0].template_id),undefined);
 }finally{await browser.close();}
});
