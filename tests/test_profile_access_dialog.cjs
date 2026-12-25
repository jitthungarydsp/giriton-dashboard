const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('playwright');
test('profile status is saved with confirmation and reflected in both indicators',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});try{
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  await page.setContent('<dialog id="c360-profile-dialog"><header><h2 id="c360-profile-dialog-title"></h2></header><div id="c360-profile-data"></div></dialog>');
  await page.addStyleTag({content:fs.readFileSync('jitt_hub/courier360.css','utf8')});
  await page.evaluate(()=>{window.$=s=>document.querySelector(s);window.esc=v=>String(v??'');window.hubSuperCoordinator=false;window.confirm=()=>true;
   window.courier360State={payload:{courier:{id:'7644',name:'Minta'},periodStart:'2026-12-01'}};window.c360Portrait=()=>'';window.c360LoadPortrait=()=>{};window.c360Date=v=>v;window.calls=[];
   window.api=async(_path,opt)=>{if(!opt)return {profile:{courier_id:'7644',courier_name:'Minta',hub_profile_active:true},canEditTaxStatus:true};const b=JSON.parse(opt.body);window.calls.push(b);return {active:b.active}};});
  const src=fs.readFileSync('jitt_hub/courier360.js','utf8');await page.addScriptTag({content:src.slice(src.indexOf('const c360ProfileGroups ='),src.indexOf('async function c360UploadPortrait('))+src.slice(src.indexOf('async function openCourierProfile()'),src.indexOf('const c360SearchText'))});
  await page.evaluate(()=>openCourierProfile());
  assert.equal(await page.locator('[data-profile-badge]').innerText(),'Aktív');
  await page.locator('select[name=active]').selectOption('false');await page.getByRole('button',{name:'Állapot mentése'}).click();
  await page.getByText('A profil inaktív, a PWA-hozzáférés tiltva.').waitFor();
  assert.equal(await page.locator('[data-profile-badge]').innerText(),'Inaktív');
  assert.equal(await page.locator('[data-profile-access]').innerText(),'PWA-hozzáférés letiltva');
  assert.deepEqual(await page.evaluate(()=>window.calls[0]),{action:'profile_active',courier:'7644',active:false,expectedActive:true});
  await page.locator('select[name=active]').selectOption('true');await page.getByRole('button',{name:'Állapot mentése'}).click();
  await page.getByText('A profil aktív.',{exact:true}).waitFor();assert.equal(await page.locator('[data-profile-badge]').innerText(),'Aktív');
 }finally{await browser.close()}
});
