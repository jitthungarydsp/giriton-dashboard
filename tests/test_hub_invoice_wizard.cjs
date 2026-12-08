const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const runtime = path.join(require('node:os').homedir(),
  '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const playwright = fs.existsSync(runtime) ? runtime : (() => {
  try { return require.resolve('playwright'); } catch { return null; }
})();

test('Hub opens the November workbook wizard and saves the working copy', {skip:!playwright}, async () => {
  const { chromium } = require(playwright);
  const browser = await chromium.launch({channel:'chrome',headless:true});
  const root = path.resolve(__dirname,'../jitt_hub');
  try {
    for (const width of [1440,390]) {
      const page = await browser.newPage({viewport:{width,height:900}});
      await page.clock.install({time:new Date('2026-12-08T10:00:00Z')});
      page.setDefaultTimeout(5000);
      let upload,working=null;
      await page.route('https://hub.test/**',async route=>{
        const request=route.request(), url=new URL(request.url());
        const reply=json=>route.fulfill({json});
        if(url.pathname==='/api/me')return reply({user:{role:'admin',username:'admin'}});
        if(url.pathname==='/api/admin/pwa-invoice/raw/excel'){
          const form=request.postDataBuffer().toString();
          assert.match(request.headers()['content-type'],/^multipart\/form-data; boundary=/);
          assert.match(form,/2026-11/);
          const id=form.match(/name="request_id"\r\n\r\n([^\r\n]+)/)[1];
          upload={id,session_id:'raw-42',source_file_name:'November.xlsx',status:'saved',sheet_count:1,raw_row_count:5};
          return reply({ok:true,upload});
        }
        if(url.pathname==='/api/admin/pwa-invoice/raw')return reply({items:upload?[upload]:[],hasMore:false});
        if(url.pathname==='/api/admin/pwa-invoice/working'){
          if(request.method()==='POST'){
            assert.equal(request.postDataJSON().source_id,upload.id);
            working={id:'working-42',session_id:'work-42',source_session_id:'raw-42',source_upload_id:upload.id,
              source_file_name:upload.source_file_name,sheets:[{name:'Túrák'}],sheet_count:1,raw_row_count:5};
          }
          return reply({ok:true,working});
        }
        if(url.pathname.startsWith('/api/'))return reply({couriers:[],cases:[],days:{}});
        const file=path.join(root,url.pathname==='/'?'index.html':url.pathname);
        return fs.existsSync(file)&&fs.statSync(file).isFile()?route.fulfill({path:file}):route.fulfill({status:404});
      });
      await page.goto('https://hub.test/');
      await page.getByRole('button',{name:'Futárlista és adatlapok'}).click();
      await page.getByRole('button',{name:'Új elszámolás feltöltése'}).click();
      const wizard=page.getByRole('dialog',{name:'Új elszámolás feltöltése'});
      assert.equal(await wizard.getByLabel('Elszámolási hónap').inputValue(),'2026-11');
      await wizard.getByRole('button',{name:'Tovább',exact:true}).click();
      await wizard.locator('#invoice-raw-files:enabled').setInputFiles({
        name:'November.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from('fixture'),
      });
      await wizard.getByRole('button',{name:'Excel fájlok feltöltése'}).click();
      await wizard.locator('input[data-invoice-check]:enabled').check();
      await wizard.getByRole('button',{name:'Tovább – előszoba'}).click();
      await wizard.getByRole('heading',{name:'A hónap aktív munkapéldánya'}).waitFor();
      await wizard.getByRole('button',{name:'Túrák'}).waitFor();
      assert.equal(await wizard.evaluate(element=>element.scrollWidth<=element.clientWidth),true);
      await wizard.getByRole('button',{name:'Bezárás'}).click();
      await page.close();
    }
  }finally{await browser.close();}
});
