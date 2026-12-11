const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),{spawnSync}=require('node:child_process');
test('PWA settlement menu shares card markup, details, styling and read-only quality lookup',async()=>{
 const financial={available:true,month:'2026-11',totalPayableHuf:9500,cards:[
  {key:'base',label:'Alapdíj',tone:'income',amountHuf:10000,items:[{key:'a',label:'ABC123',amountHuf:10000,quantity:2,unit:'túra',unitAmountHuf:5000,note:'Mentett részlet'}]},
  {key:'vehicle_fee',label:'Autóhasználati díj',tone:'deduction',amountHuf:-1000,items:[{key:'v',label:'ABC123',amountHuf:-1000,quantity:2,unit:'túra'}]},
  {key:'orders',label:'Rendelés',tone:'info',amountHuf:20,amountKind:'count',items:[]},
  {key:'delay_bonus',label:'Késedelmi díj',amountHuf:500,items:[]},
  {key:'payable',label:'Fizetendő',tone:'total',amountHuf:9500,items:[]}]};
 const renderer=fs.readFileSync('pwa/settlement-preview.js','utf8'),app=fs.readFileSync('pwa/app.js','utf8');
 const ctx={Intl,state:{workflowMonth:'2026-11',workflow:{financialBreakdown:financial,complaints:{settlement:[]},viewerReadOnly:true,viewingAs:{courierId:'7644'}}},hasOpenComplaint:()=>false,escapeHtml:String,
  renderFinancialSnapshotRestore:()=>'',renderFinancialCardActions:()=>'',financialEditableRows:()=>'',previewCourierValue:()=>'',complaintList:()=>''};
 vm.createContext(ctx);vm.runInContext(renderer,ctx);vm.runInContext(app.slice(app.indexOf('function renderFinancialBreakdown('),app.indexOf('function financialEditorPayload(')),ctx);
 const pwa=ctx.renderFinancialBreakdown(false,false,false);
 const python=spawnSync('python',['-c',`import sys,types,json
from pathlib import Path
p=types.ModuleType('resources');p.__path__=[str(Path('resources').resolve())];sys.modules['resources']=p
from resources.hub_settlement_preview import build_settlement_preview
print(build_settlement_preview(json.load(sys.stdin),'2026-11','7644','00000000-0000-0000-0000-000000000001'))`],{input:JSON.stringify(financial),encoding:'utf8',env:{...process.env,PYTHONUTF8:'1'},maxBuffer:2*1024*1024});assert.equal(python.status,0,python.stderr);
 const {chromium}=require(path.join(require('node:os').homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'));const browser=await chromium.launch({channel:'chrome',headless:true});try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),requests=[];
  await page.route('https://hub.test/',route=>route.fulfill({contentType:'text/html',body:'<iframe style="width:100%;height:1600px" sandbox="allow-scripts allow-same-origin"></iframe>'}));
  await page.route('**/api/courier360-settlement-quality?**',route=>{requests.push(route.request());return route.fulfill({contentType:'application/json',body:JSON.stringify({groups:[{label:'Címkésések',count:1,rows:[{date:'2026-11-02',label:'Túra #1',note:'5 perc'}]}]})});});
  await page.goto('https://hub.test/');await page.locator('iframe').evaluate((frame,html)=>{frame.srcdoc=html},python.stdout);
  const frame=page.frameLocator('iframe');await frame.locator('.financial-card-grid').waitFor();
  for(const selector of ['.financial-total-card','.financial-card-grid']){
   const actual=await frame.locator(selector).innerHTML();const expected=await page.evaluate(({html,selector})=>{const template=document.createElement('template');template.innerHTML=html;return template.content.querySelector(selector).innerHTML;},{html:pwa,selector});assert.equal(actual,expected);
  }
  assert.match(await frame.locator('.financial-detail-list').first().textContent(),/ABC123/);
  assert.equal(await frame.getByRole('button',{name:'✓ Elfogadom az összeget',exact:true}).isDisabled(),true);
  await frame.locator('[data-quality-card="delay_bonus"] summary').click();await frame.getByText('Címkésések · 1 db').waitFor();
  assert.equal(requests.length,1);assert.equal(requests[0].method(),'GET');assert.match(requests[0].url(),/courierId=7644/);
  await page.screenshot({path:path.join(require('node:os').tmpdir(),'hub-pwa-settlement-preview.png'),fullPage:true});
  await page.setViewportSize({width:390,height:900});assert.equal(await frame.locator('body').evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 }finally{await browser.close();}
});
