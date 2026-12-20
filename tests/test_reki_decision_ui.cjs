const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('playwright');
test('Hub complaint closure requires a decision and sends it',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});try{
 const page=await browser.newPage();await page.setContent('<dialog id="reki-dialog"><h2 id="reki-title"></h2><div id="reki-case"></div></dialog>');
 await page.addScriptTag({content:`const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];const calls=[];function esc(x){return String(x??'').replace(/[&<>"']/g,'')}function c360Date(x){return x||'—'} async function api(url,options){const body=JSON.parse(options.body);calls.push(body);return {item:{status:'closed',admin_response:'Döntés: Elfogadott\\n'+body.data.message}}}`});
 await page.addScriptTag({content:fs.readFileSync('jitt_hub/reki.js','utf8')});
 await page.evaluate(()=>openRekiCase({id:'a',courier_id:'123',courier_name:'Teszt',status:'forwarded',topic:'lateShift',message:'Teszt szöveg',affected_items:[]},()=>{}));
 await page.locator('textarea[name=message]').fill('Megvizsgáltuk a kérésed.');
 await page.locator('button[value=close]').click();assert.match(await page.locator('[data-reki-result]').textContent(),/válaszd ki/i);assert.equal(await page.evaluate(()=>calls.length),0);
 await page.selectOption('select[name=decision]','accepted');await page.locator('button[value=close]').click();
 await page.waitForFunction(()=>calls.length===1);assert.deepEqual(await page.evaluate(()=>calls[0].data),{message:'Megvizsgáltuk a kérésed.',decision:'accepted'});
 assert.match(await page.locator('#reki-case').textContent(),/Lezárt · Elfogadott/);
 }finally{await browser.close()}
});
