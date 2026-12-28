const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('playwright');
test('daily timeline combines real Giriton and route events in chronological order',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});try{
 const page=await browser.newPage();await page.setContent('<main id="courier360-page"><div id="content"></div></main>');
 await page.evaluate(()=>{window.esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));window.c360Time=v=>/^\d{2}:\d{2}/.test(v)?v.slice(0,5):new Date(v).toLocaleTimeString('hu-HU',{timeZone:'Europe/Budapest',hour:'2-digit',minute:'2-digit'});window.c360Missing=v=>v;});
 const src=fs.readFileSync('jitt_hub/courier360.js','utf8');await page.addScriptTag({content:src.slice(src.indexOf('function c360DailyRoutes('),src.indexOf('function c360Live('))});
 await page.evaluate(()=>document.querySelector('#content').innerHTML=c360DailyRoutes({date:'2026-12-28',sources:[],operational:{attendance:{checkin_start:'07:00',checkin_end:'18:00'},dayStatistics:[{route_id:1,warehouse_code:'BUD1',queue_started_at:'2026-12-28T07:01:00Z',route_assigned_at:'2026-12-28T07:30:00Z',departed_at:'2026-12-28T07:45:00Z',returned_at:'2026-12-28T10:00:00Z'},{route_id:2,warehouse_code:'BUD1'}],routeEvents:[{type:'SHIFT_AVAILABLE',at:'2026-12-28T07:15:00Z',routeId:'1'},{type:'SHIFT_AVAILABLE',at:'2026-12-28T10:15:00Z',routeId:'2'},{type:'ROUTE_ASSIGNED',at:'2026-12-28T10:30:00Z',routeId:'2'}]}}));
 const rows=await page.locator('.c360-day-timeline li').allInnerTexts();assert.equal(rows.length,8);assert.match(rows[0],/07:00[\s\S]*Belépés/);assert.match(rows[1],/08:15[\s\S]*Sorba lépett/);assert.match(rows[2],/08:30[\s\S]*Túrát kapott/);assert.match(rows[4],/11:00[\s\S]*Visszaérkezett/);assert.match(rows[5],/11:15[\s\S]*Sorba lépett/);assert.match(rows[7],/18:00[\s\S]*Kilépés/);assert.doesNotMatch(rows.join(' '),/08:01/);assert.equal(await page.locator('[data-c360-monthly-route="2"]').count(),2);
 await page.evaluate(()=>document.querySelector('#content').innerHTML=c360DailyRoutes({date:'2026-12-28',sources:[{table:'courier_route_performance_detail_raw',available:false}],operational:{dayStatistics:[{route_id:3}]}}));assert.match(await page.locator('#content').innerText(),/hiányos lehet/);assert.match(await page.locator('#content').innerText(),/időpont nem ismert/);
 }finally{await browser.close()}
});

test('route log extraction keeps exact events for the selected local day and removes duplicate snapshots',()=>{
 const vm=require('node:vm');const context={URL,URLSearchParams,Request,Response,fetch,TextEncoder,TextDecoder,Intl,Date,AbortSignal,atob,console};vm.createContext(context);vm.runInContext(fs.readFileSync('jitt_hub/worker.js','utf8').replace('export default','const worker ='),context);
 const row={route_id:7,response_json:{routeLogs:[{type:'SHIFT_AVAILABLE',occurredAt:'2026-12-28T07:15:00Z'},{type:'ROUTE_ASSIGNED',occurredAt:'2026-12-28T07:30:00Z'},{type:'SHIFT_AVAILABLE',occurredAt:'2026-12-27T07:15:00Z'}]}};const events=context.courier360RouteEvents([row,row],'2026-12-28');assert.equal(events.length,2);assert.equal(events[0].type,'SHIFT_AVAILABLE');assert.equal(events[0].routeId,'7');
});
