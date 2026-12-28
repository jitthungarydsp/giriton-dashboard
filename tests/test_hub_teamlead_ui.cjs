const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('playwright');
test('teamlead operational views and database filters hide financial data',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});try{
  const page=await browser.newPage();await page.setContent(`<form id="database-form"><select name="source"></select></form><select id="database-metric"><option value="count">Count</option><option value="tip_huf">Tip</option></select><div class="data-center-categories"></div><div class="data-center-search"><p class="data-center-hint"></p></div><div data-teamlead-operational="daily"><input data-teamlead-search><div data-teamlead-content></div></div><div data-teamlead-operational="couriers"><input data-teamlead-search><div data-teamlead-content></div></div>`);
  await page.evaluate(()=>{window.esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');window.api=async()=>({roster:{rows:[{courier_id:12,courier_name:'Teszt Futár',hub_profile_active:true}]},shifts:{rows:[]},absences:{rows:[]}});window.openAttendanceCourier=()=>{};});
  const source=fs.readFileSync('jitt_hub/database-search.js','utf8');await page.addScriptTag({content:source.slice(0,source.indexOf('function billingoError'))+source.slice(source.indexOf('function configureDatabaseAccess'),source.indexOf('function databaseMode'))});
  await page.evaluate(()=>configureDatabaseAccess(true));
  const options=await page.locator('#database-form option').evaluateAll(nodes=>nodes.map(n=>n.value));
  assert.ok(options.includes('routes'));assert.ok(!options.includes('atm'));assert.ok(!options.includes('complaints'));assert.ok(!options.includes('mp_events'));
  assert.equal(await page.locator('#database-metric option[value=tip_huf]').isDisabled(),true);
  await page.addScriptTag({content:fs.readFileSync('jitt_hub/teamlead-operational.js','utf8')});await page.evaluate(()=>openTeamleadOperational());
  await page.getByText('Teszt Futár').waitFor();assert.match(await page.locator('[data-teamlead-operational=daily]').innerText(),/Hub–MűszakPro eltérések/);
 }finally{await browser.close()}
});
test('teamlead menu allows calculator without exposing settlement menus',()=>{
 const html=fs.readFileSync('jitt_hub/index.html','utf8');
 const lists=[...html.matchAll(/window\.hubTeamLead\?\[([^\]]+)\]:\['attendance','reki'\]/g)].map(match=>match[1].split(',').map(s=>s.trim().replaceAll("'",'')));
 const menu=lists.filter(list=>list.includes('jobs'));
 assert.equal(menu.length,2);
 for(const list of menu){assert.ok(list.includes('calculator'));for(const forbidden of ['finance','monthly-finance','process','invoice-templates'])assert.ok(!list.includes(forbidden));}
});
