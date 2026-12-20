const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('playwright');
test('day dialog close remains clickable above sticky courier heading',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});try{
 for(const viewport of [{width:1280,height:800},{width:390,height:620}]){
  const page=await browser.newPage({viewport});
  await page.setContent('<style>'+fs.readFileSync('jitt_hub/courier360-dashboard.css','utf8')+'</style><div id="courier360-page"><div class="c360-sticky-heading" style="height:240px">Fejléc</div><dialog id="c360-day-dialog" class="c360-profile-dialog c360-day-dialog"><header><h2>Napi részletek</h2><button data-c360-close-day>Bezárás</button></header><div id="c360-day-data">Műszakok</div></dialog></div>');
  await page.evaluate(()=>{const d=document.querySelector('dialog');d.show();document.querySelector('[data-c360-close-day]').onclick=()=>d.close()});
  const button=page.locator('[data-c360-close-day]');assert.equal(await button.isVisible(),true);
  assert.equal(await button.evaluate(el=>{const r=el.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el}),true);
  await button.click();assert.equal(await page.locator('dialog').evaluate(el=>el.open),false);await page.close();
 }
 }finally{await browser.close()}
});
