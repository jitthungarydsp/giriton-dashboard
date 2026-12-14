const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const runtime = process.env.HUB_PLAYWRIGHT_RUNTIME || path.join(require('node:os').homedir(),
  '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

test('Vehicle parameters open one editor per plate and save the three route fees', async () => {
  const {chromium} = require(runtime);
  const browser = await chromium.launch({channel:'chrome', headless:true});
  try {
    const page = await browser.newPage({viewport:{width:900,height:820}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const cells = '<td>Széles oszlop</td>'.repeat(18);
    await page.setContent('<button id="open">Paraméterek</button><main class="monthly-finance-board">' +
      '<div class="table-wrap monthly-finance-route-scroll" tabindex="0"><table class="attendance-table">' +
      ('<tr>' + cells + '</tr>').repeat(50) + '</table></div></main>');
    await page.addStyleTag({path:'jitt_hub/courier360-dashboard.css'});
    await page.addScriptTag({content:fs.readFileSync('jitt_hub/finance-parameters.js','utf8')});
    await page.evaluate(() => {
      window.saved = [];
      window.reloads = 0;
      const rows = ['normal','express','regional'].map(route_type => ({
        vehicle_plate:'AIHT643', route_type, valid_from:'2026-11-01', valid_to:null,
        updated_at:'2026-11-04T12:00:00Z', base_amount_huf:9500, vehicle_fee_huf:6000, is_active:true,
      }));
      rows.push({...rows[0], valid_from:'2026-10-01', base_amount_huf:8000});
      createFinanceParameters(document.querySelector('#open'), {
        api: async (url, options) => {
          if (options?.method === 'POST') {
            window.saved.push({url, data:JSON.parse(options.body)});
            return {ok:true};
          }
          if (url.includes('plate=')) return {vehicle_class:'L1', fridge_type:'active', fridge_capacity_l:330};
          return {tables:[{key:'vehicle', label:'Rendszámonkénti alapdíjak', rows}]};
        },
        esc: String, onSave: async () => { window.reloads++; },
      });
    });
    const scroll = page.locator('.monthly-finance-route-scroll');
    assert(await scroll.evaluate(el => el.scrollWidth > el.clientWidth && el.scrollHeight > el.clientHeight));
    await scroll.focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.querySelector('.monthly-finance-route-scroll').scrollLeft > 0);

    await page.getByRole('button',{name:'Paraméterek'}).click();
    const edit = page.getByRole('button',{name:'Szerkesztés'});
    await edit.waitFor();
    assert.equal(await edit.count(), 1);
    await edit.click();
    const car = page.getByRole('dialog',{name:'AIHT643 · Autó és túradíjak'});
    await page.waitForFunction(() => document.querySelector('[name=fridge_capacity_l]').value === '330');
    assert.equal(await car.getByLabel('Autóosztály').inputValue(), 'L1');
    assert.equal(await car.getByLabel('Hűtőtípus').inputValue(), 'active');

    const version = car.getByLabel('Érvényes ettől');
    await version.selectOption('2026-10-01');
    assert.equal(await car.getByLabel('City alapdíj').inputValue(), '8000');
    await version.selectOption('2026-11-01');
    const city = car.getByRole('row').filter({hasText:'City'});
    await city.getByLabel('City alapdíj').fill('10000');
    assert.equal((await city.locator('output').innerText()).replace(/\s/g,''), '4000Ft');
    await city.getByLabel('City autóhasználati díj').fill('10500');
    assert.equal(await city.getByLabel('City autóhasználati díj').evaluate(el => el.validity.valid), false);
    await city.getByLabel('City autóhasználati díj').fill('5000');
    await car.getByLabel('Hűtőtípus').selectOption('passive');
    await car.getByRole('button',{name:'Autó mentése'}).click();
    await page.waitForFunction(() => window.reloads === 1);
    const [saved] = await page.evaluate(() => window.saved);
    assert.equal(saved.url, '/api/hub/invoice/parameters/vehicles');
    assert.equal(saved.data.fridge_type, 'passive');
    assert.equal(saved.data.fridge_capacity_l, 330);
    assert.deepEqual(saved.data.rates.map(row => row.route_type), ['normal','regional','express']);
    assert.equal(saved.data.rates[0].vehicle_fee_huf, 5000);
    assert.equal(saved.data.rates[0].expected_updated_at, '2026-11-04T12:00:00Z');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('Vehicle table separates and sorts route fees numerically with missing values last', async () => {
  const {chromium}=require(runtime),browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage();await page.setContent('<button id="open">Paraméterek</button>');
    await page.addScriptTag({content:fs.readFileSync('jitt_hub/finance-parameters.js','utf8')});
    await page.evaluate(()=>{
      const rows=[
        {vehicle_plate:'AAA',route_type:'normal',base_amount_huf:10000},
        {vehicle_plate:'BBB',route_type:'normal',base_amount_huf:9500},
        {vehicle_plate:'BBB',route_type:'regional',base_amount_huf:11500},
        {vehicle_plate:'CCC',route_type:'express',base_amount_huf:6350},
      ].map(row=>({...row,valid_from:'2026-11-01',is_active:true}));
      createFinanceParameters(document.querySelector('#open'),{api:async()=>({tables:[{key:'vehicle',label:'Autók',rows}]}),esc:String,onSave:async()=>{}});
    });
    await page.locator('#open').click();const dialog=page.locator('.finance-parameters-dialog').first();
    await dialog.locator('[data-vehicle-sort="normal"]').click();
    assert.deepEqual(await dialog.locator('tbody tr td:first-child').allTextContents(),['BBB','AAA','CCC']);
    const first=dialog.locator('tbody tr').first();assert.match(await first.locator('td').nth(3).textContent(),/11\s*500/);
    await dialog.locator('[data-vehicle-sort="normal"]').click();
    assert.deepEqual(await dialog.locator('tbody tr td:first-child').allTextContents(),['AAA','BBB','CCC']);
    await dialog.locator('[data-vehicle-sort="express"]').click();
    assert.deepEqual(await dialog.locator('tbody tr td:first-child').allTextContents(),['CCC','AAA','BBB']);
  }finally{await browser.close();}
});
