const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const runtime=path.join(require('node:os').homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
test('Hub isolated workbook upload and shared parameter editor',async()=>{
 const {chromium}=require(runtime);
 const browser=await chromium.launch({channel:'chrome',headless:true});
 const root=path.resolve('jitt_hub');
 try{
  for(const width of [1440,390]){
   const page=await browser.newPage({viewport:{width,height:900}});
   const errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   page.setDefaultTimeout(7000);
   let uploaded=false,saved=false,rated=false;
   const rate={id:'11111111-1111-4111-8111-111111111111',vehicle_plate:'ABC123',vehicle_band:'kifli',route_type:'normal',
    base_amount_huf:9500,vehicle_fee_huf:6000,valid_from:'2026-11-01',valid_to:null,is_active:true,
    priority:100,note:null,updated_at:'2026-12-11T00:00:00Z'};
   await page.route('https://hub.test/**',async route=>{
    const request=route.request(),url=new URL(request.url());
    const reply=json=>route.fulfill({json});
    if(url.pathname==='/api/me')return reply({user:{role:'admin',username:'admin'}});
    if(url.pathname==='/api/monthly-financial-overview')return reply({rows:Array.from({length:29},(_,i)=>({courierId:String(5000+Math.floor(i/2)),courierName:'Teszt Futár '+i,source:i%2?'Excel':'API',completed:20,total:20,types:[{label:i%2?'Normál':'City',completed:20,total:20}],items:i%2?[]:[{label:'Forrástétel',amount:0}],adjustments:[{type:'bonus',category:'bonus',amount:1000,note:'Körbónusz teszt',day:'2026-11-02'},{type:'malus',category:'malus',amount:200,note:'Körmalusz teszt',day:'2026-11-03'},{type:'correction_income',category:'correction_income',amount:300,note:'Jóváírás teszt',day:'2026-11-02'},{type:'correction_deduction',category:'correction_deduction',amount:50,note:'Levonás teszt',day:'2026-11-02'}],baseFeeHuf:i===0?95001:95000,vehicleUsageFeeHuf:60000,netBaseFeeHuf:35000,delayBonusHuf:3000,complianceBonusHuf:3000,customerRatingBonusHuf:rated?1500:1000,tipHuf:6000,bonus:1000,malus:200,correctionIncomeHuf:300,correctionDeductionHuf:50,deviceFeeHuf:uploaded?450:300,otherEffectHuf:250,atmEffectHuf:0,extraBonusHuf:0,activeAdvanceHuf:0,usageDetails:{vehicle:[{label:'ABC123',quantity:2,unit:'túra',amount:-60000}],device:[{label:'Mobiltelefon',quantity:1,unit:'nap',amount:uploaded?-450:-300}],counts:{orders:300,routes:20,normal:20,highlighted:0,expressNormal:0,expressHighlighted:0}},finalAmountHuf:48000})),excelSessionId:uploaded?'HUB_2026_11_123456':null,excelFileName:'November.xlsx',warnings:[]});
    if(url.pathname==='/api/hub/invoice/finance/excel'){
     const form=request.postDataBuffer().toString();
     assert.match(request.headers()['content-type'],/^multipart\/form-data; boundary=/);
     assert.match(form,/2026-11/);
     assert.match(form,/courier_overrides/);
     assert.match(form,/5836/);
     uploaded=true;
     return reply({month:'2026-11',count:1818,session_id:'HUB_2026_11_123456',warnings:[]});
    }
    if(url.pathname==='/api/hub/invoice/customer-rating/excel'){
     rated=true;
     return reply({month:'2026-11',count:1});
    }
    if(url.pathname==='/api/hub/invoice/parameters'){
     if(request.method()==='POST'){
      const payload=request.postDataJSON();
      assert.equal(payload.table,'vehicle');
      assert.equal(payload.values.base_amount_huf,9800);
      assert.equal(payload.expected_updated_at,rate.updated_at);
      saved=true;
      return reply({ok:true});
     }
     return reply({tables:[{key:'vehicle',label:'Járműkategóriás alapdíjak',rows:[rate]}]});
    }
    if(url.pathname.startsWith('/api/'))return reply({couriers:[],cases:[],days:{}});
    const file=path.join(root,url.pathname==='/'?'index.html':url.pathname);
    return fs.existsSync(file)&&fs.statSync(file).isFile()?route.fulfill({path:file}):route.fulfill({status:404});
   });
   await page.goto('https://hub.test/');
   await page.getByRole('button',{name:'Havi pénzügyi összesítő',exact:true}).click();
   await page.locator('[name="financial-month"]').fill('2026-11');
   await page.locator('[name="financial-month"]').dispatchEvent('change');
   await page.locator('[data-financial-view="couriers"]').click();
   await page.locator('[name="financial-source"]').selectOption('both');
   await page.waitForFunction(()=>document.querySelectorAll('.financial-total-source').length>0&&document.querySelectorAll('[data-financial-couriers] > tr').length===29);
   const table=page.locator('table[aria-label="Havi futárösszesítők"]');
   assert.equal(await table.locator('tr.financial-source-mismatch').count(),3);
   assert.equal(await table.locator('td.financial-value-mismatch').count(),2);
   assert.equal(await table.locator('tr.financial-source-mismatch').filter({has:page.locator('[data-financial-courier-id="5001"]')}).count(),0);
   assert.match(await table.locator('tr.financial-source-mismatch').filter({has:page.locator('[data-financial-courier-id="5014"]')}).getAttribute('title'),/Hiányzó Excel/);
   const baseHeader=table.locator('thead button').filter({hasText:'Összes alapdíj'});
   await baseHeader.click();
   await baseHeader.press('Alt+ArrowRight');
   assert.equal(await table.locator('td.financial-value-mismatch').count(),2);
   assert.match(await table.locator('td.financial-value-mismatch').first().textContent(),/95/);
   assert.equal(await table.locator('tr').filter({has:page.locator('[data-financial-courier-id="5014"]')}).locator('[data-financial-excel-cards]').count(),0);
   await table.locator('[data-financial-excel-cards="5000"]').click();
   const cards=page.locator('.hub-excel-finance-dialog');
   await cards.locator('[data-excel-finance-card="vehicle_fee"] summary').click();
   await cards.locator('[data-excel-finance-card="device_fee"] summary').click();
   assert.match(await cards.locator('[data-excel-finance-card="vehicle_fee"]').textContent(),/ABC123/);
   assert.match(await cards.locator('[data-excel-finance-card="vehicle_fee"]').textContent(),/2 túra/);
   assert.match(await cards.locator('[data-excel-finance-card="device_fee"]').textContent(),/1 nap/);
   await cards.locator('[data-excel-finance-card="bonus"] summary').click();
   await cards.locator('[data-excel-finance-card="malus"] summary').click();
   await cards.locator('[data-excel-finance-card="correction_income"] summary').click();
   assert.match(await cards.locator('[data-excel-finance-card="bonus"]').textContent(),/Körbónusz teszt/);
   assert.match(await cards.locator('[data-excel-finance-card="malus"]').textContent(),/Körmalusz teszt/);
   assert.match(await cards.locator('[data-excel-finance-card="correction_income"]').textContent(),/Jóváírás teszt/);
   assert.equal(await cards.locator('.hub-excel-finance-warning').count(),0);

   assert.match(await cards.locator('[data-excel-finance-card="loyalty_bonus"] summary').textContent(),/Nincs feltöltött adat/);
   assert.match(await cards.locator('[data-excel-finance-card="routes"] summary').textContent(),/20/);
   assert(await cards.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   await page.screenshot({path:require('node:os').tmpdir()+'/hub-excel-finance-cards-'+width+'.png'});
   await cards.locator('[data-excel-cards-close]').click();
   assert(await table.locator('thead').evaluate(el=>el.offsetHeight<210));
   assert(await table.evaluate(el=>el.parentElement.scrollHeight<=el.parentElement.clientHeight+1));
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await table.evaluate(el=>window.scrollTo(0,el.getBoundingClientRect().top+scrollY+180));
   await page.waitForTimeout(100);
   assert(await table.locator('thead').evaluate(el=>Math.abs(el.getBoundingClientRect().top)<3));
   await page.evaluate(()=>window.scrollTo(0,0));
   await page.locator('[data-finance-excel-open]').click();
   const dialog=page.locator('[data-rating-dialog]');
   await dialog.locator('[name="month"]').fill('2026-11');
   await dialog.locator('[name="excel_file"]').setInputFiles({name:'November.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from('fixture')});
   await dialog.locator('[name="courier_matching"]').fill('Pardi Ottó=5836');
   await dialog.getByRole('button',{name:'Feltöltés',exact:true}).click();
   await page.waitForFunction(()=>document.querySelector('[data-rating-dialog] [role="status"]').textContent.includes('1818'));
   assert(uploaded);
   assert.equal(await page.locator('[name="financial-source"]').inputValue(),'excel');
   await dialog.locator('[data-rating-close]').click();
   await table.locator('[data-financial-excel-cards="5000"]').click();
   assert.match(await cards.locator('[data-excel-finance-card="device_fee"] summary').textContent(),/-450/);
   await cards.locator('[data-excel-cards-close]').click();
   await page.locator('[data-rating-open]').click();
   await dialog.locator('[name="month"]').fill('2026-11');
   await dialog.locator('[name="excel_file"]').setInputFiles({name:'Ratings.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from('fixture')});
   await dialog.getByRole('button',{name:'Feltöltés',exact:true}).click();
   await page.waitForFunction(()=>document.querySelector('[data-rating-dialog] [role="status"]').textContent.includes('1 sor mentve'));
   await dialog.locator('[data-rating-close]').click();
   await table.locator('[data-financial-excel-cards="5000"]').click();
   assert(rated);
   assert.match(await cards.locator('[data-excel-finance-card="customer_rating"] summary').textContent(),/1.?500/);

   await page.locator('[name="financial-source"]').selectOption('api');
   assert.equal(await page.locator('.hub-excel-finance-dialog').evaluate(el=>el.open),false);
   await page.waitForTimeout(100);
   assert.equal(await table.locator('[data-financial-excel-cards]').count(),0);
   assert.equal(await table.locator('tr.financial-source-mismatch').count(),0);
   await page.locator('[data-finance-parameters]').click();
   const settings=page.locator('.finance-parameters-dialog');
   await settings.getByRole('button',{name:'Szerkesztés',exact:true}).waitFor();
   assert.match(await settings.locator('tbody').textContent(),/ABC123/);
   assert.match(await settings.locator('tbody').textContent(),/3500 Ft marad/);
   await settings.locator('[data-plate-search]').fill('unknown');
   assert.equal(await settings.getByRole('button',{name:'Szerkesztés',exact:true}).count(),0);
   await settings.locator('[data-plate-search]').fill('abc-123');
   await settings.getByRole('button',{name:'Szerkesztés',exact:true}).click();
   await settings.locator('[name="base_amount_huf"]').fill('9800');
   await settings.getByRole('button',{name:'Mentés a közös paramétertáblába'}).click();
   await page.waitForFunction(()=>document.querySelector('.finance-parameters-dialog [role="status"]').textContent.includes('mentve'));
   assert(saved);
   assert.deepEqual(errors,[]);
   await page.close();
  }
 }finally{await browser.close();}
});
