const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {chromium}=require('playwright');
test('history renders separate source cards and chronological shift events',async()=>{
 const code=fs.readFileSync('jitt_hub/courier360.js','utf8');
 const part=code.slice(code.indexOf('function c360HistoryTime('),code.indexOf('async function c360OpenDay('));
 const ctx={Intl,Date,esc:s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))};vm.createContext(ctx);vm.runInContext(part,ctx);
 const html=ctx.c360RenderShiftHistory({availability:{Hub:true},shifts:[{warehouse:'BUD1',time:'14:15',states:{hub:'Aktív'},events:[{at:{value:'2026-12-19T10:14:00',local:true},source:'Hub',label:'Észlelve',type:'success'},{at:{value:'2026-12-20T11:00:00',local:true},source:'Hub',label:'Következő nap',type:'warning'}]}]});
 const browser=await chromium.launch({channel:'chrome',headless:true});try{const page=await browser.newPage();await page.setContent('<style>'+fs.readFileSync('jitt_hub/courier360-dashboard.css','utf8')+'</style><div id="c360-day-data">'+html+'</div>');
 assert.equal(await page.locator('.c360-history-summary-card').count(),3);assert.equal(await page.locator('.c360-history-card h3').textContent(),'BUD1 · 14:15');assert.equal(await page.locator('.c360-history-event time').first().textContent(),'10:14');assert.equal(await page.locator('.c360-history-event strong').first().textContent(),'Észlelve');assert.equal(await page.locator('.c360-history-date').count(),2);
 const days=page.locator('.c360-history-day');assert.equal(await days.nth(0).locator('.c360-history-event').isVisible(),true);await days.nth(0).locator('summary').click();assert.equal(await days.nth(0).locator('.c360-history-event').isVisible(),false);assert.equal(await days.nth(1).locator('.c360-history-event').isVisible(),true);await days.nth(0).locator('summary').focus();await page.keyboard.press('Enter');assert.equal(await days.nth(0).locator('.c360-history-event').isVisible(),true);
 }finally{await browser.close()}
});
