const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const runtime = path.join(require('node:os').homedir(),
  '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

test('the day draft enforces rest, shares its benches and makes no writes', {skip:!fs.existsSync(runtime)}, async () => {
  const {chromium} = require(runtime);
  const browser = await chromium.launch({channel:'chrome',headless:true});
  const root = path.join(__dirname,'..','jitt_hub');
  const date = '2026-12-04';
  const anna = {id:'id:123',name:'Teszt Anna'};
  const slot = (id,start,end,people=[]) => ({id,date,start,end,name:'Műszak',capacity:1,accepts:true,people});
  const slots = [slot('early','06:00','10:00',[anna]),slot('near','10:30','13:30'),
    slot('late','13:00','16:00',[anna]),slot('evening','18:00','21:00'),slot('night','19:00','23:45'),
    {...slot('closed','20:00','23:00'),accepts:false}];
  try {
    for (const width of [1280,390]) {
      const page = await browser.newPage({viewport:{width,height:800}});
      await page.clock.setFixedTime(new Date('2026-12-03T08:30:00Z'));
      page.setDefaultTimeout(4500);
      const writes = [], reads = [], errors = [];
      page.on('pageerror',error=>errors.push(error.message));
      await page.route('https://hub.test/**',async route=>{
        const request = route.request(), url = new URL(request.url());
        const reply = (json,status=200) => route.fulfill({status,json});
        if(request.method()!=='GET')writes.push(request.method()+' '+url.pathname);
        if(url.pathname==='/api/me')return reply({user:{role:'admin',email:'test@example.test'}});
        if(url.pathname==='/api/schedule-week')return reply({days:{},warehouse:'BUD2',daySummary:{},capacity:{}});
        if(url.pathname==='/api/schedule-month-brief')
          return reply({warehouses:{BUD1:[{date,free:[],differences:[]}],BUD2:[]}});
        if(url.pathname==='/api/schedule-day-draft'){
          const warehouse=url.searchParams.get('warehouse');
          reads.push([url.searchParams.get('date'),warehouse]);
          return reply({date,warehouse,slots,
            fixed:[{date:'2026-12-05',start:'00:30',end:'02:00',warehouse:'BUD2',people:[anna.id]}]});
        }
        if(url.pathname.startsWith('/api/'))return reply({error:'Mock data unavailable'},503);
        const file=path.join(root,url.pathname==='/'?'index.html':url.pathname);
        return fs.existsSync(file)&&fs.statSync(file).isFile()?route.fulfill({path:file}):route.fulfill({status:404});
      });
      await page.goto('https://hub.test/');
      await page.locator('.nav').getByRole('button',{name:'Beosztás',exact:true}).click();
      const editor=page.locator('#schedule-day-draft');
      const open=page.locator(`[data-draft-date="${date}"][data-draft-warehouse="BUD1"]`);
      await open.click();
      const zone=id=>editor.locator(`[data-draft-zone="${id}"]`);
      const target=id=>editor.locator(`[data-draft-target="${id}"]`);
      const person=id=>zone(id).getByRole('button',{name:'Teszt Anna',exact:true});
      await person('late').waitFor();
      const freeOnly=editor.getByRole('checkbox',{name:/Csak szabad műszakok/});
      assert.match(await zone('near').textContent(),/1 szabad hely/);
      assert.match(await zone('closed').textContent(),/Nem foglalható/);
      await freeOnly.check();
      assert.equal(await editor.locator('.schedule-draft-slot:visible').count(),3);
      assert.equal(await zone('early').isVisible(),false);
      assert.equal(await zone('closed').isVisible(),false);
      await freeOnly.uncheck();
      await editor.getByLabel('Műszakok közötti pihenő (perc)').fill('60');
      await person('late').click();
      assert.equal(await zone('near').getAttribute('data-draft-valid'),'no');
      assert.equal(await zone('evening').getAttribute('data-draft-valid'),'yes');
      assert.equal(await zone('night').getAttribute('data-draft-valid'),'no');
      assert.match(await target('night').getAttribute('title'),/45 perc/);
      await target('near').evaluate(button=>button.click());
      assert.match(await editor.locator('[role=status]').textContent(),/30 perc/);
      assert.equal(await person('late').count(),1);
      if(width>600)await person('late').dragTo(target('evening'));
      else await target('evening').click();
      assert.equal(await person('evening').count(),1);
      assert.match(await zone('late').textContent(),/1 szabad hely/);
      assert.match(await zone('evening').textContent(),/Betelt/);
      await freeOnly.check();
      assert.equal(await zone('late').isVisible(),true);
      assert.equal(await zone('evening').isVisible(),false);
      await editor.getByRole('button',{name:'Mindenki a kispadra'}).click();
      assert.equal(await editor.locator('.schedule-draft-slot:visible').count(),5);
      assert.equal(await target('bench').count(),2);
      assert.deepEqual(await target('bench').allTextContents(),['Kispad · 2','Kispad · 2']);
      await editor.getByRole('button',{name:'Bezárás'}).click();
      await open.click();
      await person('late').waitFor();
      assert.equal(await person('evening').count(),0);
      assert.deepEqual(await target('bench').allTextContents(),['Kispad · 0','Kispad · 0']);
      assert.deepEqual(reads,[[date,'BUD1'],[date,'BUD1']]);
      assert.deepEqual(writes,[]);
      assert.deepEqual(errors,[]);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
