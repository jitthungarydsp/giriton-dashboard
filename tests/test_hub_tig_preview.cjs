const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),{spawnSync}=require('node:child_process');
const tig={available:true,month:'2026-11',documentReference:'NOV-7644',finalTotalHuf:457474,
 buyer:{label:'Vevő',name:'JITT Hungary',taxNumber:'12345678',address:'Budapest',periodLabel:'2026.11.01 – 2026.11.30',performanceDate:'2026-11-30',paymentDueDate:'2026-12-19'},
 seller:{label:'Eladó',name:'Teszt Futár',address:'Teszt utca 1.',taxNumber:'87654321'},
 cashDocumentMeta:{performanceDate:'2026-12-11',paymentDueDate:'2026-12-11'},
 rows:[{key:'service',label:'Szolgáltatási díj',netHuf:447474,vatHuf:0,vatLabel:'AAM',grossHuf:447474},
 {key:'tip',label:'Borravaló',netHuf:10000,vatHuf:0,vatLabel:'TAM',grossHuf:10000,note:'</script><img src=x onerror="window.attacked=true">'},
 {key:'cash_service',label:'Készpénzes teljesítés',netHuf:20000,vatHuf:0,vatLabel:'TAM',grossHuf:20000},
 {key:'cash_deduction',label:'Nem jelenhet meg',grossHuf:-20000}]};
test('Courier PWA and Hub use identical TIG markup and isolated PWA styling',async()=>{
 const renderer=fs.readFileSync('pwa/tig-preview.js','utf8'),ctx={Intl};vm.createContext(ctx);vm.runInContext(renderer,ctx);
 const app=fs.readFileSync('pwa/app.js','utf8');
 const state={workflowMonth:'2026-11'};Object.assign(ctx,{state,workflowTigDownloadUrl:()=>'/download.pdf'});
 vm.runInContext(app.slice(app.indexOf('function renderTigBreakdown('),app.indexOf('function isExtraWorkflow()')),ctx);
 const options={month:'2026-11',downloadUrl:'/download.pdf'};
 assert.equal(ctx.renderTigBreakdown(tig,options),ctx.JittTigPreview.render(tig,options));
 const python=spawnSync('python',['-c',`import importlib.util,json,sys
s=importlib.util.spec_from_file_location('preview','resources/hub_tig_preview.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
print(m.build_tig_preview(json.load(sys.stdin),'2026-11','7644','snapshot-1'))`],{input:JSON.stringify(tig),encoding:'utf8',env:{...process.env,PYTHONUTF8:'1'},maxBuffer:2*1024*1024});
 assert.equal(python.status,0,python.stderr);
 const {chromium}=require(path.join(require('node:os').homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'));
 const browser=await chromium.launch({channel:'chrome',headless:true});try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}});await page.setContent('<style>body{background:#0e0f19;color:white}iframe{width:100%;height:1300px;border:0}</style><iframe title="TIG" sandbox="allow-scripts allow-same-origin allow-downloads"></iframe>');
  await page.locator('iframe').evaluate((frame,html)=>{frame.srcdoc=html},python.stdout);
  const frame=page.frameLocator('iframe');await frame.locator('.tig-total-card').waitFor();
  const actual=await frame.locator('#tig-preview-content').innerHTML();
  const expected=await page.evaluate(html=>{const template=document.createElement('template');template.innerHTML=html;return template.innerHTML;},ctx.JittTigPreview.render(tig,{month:'2026-11',downloadUrl:'/api/courier360-tig.pdf?courierId=7644&month=2026-11&snapshotId=snapshot-1'}));
  assert.equal(actual,expected);
  assert.equal(await frame.locator('.tig-cash-invoice').count(),1);assert.equal(await frame.locator('.tig-row').filter({hasText:'Nem jelenhet meg'}).count(),0);
  assert.equal(await frame.locator('img').count(),0);
  assert.equal(await frame.locator('.tig-total-card strong').evaluate(el=>getComputedStyle(el).fontSize),'31px');
  assert.equal(await frame.locator('.tig-buyer-card').first().evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(249, 250, 248)');
  await page.screenshot({path:path.join(require('node:os').tmpdir(),'hub-shared-tig-preview.png'),fullPage:true});
  await page.setViewportSize({width:390,height:900});assert.equal(await frame.locator('body').evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 }finally{await browser.close();}
});
