const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const runtime=process.env.HUB_PLAYWRIGHT_RUNTIME||path.join(require('node:os').homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
test('Payment panel loads a template, displays net and VAT, and keeps PDF upload optional',async()=>{
  const {chromium}=require(runtime),browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:900,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.setContent('<section class="payment-view"><button data-payment-template>open</button><div data-payment-template-panel></div></section>');
    await page.addStyleTag({content:fs.readFileSync('jitt_hub/status-dialog.css','utf8')});
    await page.addScriptTag({content:`var statusDialogPayload={courier:{id:'7644',name:'Teszt'},periodStart:'2026-11-01',financeSnapshot:{id:'id',items:[{section:'finance',item_key:'vehicle_fee',amount_value:-24500},{section:'finance',item_key:'device_fee',amount_value:-2100}]}};function esc(v){return String(v??'').replace(/[&<>"']/g,'');}function huf(v){return Number(v).toLocaleString('hu-HU')+' Ft';}async function api(url){if(url.includes('billingo-template-invoice'))return {partners:[{id:2,name:'Teszt',taxcode:'12345678-1-42'}],blocks:[{id:1,name:'Számlák'}],profile:{company_address:'MAGYARORSZÁG, 2461 TÁRNOK ZALAGYÖNGYE UTCA 65'},issuances:[],historyAvailable:true};if(url.includes('invoice-templates'))return {templates:[{id:'a',name:'Bérlet',block_name:'Tömb',lines:[{name:'Bérlet',sources:['vehicle_fee','device_fee']}]},{id:'b',name:'Egyéb',block_name:'Tömb',lines:[{name:'Egyéb',sources:['device_fee']}]}]};if(url.includes('profile'))return {profile:{company_name:'Teszt'}};return {files:[]};}`});
    await page.addScriptTag({content:fs.readFileSync('jitt_hub/payment-invoice-template.js','utf8')});
    await page.locator('[data-payment-template]').click();await page.locator('[data-pit-id="a"]').click();
    await page.locator('[data-pit-vat-line="0"]').selectOption('27%');
    const preview=await page.locator('[data-pit-vat-preview="0"]').innerText();
    assert.match(preview,/26\s*600/);assert.match(preview,/7\s*182/);assert.match(preview,/33\s*782/);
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
