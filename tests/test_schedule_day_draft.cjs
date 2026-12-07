const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const runtime = path.join(require('node:os').homedir(),
  '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const playwright = fs.existsSync(runtime) ? runtime : (()=>{try{return require.resolve('playwright');}catch{return null;}})();

test('weekly and monthly views open the same day draft without saving changes', {skip:!playwright}, async () => {
  const {chromium} = require(playwright);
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
      await page.clock.install({time:new Date('2026-12-03T08:30:00Z')});
      page.setDefaultTimeout(4500);
      const writes = [], reads = [], errors = [], submitted = [];
      let monthRefreshes=0;
      let manualConfirmed=false;
      let standaloneNote=false;
      let failMonthRefresh=false;
      let hubJobFallback=false;
      page.on('pageerror',error=>errors.push(error.message));
      await page.route('https://hub.test/**',async route=>{
        const request = route.request(), url = new URL(request.url());
        const reply = (json,status=200) => route.fulfill({status,json});
        const hubRefreshPath='/api/schedule-month-brief/hub-refresh';
        if(request.method()!=='GET'&&url.pathname!==hubRefreshPath)writes.push(request.method()+' '+url.pathname);
        if(url.pathname==='/api/me')return reply({user:{role:'admin',email:'test@example.test'}});
        if(url.pathname==='/api/courier-attendance')return reply({date:'2026-12-03',couriers:[]});
        if(url.pathname==='/api/courier-reki'){
          assert.equal(url.searchParams.get('month'),'2026-12');
          return reply({cases:[],excel:[],couriers:[],signals:[]});
        }
        if(url.pathname==='/api/vehicle-calendar')return reply({days:{
          '2026-12-03':{assigned:[{plate:'TEST123',warehouses:['BUD1']}],unassigned:['TEST456'],missingWarehouses:[]},
          '2026-12-04':{assigned:[{plate:'TEST456',warehouses:['BUD2']}],unassigned:[],missingWarehouses:[]},
        }});
        if(url.pathname==='/api/schedule-week')return reply({days:{},warehouse:'BUD2',daySummary:{},capacity:{}});
        if(url.pathname===hubRefreshPath&&hubJobFallback){
          const requestId='jitt-hub-2026-12-test';
          if(request.method()==='POST')return reply({hubRefresh:{requestId,status:'queued'}},202);
          assert.equal(url.searchParams.get('requestId'),requestId);
          return reply({hubRefresh:{requestId,status:'completed',conclusion:'success'}});
        }
        if(url.pathname==='/api/schedule-month-brief'||url.pathname===hubRefreshPath){
          if(url.pathname===hubRefreshPath)assert.equal(request.method(),'POST');
          if(url.searchParams.get('refresh')==='1'||url.pathname===hubRefreshPath){
            monthRefreshes++;
            if(failMonthRefresh)return reply({error:'Fixture unavailable'},502);
          }
          return reply({generatedAt:monthRefreshes?'2026-12-03T08:32:00Z':'2026-12-03T08:30:00Z',
            hubLiveAt:url.pathname===hubRefreshPath?'2026-12-03T08:32:00Z':undefined,
            sourceUpdatedAt:{hubBookings:url.pathname===hubRefreshPath?'2026-12-03T08:32:00Z':'2026-12-03T08:25:00Z',
              muszakproBookings:'2026-12-03T08:27:00Z'},
            warehouses:{BUD1:[{date,free:[{time:'06:00',slots:1}],differences:[
            {name:'Teszt Anna',courierId:'123',source:'MűszakPro',time:'06:00',hubShifts:[]},
            {name:'Teszt Béla',courierId:'456',source:'MűszakPro',time:'07:00',boxOnly:true,
              hubShifts:[{warehouse:'BUD2',time:'11:15'}]},
            {name:'Teszt Tartalékos',courierId:'777',source:'MűszakPro',time:'08:30',standby:true,standbyOnly:true},
          ]}],BUD2:[]}});
        }
        if(url.pathname==='/api/schedule-booking-attempts'){
          assert.equal(url.searchParams.get('date'),date);
          assert.equal(url.searchParams.get('warehouse'),'BUD1');
          const anna=url.searchParams.get('courier')==='123';
          assert.equal(url.searchParams.get('time'),anna?'06:00':'07:00');
          return reply({attempts:anna?[{source:'Kifli Hub',at:'2026-12-03T08:25:00Z',
            message:'A futárazonosító nincs a DSP névsorában.'}]:[],
            relatedAttempts:anna?[]:[{time:'08:15',source:'Kifli Hub',message:'Műszakátfedés.'}],partial:false});
        }
        if(url.pathname==='/api/schedule-booking-preview'){
          const courierId=url.searchParams.get('courier_id');
          return reply({date,courierId,name:courierId==='123'?'Teszt Anna':'Teszt Béla',items:[
            {time:'06:00',warehouse:'BUD1',templateId:'25',shiftKey:'BUD1@06:00@25',state:'hub'},
            ...(courierId==='123'?[{time:'18:00',warehouse:'BUD2',templateId:'26',shiftKey:'BUD2@18:00@26',state:'hub'}]:[]),
          ]});
        }
        if(url.pathname==='/api/daily-tasks')return reply({date,generatedAt:'2026-12-03T08:30:00Z',
          operationalMonth:url.searchParams.get('operationalMonth'),settlementMonth:url.searchParams.get('settlementMonth')||'2026-10',
          roster:{rows:[{courier_id:123,courier_name:'Teszt Anna'},{courier_id:456,courier_name:'Teszt Béla'}]},
          workflows:{rows:[{courier_id:123,period_start:'2026-11-01',dashboard_status_label:'Elszámolás elfogadásra vár'}]},
          settlement:{rows:[{id:'settlement-a',courier_id:123,status:'open',document_type:'settlement',document_month:'2026-11-01'}]},
          quality:{rows:manualConfirmed?[]:[{id:standaloneNote?'signal:note:51':'quality-a',kind:standaloneNote?'note':undefined,
            courier_id:123,courier_name:'Teszt Anna',topic:'uncleanedTimeWindowLate',status:'open',
            message:'Autót kellett cserélnem a túra közben.',affected_items:[{date:'2026-11-29',routeId:'1623474'}]}]},
          advances:{rows:[{courier_id:123,courier_name:'Teszt Anna',status:'requested',start_date:'2026-12-01',requested_amount_huf:15000}]},
          shifts:{rows:[
          {courier_id:123,courier_name:'Teszt Anna',warehouse_code:'BUD1',muszakpro_shift_start_time:'06:00:00',hubPlaceAvailable:true},
          {courier_id:456,courier_name:'Teszt Béla',warehouse_code:'BUD1',muszakpro_shift_start_time:'07:00:00',hubPlaceAvailable:false},
        ]}});
        if(url.pathname==='/api/hub-quality'){
          const action=request.postDataJSON();
          assert.equal(action.id,standaloneNote?'signal:note:51':'quality-a');
          if(action.operation==='confirm-google'){
            manualConfirmed=true;
            return reply({ok:true,item:{id:'quality-a',status:'forwarded',forwarded_at:'2026-12-07T10:00:00Z'}});
          }
          if(action.operation==='draft')return reply({formPayload:{category:'Túra alatti késés',route_id:'1623474',
            license_plate:'',description:'Autót kellett cserélnem a túra közben.'},categories:['Túra alatti késés','Jármű']});
          if(action.operation==='approve'){
            assert.equal(action.data.route_id,'1623474');
            assert.match(action.data.description,/Autót kellett cserélnem/);
            return reply({ok:true,state:'queued'});
          }
          assert.equal(action.operation,'reply');
          assert.equal(action.data.message,'Ellenőriztük az autócserét.');
          return reply({ok:true,item:{admin_response:action.data.message}});
        }
        if(url.pathname==='/api/jobs'&&request.method()==='POST'){
          submitted.push(request.postDataJSON());
          return reply({accepted:true,run:{id:'77',url:'https://github.com/jitthungarydsp/giriton-dashboard/actions/runs/77',status:'queued'}},202);
        }
        if(url.pathname==='/api/jobs'&&url.searchParams.get('run')==='77'){
          return reply({run:{id:'77',url:'https://github.com/jitthungarydsp/giriton-dashboard/actions/runs/77',
            status:'completed',conclusion:'failure',entries:[{date,courierId:'456',state:'retry'}],
            issues:[{date,courierId:'456',warehouse:'BUD1',time:'06:00',message:'A Hub nem igazolta vissza a foglalást.'}]}});
        }
        if(url.pathname==='/api/schedule-day-draft'){
          const warehouse=url.searchParams.get('warehouse'), selectedDay=url.searchParams.get('date');
          reads.push([selectedDay,warehouse]);
          return reply({date:selectedDay,warehouse,hubSource:'live',slots:slots.map(slot=>({...slot,date:selectedDay})),
            differences:[{name:'Teszt Béla',courierId:'456',source:'MűszakPro',time:'07:00',boxOnly:true,available:false},
              {name:'Teszt Anna',courierId:'123',source:'Hub',time:'18:00',available:false}],
            muszakpro:[{start:'10:30',people:[{name:'Teszt Béla',boxOnly:true}]},
              {start:'12:00',people:[{name:'Teszt Cecília'}]}],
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
      const month=page.locator('#schedule-month-brief');
      const refresh=month.getByRole('button',{name:'Frissítés',exact:true});
      const freshness=month.locator('#schedule-month-brief-sources');
      await open.waitFor();
      await month.getByText('BUD2 · 11:15',{exact:true}).waitFor();
      await month.getByText('Nincs aznapi Hub-műszak').waitFor();
      const standbyRow=month.locator('.schedule-brief-differences li').filter({hasText:'Teszt Tartalékos'});
      await standbyRow.getByText('MűszakPro · Tartalékos').waitFor();
      assert.equal(await standbyRow.locator('[data-courier-day-booking],[data-schedule-quick-cart]').count(),0);
      const filters=month.getByRole('group',{name:'Havi beosztás szűrése'});
      const freeFilter=filters.getByRole('button',{name:'Szabad kezdések 1'});
      const standbyFilter=filters.getByRole('button',{name:'Tartalékos 1',exact:true});
      const allFilter=filters.getByRole('button',{name:'Összes 4'});
      const differencesRows=month.locator('.schedule-brief-differences li');
      const freeSlots=month.locator('.schedule-brief-slots li');
      await freeFilter.click();
      assert.equal(await freeFilter.getAttribute('aria-pressed'),'true');
      assert.equal(await differencesRows.count(),0);
      await standbyFilter.click();
      assert.equal(await freeFilter.getAttribute('aria-pressed'),'true');
      assert.equal(await standbyFilter.getAttribute('aria-pressed'),'true');
      assert.equal(await freeSlots.count(),1);
      assert.equal(await differencesRows.count(),1);
      assert.equal(await standbyRow.isVisible(),true);
      await freeFilter.click();
      assert.equal(await freeSlots.count(),0);
      assert.equal(await standbyFilter.getAttribute('aria-pressed'),'true');
      await standbyFilter.click();
      assert.equal(await allFilter.getAttribute('aria-pressed'),'true');
      await filters.getByRole('button',{name:'Csak Hub 0'}).click();
      await month.getByText('Nincs találat a kijelölt szűrők alapján.').waitFor();
      await allFilter.click();
      await filters.getByRole('button',{name:'Csak MűszakPro 2'}).click();
      await filters.getByRole('button',{name:'Hub-műszak nélkül 1'}).click();
      assert.equal(await differencesRows.count(),2);
      await allFilter.click();
      assert.match(await freshness.textContent(),/Összesítve.*09:30.*Hub-foglalások.*09:25.*MűszakPro foglalások.*09:27/);
      await month.getByRole('button',{name:'Teszt Anna',exact:true}).click();
      const shiftLog=page.locator('#schedule-booking-log');
      await shiftLog.getByText('A futárazonosító nincs a DSP névsorában.').waitFor();
      assert.equal(await shiftLog.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(14, 15, 25)');
      assert.equal(await shiftLog.getByText('A futárazonosító nincs a DSP névsorában.').evaluate(el=>getComputedStyle(el).color),'rgb(240, 240, 250)');
      assert.equal(await shiftLog.getByText('A futárazonosító nincs a DSP névsorában.').evaluate(el=>getComputedStyle(el).textAlign),'left');
      assert.equal(await shiftLog.locator('.c360-table-wrap').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
      await shiftLog.getByRole('button',{name:'Bezárás'}).click();
      await month.getByRole('button',{name:'Teszt Béla',exact:true}).click();
      await shiftLog.getByText('Ehhez a kezdéshez nincs naplózott foglalási próbálkozás.').waitFor();
      await shiftLog.getByText(/BOX-foglalás/).waitFor();
      await shiftLog.getByText('08:15',{exact:true}).waitFor();
      await shiftLog.getByRole('button',{name:'Bezárás'}).click();
      failMonthRefresh=true;
      await refresh.click();
      await month.getByRole('status').getByText(/A frissítés nem sikerült/).waitFor();
      assert.equal(await open.isVisible(),true);
      assert.match(await freshness.textContent(),/Összesítve.*09:30/);
      failMonthRefresh=false;
      await standbyFilter.click();
      await freeFilter.click();
      await refresh.click();
      await freshness.getByText(/Összesítve.*09:32/).waitFor();
      await month.getByRole('status').getByText(/közvetlenül a Hubból frissültek/).waitFor();
      assert.equal(monthRefreshes,2);
      assert.equal(await standbyFilter.getAttribute('aria-pressed'),'true');
      assert.equal(await freeFilter.getAttribute('aria-pressed'),'true');
      hubJobFallback=true;
      await refresh.click();
      await month.getByRole('status').getByText(/A Hub-szinkron ütemezve/).waitFor();
      await page.clock.fastForward(15001);
      await freshness.getByText(/Összesítve.*09:32/).waitFor();
      await page.waitForFunction(()=>!document.querySelector('#schedule-month-brief-refresh').disabled);
      assert.equal(monthRefreshes,3);
      assert.equal(await freeFilter.getAttribute('aria-pressed'),'true');
      hubJobFallback=false;
      await allFilter.click();
      await open.click();
      const zone=id=>editor.locator(`[data-draft-zone="${id}"]`);
      const target=id=>editor.locator(`[data-draft-target="${id}"]`);
      const person=id=>zone(id).getByRole('button',{name:'Teszt Anna',exact:true});
      await person('late').waitFor();
      const differences=editor.locator('#schedule-draft-differences');
      const search=editor.getByRole('searchbox',{name:'Keresés'});
      assert.equal(await differences.locator('li').count(),2);
      await search.fill('bela 456');
      assert.equal(await differences.locator('li').count(),1);
      await differences.getByRole('button',{name:'Teszt Béla',exact:true}).click();
      await shiftLog.getByText('Ehhez a kezdéshez nincs naplózott foglalási próbálkozás.').waitFor();
      await shiftLog.getByRole('button',{name:'Bezárás'}).click();
      await search.fill('18:00');
      assert.equal(await differences.getByRole('button',{name:'Teszt Anna',exact:true}).count(),1);
      await search.fill('anna');
      assert.equal(await zone('closed').isVisible(),false);
      await person('late').click();
      assert.equal(await zone('closed').isVisible(),true);
      await person('late').click();
      await search.clear();
      const overlay=editor.getByRole('checkbox',{name:'MűszakPro-foglalások'});
      assert.equal(await overlay.isChecked(),false);
      assert.equal(await zone('near').getByText('Teszt Béla · BOX').isVisible(),false);
      await overlay.check();
      assert.equal(await zone('near').getByText('Teszt Béla · BOX').isVisible(),true);
      assert.equal(await editor.getByText('Teszt Cecília').isVisible(),true);
      assert.equal(await zone('near').locator('[draggable=true]').count(),0);
      assert.match(await editor.locator('#schedule-draft-source').textContent(),/Élő Hub/);
      await overlay.uncheck();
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
      await editor.getByRole('button',{name:'Bezárás'}).click();
      const single=page.locator('#schedule-target-booking');
      assert.equal(await month.getByRole('img',{name:'Van szabad hely a Hubban',exact:true}).count(),1);
      assert.equal(await month.getByRole('img',{name:'Nincs szabad hely a Hubban',exact:true}).count(),1);
      await month.getByRole('button',{name:'Teszt Anna · 06:00 kosárba'}).click();
      await month.getByRole('button',{name:'Foglalási kosár · 1'}).waitFor();
      await month.getByRole('button',{name:'Teszt Béla napi foglalása'}).click();
      await single.getByText('06:00 · BUD1').waitFor();
      await single.getByRole('button',{name:'Kosárba',exact:true}).click();
      await month.getByRole('button',{name:'Foglalási kosár · 2'}).click();
      const cart=page.locator('#schedule-booking-cart');
      assert.equal(await cart.getByRole('heading',{name:/Teszt (Anna|Béla)/}).count(),2);
      assert.equal(await cart.getByText('18:00 · BUD2').count(),0);
      assert.equal(await cart.getByText('Kosárban',{exact:true}).count(),2);
      assert.deepEqual(writes,[]);
      await cart.getByRole('button',{name:'Eltávolítás'}).first().click();
      assert.equal(await cart.getByRole('heading',{name:/Teszt (Anna|Béla)/}).count(),1);
      assert.deepEqual(writes,[]);
      await cart.getByRole('button',{name:'Kosár jóváhagyása és beküldése'}).click();
      await cart.getByText(/A kosár beküldve/).waitFor();
      await cart.locator('#schedule-cart-results').getByText(/Folyamatban/).waitFor();
      assert.deepEqual(writes,['POST /api/jobs']);
      assert.deepEqual(submitted,[{job:'pwa-auto-booking',scope:'courier-cart',inputs:{
        entries:[{work_date:date,courier_id:'456',shift_keys:'BUD1@06:00@25'}],
      }}]);
      await cart.getByRole('button',{name:'Bezárás'}).click();
      assert.equal(await month.getByRole('button',{name:'Teszt Béla · Folyamatban'}).isDisabled(),true);
      await page.clock.fastForward(4100);
      await month.getByRole('button',{name:'Teszt Béla · Újrafoglalás'}).waitFor({timeout:8000});
      assert.equal(await month.getByRole('button',{name:'Teszt Béla · Újrafoglalás'}).isEnabled(),true);
      await month.getByText('A Hub nem igazolta vissza a foglalást.',{exact:false}).waitFor();
      await month.getByRole('button',{name:'Foglalási kosár · 0'}).click();
      await cart.locator('#schedule-cart-results').getByText(/Újrafoglalás/).waitFor();
      await cart.getByRole('button',{name:'Bezárás'}).click();
      const beforeAutoRefresh=monthRefreshes;
      const autoRefresh=page.waitForResponse(response=>{
        const url=new URL(response.url());
        return url.pathname==='/api/schedule-month-brief'&&url.searchParams.get('refresh')==='1';
      });
      await page.clock.fastForward(61000);
      await autoRefresh;
      assert.equal(monthRefreshes,beforeAutoRefresh+1);
      await month.getByRole('button',{name:'Megértettem'}).click();
      await page.locator('#daily-task-dock').click();
      const daily=page.locator('#daily-task-float');
      const roster=daily.getByRole('table',{name:'Futárok nyitott ügyei'});
      await roster.waitFor();
      assert.equal(await daily.getByLabel('Operatív hónap').inputValue(),'2026-12');
      assert.equal(await daily.getByLabel('Elszámolási hónap').inputValue(),'2026-10');
      const monthChange = page.waitForRequest(request => {
        const url=new URL(request.url());
        return url.pathname==='/api/daily-tasks'&&url.searchParams.get('settlementMonth')==='2026-09'&&url.searchParams.get('operationalMonth')==='2026-12';
      });
      await daily.getByLabel('Elszámolási hónap').fill('2026-09');
      await monthChange;
      await roster.waitFor();
      await daily.getByRole('button',{name:'Utolsó session'}).click();
      await page.waitForFunction(()=>document.querySelector('#daily-task-settlement-month').value==='2026-10');
      const operationalChange = page.waitForRequest(request => {
        const url=new URL(request.url());
        return url.pathname==='/api/daily-tasks'&&url.searchParams.get('operationalMonth')==='2026-11'&&!url.searchParams.has('settlementMonth');
      });
      await daily.getByLabel('Operatív hónap').fill('2026-11');
      await operationalChange;
      await roster.waitFor();
      const annaRow=roster.locator('[data-daily-roster-toggle="123"]').locator('xpath=../..');
      assert.equal(await annaRow.locator('[data-status="open"]').count(),4);
      assert.equal(await annaRow.locator('td').first().textContent(),'');
      for (const column of ['workflows','settlement','quality','advances']) {
        const header=roster.locator(`[data-daily-sort="${column}"]`);
        await header.click();
        assert.equal(await header.locator('..').getAttribute('aria-sort'),'ascending');
        assert.match(await roster.locator('[data-daily-roster-toggle]').first().textContent(),/Béla/);
        await header.click();
        assert.equal(await header.locator('..').getAttribute('aria-sort'),'descending');
        assert.match(await roster.locator('[data-daily-roster-toggle]').first().textContent(),/Anna/);
      }
      await roster.locator('[data-daily-roster-toggle="123"]').click();
      const details=roster.locator('#daily-roster-courier-123');
      assert.match(await details.textContent(),/Elszámolás elfogadásra vár/);
      assert.match(await details.textContent(),/Túra #1623474/);
      assert.match(await details.textContent(),/Autót kellett cserélnem/);
      await details.getByRole('button',{name:'Reklamáció megnyitása',exact:true}).last().click();
      const complaint=page.locator('#reki-dialog');
      await complaint.getByRole('button',{name:'Továbbítás Google-űrlapon'}).click();
      assert.equal(await complaint.getByLabel('Route ID / Cargo ID').inputValue(),'1623474');
      await page.evaluate(()=>{
        document.querySelector('[data-reki-google-result]').addEventListener('click',event=>event.preventDefault());
      });
      await complaint.getByRole('button',{name:'Előtöltött űrlap megnyitása'}).click();
      const googleForm=new URL(await complaint.getByRole('link',{name:'Előtöltött Google-űrlap'}).getAttribute('href'));
      assert.equal(googleForm.origin,'https://docs.google.com');
      assert.equal(googleForm.searchParams.get('entry.584723978'),'1623474');
      assert.match(googleForm.searchParams.get('entry.1757898114'),/Autót kellett cserélnem/);
      await complaint.getByLabel('Válasz a futárnak').fill('Ellenőriztük az autócserét.');
      await complaint.getByRole('button',{name:'Válasz mentése'}).click();
      await complaint.getByText('A válasz mentve.').waitFor();
      await complaint.getByRole('button',{name:'Robotos továbbítás előkészítése'}).click();
      await complaint.getByRole('button',{name:'Továbbítás a Google-űrlap robotnak'}).click();
      await complaint.getByText('A robot átvette a reklamációt.').waitFor();
      await complaint.getByRole('button',{name:'Ablak bezárása'}).click();
      standaloneNote=width===390;
      if(standaloneNote){
        await daily.locator('#daily-task-refresh').click();
        await details.getByText('Szöveges jelzés',{exact:true}).waitFor();
      }
      await details.getByRole('button',{name:'Reklamáció megnyitása',exact:true}).last().click();
      await complaint.getByRole('checkbox',{name:'A Google-űrlap visszaigazolta a beküldést.'}).check();
      await complaint.getByRole('button',{name:'Beküldés rögzítése'}).click();
      await complaint.getByText('A reklamáció továbbítottként rögzítve.').waitFor();
      await complaint.getByRole('button',{name:'Ablak bezárása'}).click();
      await annaRow.locator('td').nth(2).locator('[data-status="clear"]').waitFor();
      assert.match(await details.textContent(),/Előlegigény elbírálásra vár/);
      await roster.locator('[data-daily-sort="name"]').click();
      assert.equal(await details.isVisible(),true);
      await daily.getByRole('button',{name:/Hub–MűszakPro eltérések/}).click();
      await daily.getByRole('img',{name:'Van szabad hely a Hubban',exact:true}).waitFor();
      assert.equal(await daily.getByRole('img',{name:'Nincs szabad hely a Hubban',exact:true}).count(),1);
      await daily.getByRole('button',{name:'Teszt Anna · 06:00 kosárba'}).click();
      await daily.getByRole('button',{name:'Foglalási kosár · 1'}).click();
      await cart.getByRole('heading',{name:/Teszt Anna/}).waitFor();
      await cart.getByRole('button',{name:'Eltávolítás'}).click();
      await cart.getByRole('button',{name:'Bezárás'}).click();
      await daily.getByRole('button',{name:'Összecsukás'}).click();
      const week=page.locator('#schedule-board'), selectedDay='2026-12-05';
      await week.locator(`[data-date="${selectedDay}"]`).click();
      await week.locator('[data-warehouse="BUD1"]').click();
      await week.getByRole('button',{name:'Nap szerkesztése'}).click();
      await person('early').waitFor();
      assert.deepEqual(reads.at(-1),[selectedDay,'BUD1']);
      assert.equal(await editor.locator('.schedule-draft-slot').count(),slots.length);
      await editor.getByRole('button',{name:'Bezárás'}).click();
      await week.locator('[data-warehouse="BUD2"]').click();
      await week.getByRole('button',{name:'Nap szerkesztése'}).click();
      await person('early').waitFor();
      assert.deepEqual(reads.at(-1),[selectedDay,'BUD2']);
      await editor.getByRole('button',{name:'Bezárás'}).click();
      const nav=page.locator('.nav');
      const courierBoard=nav.getByRole('button',{name:'Futár 360°',exact:true});
      await courierBoard.click();
      const views=page.getByRole('group',{name:'Futár 360° nézetek'});
      await page.getByRole('heading',{name:/Mai jelenlét/}).waitFor();
      await views.getByRole('button',{name:'Futárreklamációk'}).click();
      await page.locator('#reki-list .empty').waitFor();
      assert.equal(await page.locator('#courier360-reki-month').inputValue(),'2026-12');
      assert.equal(await page.locator('.attendance-tools').isVisible(),false);
      await views.getByRole('button',{name:'Beosztás'}).click();
      await week.waitFor();
      assert.equal(await month.isVisible(),false);
      assert.equal(await page.locator('#page-title').textContent(),'Futár 360°');
      await views.getByRole('button',{name:'Napi autók'}).click();
      const carDetails=page.locator('#car360-calendar-day');
      await carDetails.getByRole('button',{name:/TEST123/}).waitFor();
      assert.equal(await page.locator('#car360-day').inputValue(),'2026-12-03');
      assert.equal(await page.locator('.car360-calendar-scroll').isVisible(),false);
      await page.locator('#car360-day').fill('2026-12-04');
      await carDetails.getByRole('button',{name:/TEST456.*BUD2/}).waitFor();
      assert.equal(await courierBoard.getAttribute('aria-current'),'page');
      await nav.getByRole('button',{name:'360 Car',exact:true}).click();
      await page.locator('.car360-calendar-scroll').waitFor();
      assert.equal(await views.isVisible(),false);
      assert.deepEqual(writes,['POST /api/jobs','POST /api/hub-quality','POST /api/hub-quality','POST /api/hub-quality','POST /api/hub-quality']);
      assert.deepEqual(errors,[]);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
