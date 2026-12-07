const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const c={URL,URLSearchParams,Request,Response,fetch,TextEncoder,TextDecoder,Intl,Date,AbortSignal,atob,console};vm.createContext(c);
vm.runInContext(fs.readFileSync(path.join(root,'jitt_hub/worker.js'),'utf8').replace('export default','const worker ='),c);
const now=new Date('2026-11-16T10:00:00Z'),date='2026-11-16';
const base={date,now,monitor:[{route_id:'42',status:'ON_ROUTE',fetched_at:'2026-11-16T09:59:00Z',courier_json:{plannedStartAt:'2026-11-16T05:00:00Z'}}],detail:[{route_id:'42',fetched_at:'2026-11-16T09:59:00Z',response_json:{routeId:'42',stops:[{sequence:1,state:'COMPLETED',address:'First'},{sequence:2,state:'PENDING',address:'Next'}]}}],bookings:[{work_date:date,slot_from:'12:00',active:false},{work_date:'2026-11-17',slot_from:'05:00',active:true}],attendance:[]};
(async()=>{
  let result=c.courier360BuildOperational(base);
  assert.equal(result.currentWorking,true);assert.equal(result.route.nextStop.address,'Next');assert.equal(result.nextShift.date,'2026-11-17');assert.equal(result.shifts.length,1);
  result=c.courier360BuildOperational({...base,now:new Date('2026-11-16T13:00:00Z')});assert.equal(result.currentWorking,null);assert.equal(result.route.nextStop,null);assert.equal(result.route.lastKnownNextStop.address,'Next');
  result=c.courier360BuildOperational({...base,detail:[{...base.detail[0],route_id:'41',response_json:{routeId:'41',stops:[{address:'Another route'}]}}]});assert.equal(result.route.id,'42');assert.equal(result.route.stops.length,0);assert.equal(result.route.nextStop,null);
  result=c.courier360BuildOperational({...base,detail:[{...base.detail[0],fetched_at:'2026-11-16T08:00:00Z'}]});assert.equal(result.route.active,true);assert.equal(result.route.nextStop,null);assert.equal(result.route.lastKnownNextStop.address,'Next');
  result=c.courier360BuildOperational({...base,monitor:[{...base.monitor[0],courier_json:{plannedStartAt:'2026-11-15T05:00:00Z'}}],detail:[]});assert.equal(result.route.active,false);
  result=c.courier360BuildOperational({...base,monitor:[],detail:[],attendance:[{updated_at:'2026-11-16T09:59:00Z',checkin_start:'04:30:00',checkin_end:'10:55:00'}]});assert.equal(result.currentWorking,false);
  assert.equal(c.budapestMidnightUtc('2026-07-01'),'2026-06-30T22:00:00.000Z');assert.equal(c.budapestMidnightUtc('2026-11-16'),'2026-11-15T23:00:00.000Z');
  assert.throws(()=>c.courier360Identity(new Request('https://test/api/courier360?courier=x')));
  result=c.courier360BuildOperational({date:'2026-11-30',now:new Date('2026-12-01T10:00:00Z'),
    statistics:[{work_date:'2026-11-30',route_id:1625068,warehouse_code:'BUD2',stops:4,returned_at:'2026-11-30T21:42:00Z',vehicle_plate:'AIGH120'}]});
  assert.equal(result.route.id,'1625068');
  assert.equal(result.route.warehouse,'BUD2');
  assert.equal(result.route.status,'RETURNED');
  assert.equal(result.route.totalStops,4);
  assert.equal(result.route.completedStops,null);
  assert.equal(result.route.active,false);
  const productionFetch=c.supabaseFetch;
  const authorize=c.requireDashboardUser;
  c.requireDashboardUser=async()=>({user:{role:'admin'}});
  c.supabaseFetch=async(_env,_schema,table)=>table==='hub_autobooking_failures'?
    [{muszakpro_shift_start:'05:30:00',hub_slot_from:'05:30:00',reason:'INVALID_SHIFT_STAFFING_REQUEST: Couriers are not on the roster of this DSP: [42]',run_at:'2026-11-16T08:00:00Z'},
      {muszakpro_shift_start:'10:30:00',hub_slot_from:'05:30:00',reason:'no_free_slot block',run_at:'2026-11-16T09:00:00Z'}]:[];
  const logResponse=await vm.runInContext('worker',c).fetch(new Request('https://test/api/schedule-booking-attempts?date=2026-11-16&warehouse=BUD1&courier=42&time=05:30'),{});
  const log=await logResponse.json();
  assert.equal(log.attempts.length,1);
  assert.match(log.attempts[0].message,/nincs a DSP névsorában/);
  assert.equal(log.relatedAttempts[0].time,'10:30');
  assert.match(log.relatedAttempts[0].message,/nincs szabad hely/);
  c.requireDashboardUser=authorize;
  const qualityCase=(id, message, affected, extra={})=>({id,courier_id:42,courier_name:'Teszt Futár',status:'open',
    topic:'uncleanedTimeWindowLate',message,affected_items:[affected],...extra});
  c.supabaseFetch=async(_env,_schema,table)=>({
    pwa_quality_complaints:[
      qualityCase('courier','Torlódás a címen',{courierWritten:true}),
      qualityCase('forwarded','Már elküldve',{courierWritten:true,routeId:'10'},{delivery:{state:'sent'}}),
      qualityCase('automatic','Nem mentesített címkésés ellenőrzése.',{date,routeId:'11'}),
      qualityCase('validated','A Hub naplója szerint autócserére vártak.',{date,routeId:'12'}),
      qualityCase('linked','Mentett szöveg',{signalKind:'note',signalId:'1',routeId:'13'}),
    ],
    pwa_quality_outreach_cases:['11','12'].map(reference=>({courier_id:42,work_date:date,topic:'uncleanedTimeWindowLate',reference})),
    pwa_courier_route_notes:[
      {id:1,courier_id:42,work_date:date,route_id:'13',note:'Friss futárszöveg'},
      {id:2,courier_id:42,work_date:date,route_id:'14',note:'Még nem rögzített túramegjegyzés'},
      {id:3,courier_id:42,work_date:date,route_id:'10',note:'Kapcsolt továbbított ügy'},
    ],
    courier_route_alerts:[{id:4,courier_id:42,created_at:'2026-11-16T10:00:00Z',status:'auto',message:'Automatikus jelzés'}],
    peopleforce_card_statuses:[],
  })[table];
  const quality=await c.dailyWrittenComplaints({},'2026-11');
  assert.deepEqual([...quality.map(row=>row.id)].sort(),['courier','linked','signal:note:2','validated']);
  assert.equal(quality.find(row=>row.id==='linked').message,'Friss futárszöveg');
  assert.equal(quality.find(row=>row.id==='validated').textSource,'hub');
  const originalFetch=c.fetch;
  const manualId='03ff00ef-3966-4258-98e6-0a1a026c5aaaa';
  let manualCase={id:manualId,status:'open'};
  let recorded=0;
  c.supabaseFetch=async()=>[manualCase];
  c.fetch=async(url,settings)=>{
    assert.match(url,/\/rpc\/pwa_manage_quality_complaint$/);
    const body=JSON.parse(settings.body);
    assert.equal(body.p_id,manualId);
    assert.equal(body.p_action,'forward');
    assert.equal(body.p_actor,'Teszt ügykezelő');
    manualCase={id:manualId,status:'forwarded',forwarded_at:'2026-12-07T10:00:00Z'};
    recorded++;
    return Response.json([manualCase]);
  };
  const manualEnv={SUPABASE_URL:'https://test',SUPABASE_READ_KEY:'fixture'};
  assert.equal((await c.confirmHubGoogleSubmission(manualEnv,manualId,'Teszt ügykezelő')).status,200);
  assert.equal((await c.confirmHubGoogleSubmission(manualEnv,manualId,'Teszt ügykezelő')).status,200);
  assert.equal(recorded,1);
  manualCase={id:manualId,status:'open',delivery:{state:'processing'}};
  assert.equal((await c.confirmHubGoogleSubmission(manualEnv,manualId,'Teszt ügykezelő')).status,409);
  assert.equal(recorded,1);
  const noteCaseId='b998c2a2-65bd-4840-9e03-bc587faa1234';
  let noteCase;
  c.crypto={randomUUID:()=>noteCaseId};
  c.supabaseFetch=async(_env,_schema,table)=>table==='pwa_courier_route_notes'
    ? [{id:51,courier_id:42,courier_name:'Teszt Futár',route_id:'13',work_date:date,note:'Túramegjegyzés'}] : [noteCase];
  c.fetch=async(url,settings)=>{
    if(url.endsWith('/rpc/pwa_find_quality_route_complaint'))return Response.json(noteCase?[noteCase]:[]);
    assert.match(url,/\/pwa_quality_complaints\?select=/);
    noteCase={...JSON.parse(settings.body),id:noteCaseId};
    assert.equal(noteCase.status,'forwarded');
    assert.equal(noteCase.affected_items[0].signalId,'51');
    assert.equal(noteCase.affected_items[0].routeId,'13');
    recorded++;
    return Response.json([noteCase]);
  };
  assert.equal((await c.confirmHubTourNote(manualEnv,'51','Teszt ügykezelő')).status,200);
  assert.equal((await c.confirmHubTourNote(manualEnv,'51','Teszt ügykezelő')).status,200);
  assert.equal(recorded,2);
  c.fetch=originalFetch;
  const attendanceSources=[];
  c.supabaseFetch=async(_env,_schema,table)=>{
    attendanceSources.push(table);
    if(table==='courier_hub_shift_bookings_raw')return [
      {courier_id:7814,courier_name:'Teszt Futár',warehouse_code:'BUD1',slot_from:'07:30:00',active:false},
      {courier_id:7814,courier_name:'Teszt Futár',warehouse_code:'BUD1',slot_from:'13:00:00',active:true},
      {courier_id:7890,courier_name:'Másik Futár',warehouse_code:'BUD2',slot_from:'06:00:00',active:true},
    ];
    if(table==='giriton_attendance_raw')return [
      {courier_name:'Másik Futár',checkin_start:'05:52:00',checkin_end:'09:45:00',fetched_at:'2026-11-16T09:55:00Z'},
      {courier_name:'Beosztás nélküli futár',checkin_start:'07:00:00',response_json:{courier_id:8888}},
    ];
    return [];
  };
  const attendance=await (await c.courierAttendanceData({},now)).json();
  assert.ok(!attendanceSources.includes('giriton_shifts_raw'));
  assert.equal(attendance.couriers.length,2);
  const afternoon=attendance.couriers.find(row=>row.courierId==='7814');
  assert.deepEqual(afternoon.shifts,[{start:'13:00',warehouse:'BUD1'}]);
  assert.equal(afternoon.status,'upcoming');
  const arrived=attendance.couriers.find(row=>row.courierId==='7890');
  assert.equal(arrived.status,'arrived');
  assert.equal(arrived.checkin,'05:52');
  assert.equal(arrived.checkout,'09:45');
  c.supabaseFetch=async(_env,_schema,table)=>{
    if(table==='courier_hub_shift_bookings_raw')throw new Error('Hub unavailable');
    return [];
  };
  assert.equal((await c.courierAttendanceData({},now)).status,502);
  c.supabaseFetch=productionFetch;
  const reads=[];
  c.supabaseFetch=async(_env,_schema,table,params)=>{reads.push([table,params]);return [];};
  const performanceRequest=new Request('https://test/api/courier360?courier=7644&date=2026-11-30&month=2026-10&operationalMonth=2026-11&scope=performance');
  const performance=await (await c.courier360Data(performanceRequest,{},new Date('2026-12-01T10:00:00Z'))).json();
  assert.equal(performance.performancePeriodStart,'2026-11-01');
  assert.match(reads.find(([table])=>table==='courier_hub_route_statistics')[1].and,/work_date.gte.2026-11-01,work_date.lt.2026-12-01/);
  assert.match(reads.find(([table])=>table==='courier_settlement_adjustment')[1].and,/effective_date.gte.2026-11-01,effective_date.lt.2026-12-01/);
  const noShow={date:'2026-11-22',evaluation:'NO_SHOW',plannedStart:'07:30:00',plannedEnd:'12:00:00'};
  c.supabaseFetch=async(env,_schema,table)=>{
    if(table==='courier_shift_overview_raw')return [{response_json:{warehouseId:2,noShowShifts:1,shifts:[noShow,noShow]}}];
    if(table==='raw_jitt_invoice_perf_couriers_daily')return [{work_date:noShow.date,did_not_come_count:1}];
    if(table==='pwa_quality_complaints'){
      assert.equal(env.SUPABASE_READ_KEY,'service');
      return [{id:'matched',topic:'noShow',status:'forwarded',affected_items:[{date:noShow.date}]},
        {id:'other-day',topic:'noShow',status:'open',affected_items:[{date:'2026-11-23'}]}];
    }
    return [];
  };
  const statistics=await (await c.courier360Statistics({SUPABASE_READ_KEY:'read',SUPABASE_SERVICE_ROLE_KEY:'service'},'6206','2026-11-01',now,true)).json();
  assert.equal(statistics.qualitySummary.noShowCount,1);
  assert.equal(statistics.qualitySummary.details.noShow.length,1);
  const noShowDetail=statistics.qualitySummary.details.noShow[0];
  assert.equal(noShowDetail.label,'07:30–12:00');
  assert.equal(noShowDetail.date,noShow.date);
  assert.deepEqual(noShowDetail.complaints.map(item=>item.id),['matched']);
  assert.equal(noShowDetail.complaints[0].status,'forwarded');
  c.supabaseFetch=async(_env,_schema,table,params)=>{
    if(table==='vw_admin_settlement_dashboard_fast'){
      assert.equal(params.invoice_payment_done,'eq.false');
      assert.equal(params.period_start,'eq.2026-11-01');
      return [{courier_id:123,period_start:'2026-11-01'},{courier_id:'456',period_start:'2026-11-01'}];
    }
    assert.equal(params.period_start,'eq.2026-11-01');
    return [{courier_id:'456',period_start:'2026-11-01'}];
  };
  assert.deepEqual(Array.from(await c.dailyOpenSettlements({},'2026-11-01')),[{courier_id:123,period_start:'2026-11-01'}]);
  c.supabaseFetch=async(_env,_schema,table,params)=>{
    if(table==='processing_run'){
      assert.match(params.order,/^finished_at.desc/);
      return [{session_id:'latest'}];
    }
    assert.equal(params.session_id,'eq.latest');
    return table==='mobile_settlement_period_config' ? [{period_start:'2026-10-01'}] : [];
  };
  assert.equal(await c.latestDailySettlementMonth({}),'2026-10');
  c.supabaseFetch=productionFetch;
  const worker=vm.runInContext('worker',c);
  const previewRequest=new Request('https://test/api/schedule-booking-preview?work_date=2026-12-17&courier_id=9996');
  assert.equal((await worker.fetch(previewRequest,{})).status,401);
  const originalDirectory=c.loadScheduleDirectory;
  const originalBoxBookings=c.loadBoxBookings;
  const courierEmail='courier@example.test';
  c.loadScheduleDirectory=async()=>null;
  c.loadBoxBookings=async()=>[{warehouse:'BUD2',shift_text:'BUD2_14:15',email:courierEmail,boxBooking:true}];
  c.supabaseFetch=async(_env,schema,table)=>{
    if(schema==='muszakpro'&&table==='bookings')return [
      {warehouse:'BUD1',shift_text:'05:30 – 10:00',email:courierEmail},
      {warehouse:'BUD1',shift_text:'06:00 – 10:30',courier_id:9996},
      {warehouse:'2.0',shift_text:'11:15 – 15:45',courier_id:9996},
      {warehouse:'BUD2',shift_text:'13:15 – 17:45',courier_id:9996,status:'cancelled'},
      {warehouse:'BUD2',shift_text:'15:45 – 20:15',email:courierEmail,courier_id:1234},
    ];
    if(table==='courier_master')return [{email:courierEmail,courier_name:'Teszt Futár'}];
    if(table==='courier_hub_shift_blocks_raw')return [{warehouse_code:'BUD1',slot_from:'05:30:00',shift_template_id:25,status:'OPEN',free_slots:1}];
    if(table==='courier_hub_shift_bookings_raw')return [{warehouse_code:'BUD1',slot_from:'06:00:00',active:true}];
    return [];
  };
  const preview=await (await c.scheduleBookingPreview(previewRequest,{})).json();
  assert.equal(preview.name,'Teszt Futár');
  assert.deepEqual(preview.items.map(({shiftKey,state})=>[shiftKey,state]),[
    ['BUD1@05:30@25','hub'],['BUD1@06:00@0','booked'],['BUD2@11:15@0','missing'],['BUD2@14:15@0','missing'],
  ]);
  c.loadBoxBookings=originalBoxBookings;
  const draftRequest=new Request('https://test/api/schedule-day-draft?date=2026-12-17&warehouse=BUD1');
  assert.equal((await worker.fetch(draftRequest,{})).status,401);
  const shift={id:25,work_date:'2026-12-17',warehouse_code:'BUD1',dsp_id:8,block_key:'morning',
    slot_from:'05:30:00',slot_to:'10:00:00',assigned:1,opened:2,free_slots:1,status:'OPEN'};
  const night={...shift,id:26,work_date:'2026-12-16',warehouse_code:'BUD2',block_key:'night',
    slot_from:'21:30:00',slot_to:'01:00:00'};
  c.supabaseFetch=async(_env,_schema,table)=>{
    if(table==='courier_hub_shift_blocks_raw')return [shift,night];
    if(table==='courier_hub_shift_bookings_raw')return [shift,night].map(row=>({...row,active:true,courier_id:9996,email:courierEmail}));
    if(table==='courier_master')return [{courier_id:9996,courier_name:'Teszt Futár'}];
    if(table==='bookings')return [
      {id:1,work_date:shift.work_date,warehouse:'BUD1',shift_text:'05:30 – 10:00',email:courierEmail},
      {id:2,work_date:shift.work_date,warehouse:'BUD1',shift_text:'05:30 – 10:00',courier_id:456,courier_name:'Teszt Béla'},
    ];
    return [];
  };
  c.loadBoxBookings=async()=>[];
  const dayDraft=await (await c.scheduleDayDraft(draftRequest,{})).json();
  c.loadBoxBookings=originalBoxBookings;
  assert.deepEqual(dayDraft.slots.map(({end,capacity,people})=>({end,capacity,people})),
    [{end:'10:00',capacity:2,people:[{id:'id:9996',name:'Teszt Futár'}]}]);
  assert.deepEqual(dayDraft.fixed,[{date:'2026-12-16',start:'21:30',end:'01:00',warehouse:'BUD2',people:['id:9996']}]);
  assert.deepEqual(dayDraft.differences,[{time:'05:30',name:'Teszt Béla',courierId:'456',source:'MűszakPro',uncertain:false,hubShifts:[],available:true}]);
  c.supabaseFetch=productionFetch;
  c.loadScheduleDirectory=originalDirectory;
  for(const endpoint of ['courier360','courier360-document'])assert.equal((await worker.fetch(new Request('https://test/api/'+endpoint),{})).status,401);
  const portraitUrl='https://test/api/courier360-portrait?courier=6959';
  const portrait=(origin='https://test',bytes=[255,216,255,1,255,217])=>new Request(portraitUrl,{
    method:'PUT',headers:{origin,'content-type':'image/jpeg'},body:new Uint8Array(bytes),
  });
  const storageEnv={SUPABASE_URL:'https://storage.example.test',SUPABASE_SERVICE_ROLE_KEY:'test'};
  assert.equal((await c.courier360Portrait(portrait(),storageEnv,{role:'coordinator'})).status,403);
  assert.equal((await c.courier360Portrait(portrait('https://other.example.test'),storageEnv,{role:'admin'})).status,403);
  assert.equal((await c.courier360Portrait(portrait('https://test',[1,2]),storageEnv,{role:'admin'})).status,400);
  const originalPortraitFetch=c.fetch;
  c.supabaseFetch=async(_env,_schema,table)=>{assert.equal(table,'courier_master');return [{courier_id:6959,email:'example@example.test'}]};
  c.fetch=async(url,options)=>{
    assert.match(url,/\/pwa-attachments\/hub-courier-portraits\/6959\.jpg$/);
    assert.equal(options.headers['x-upsert'],'true');
    return new Response(null,{status:200});
  };
  assert.equal((await c.courier360Portrait(portrait(),storageEnv,{role:'admin'})).status,200);
  const contact=await (await c.courier360Profile(new Request('https://test/api/courier360-profile?courier=6959'),storageEnv,{role:'admin'})).json();
  assert.equal(contact.profile.email,'example@example.test');
  assert.equal(contact.canUploadPortrait,true);
  c.fetch=originalPortraitFetch;
  assert.equal((await worker.fetch(new Request('https://test/api/courier-attendance/absences?month=2026-12'),{})).status,401);
  const monthReads=[];
  c.supabaseFetch=async(_env,_schema,table,params)=>{
    monthReads.push([table,params]);
    if(table==='pwa_today_worker_attendance')return [
      {work_date:'2026-12-01',courier_id:7644,courier_name:'Teszt Futár',attendance_status:'absent',warehouse:'BUD1',start_time:'07:00'},
      {work_date:'2026-12-02',courier_id:7644,courier_name:'Teszt Futár',attendance_status:'present'},
    ];
    if(table==='raw_jitt_invoice_perf_couriers_daily')return Array.from({length:params.offset===0?500:1},()=>(
      {work_date:'2026-12-01',courier_id:7644,warehouse_code:'BUD1',did_not_come_count:1}
    ));
    if(table==='courier_master')return [{courier_id:7644,courier_name:'Teszt Futár'}];
    return [
      {work_date:'2026-12-01',courier_name:'Teszt Futár',shift_text:'07:00 BUD1'},
      {work_date:'2026-12-31',courier_name:'Név szerinti futár',shift_text:'08:00 BUD2'},
    ];
  };
  const absenceMonth=await (await c.monthlyRecordedAbsences({},'2026-12')).json();
  assert.deepEqual(absenceMonth.rows.map(row=>[row.date,row.courier_id]),[['2026-12-31',''],['2026-12-01','7644']]);
  assert.equal(absenceMonth.rows[1].attendance[0].start,'07:00');
  assert.equal(absenceMonth.rows[1].hub.BUD1,1);
  assert.deepEqual(absenceMonth.rows[1].giriton,['07:00 BUD1']);
  assert.deepEqual(monthReads.filter(([table])=>table==='raw_jitt_invoice_perf_couriers_daily').map(([,params])=>params.offset),[0,500]);
  assert.ok(monthReads.slice(0,3).every(([,params])=>params.and==='(work_date.gte.2026-12-01,work_date.lt.2027-01-01)'));
  const savedFetch=c.fetch;
  const directoryRows=[
    {courier_id:10033,courier_name:'Első Futár',email:'id@example.test'},
    {courier_id:9996,courier_name:'Második Futár',email:'email@example.test'},
    {courier_id:1234,courier_name:'Eltérő Név',email:'ambiguous@example.test'},
    {courier_id:2345,courier_name:'Másik Név',email:'ambiguous@example.test'},
  ];
  c.fetch=async()=>assert.fail('The monthly schedule must not fetch a Sheet');
  const users=c.scheduleDirectoryIndex(directoryRows);
  assert.equal(c.scheduleDirectoryMatch(users,'10033','').name,'Első Futár');
  assert.equal(c.scheduleDirectoryMatch(users,'','email@example.test').id,'9996');
  assert.equal(c.scheduleDirectoryMatch(users,'','ambiguous@example.test'),null);
  const bookingDate='2026-12-17';
  const slot={work_date:bookingDate,dsp_id:8,warehouse_code:'BUD1',block_key:'a',slot_from:'06:30'};
  let boxEvents=[],reserveEvents=[];
  c.supabaseFetch=async(_env,schema,table,params)=>{
    if(table==='courier_master')return directoryRows;
    if(table==='events'){
      assert.equal(schema,'muszakpro');
      if(params.booking_code==='ilike.TF-*')return reserveEvents;
      assert.match(params.or,/details_text\.ilike\.\*BOX_BUD1_202612\*/);
      return boxEvents;
    }
    if(!params.and?.includes('work_date.gte.2026-12-15'))return [];
    if(table==='courier_hub_shift_blocks_raw')return [{...slot,id:'block-one',assigned:1,updated_at:'2026-12-03T08:20:00Z'}];
    if(table==='courier_hub_shift_bookings_raw')return [
      {...slot,courier_id:10033,active:true,updated_at:'2026-12-03T08:21:00Z'},
      {...slot,warehouse_code:'BUD2',block_key:'cross-warehouse',slot_from:'11:15',courier_id:9996,active:true},
      {...slot,block_key:'cancelled',slot_from:'13:15',courier_id:9996,active:false},
      {...slot,work_date:'2026-12-18',block_key:'next-day',slot_from:'13:30',courier_id:9996,active:true},
    ];
    if(table==='bookings')return [
      {id:'email-only',work_date:bookingDate,warehouse:'BUD1',shift_text:'10:30',email:'email@example.test',updated_at:'2026-12-03T08:24:00Z'},
      {id:'id-only',work_date:bookingDate,warehouse:'BUD1',shift_text:'12:00',courier_id:9996},
    ];
    return [];
  };
  const brief=await c.buildScheduleMonthBrief('2026-12',{});
  assert.equal(brief.sourceUpdatedAt.hubBookings,'2026-12-03T08:21:00.000Z');
  assert.equal(brief.sourceUpdatedAt.hubCapacity,'2026-12-03T08:20:00.000Z');
  assert.equal(brief.sourceUpdatedAt.muszakproBookings,'2026-12-03T08:24:00.000Z');
  assert.equal(JSON.stringify(brief.warehouses.BUD1[0].differences.map(row=>[row.time,row.name,row.source])),
    JSON.stringify([['06:30','Első Futár','Hub'],['10:30','Második Futár','MűszakPro'],['12:00','Második Futár','MűszakPro']]));
  assert.equal(brief.warehouses.BUD1[0].differences[0].hubShifts,undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(brief.warehouses.BUD1[0].differences[1].hubShifts)),
    [{warehouse:'BUD2',time:'11:15'}]);
  boxEvents=[
    ['2026.12.03. 09:00:00','operator@example.test','FOGLALÁS (BOX)',
      'Dátum: 2026-12-17, Műszak: BUD1_06:30, Raktár: BUD1, Box: BOX_BUD1_20261217_08 (Futár: id@example.test)'],
    ['2026.12.03. 09:00:00','operator@example.test','FOGLALÁS (BOX)',
      'Dátum: 2026-12-17, Műszak: BUD1_07:45, Raktár: BUD1, Box: BOX_BUD1_20261217_08 (Futár: id@example.test)'],
    ['2026.12.03. 10:00:00','operator@example.test','TÖRLÉS (BOX)',
      'Dátum: 2026-12-17, Műszak: BUD1_07:45, Raktár: BUD1, Box: BOX_BUD1_20261217_08 (Futár: id@example.test)'],
    ['2026.12.03. 11:00:00','operator@example.test','BOX RENDSZÁM CSERE',
      'Dátum: 2026-12-17, Műszak: BUD1_07:45, Raktár: BUD1, Box: BOX_BUD1_20261217_08 (Futár: id@example.test)'],
    ['2026.12.03. 09:00:00','operator@example.test','FOGLALÁS (BOX)',
      'Dátum: 2026-12-17, Műszak: BUD1_12:00, Raktár: BUD1, Box: BOX_BUD1_20261217_08 (Futár: id@example.test)'],
    ['2026.12.03. 13:00:00','operator@example.test','TÖRLÉS',
      'Dátum: 2026-12-17, Műszak: BUD1_12:00, Raktár: BUD1 (Proxy: id@example.test)'],
    ['2026.12.03. 14:00:00','operator@example.test','BOX BŐVÍTÉS (+MŰSZAK)',
      'Box: BOX_BUD1_20261217_08 | Futár: id@example.test | Hozzáadott: BUD1_13:30 | Új körök: 06:30 ➔ 13:30'],
  ].map(([timestamp_text,actor_email,action_type,details_text])=>({timestamp_text,actor_email,action_type,details_text,updated_at:'2026-12-03T13:00:00Z'}));
  const activeBox=await c.loadBoxBookings('2026-12');
  assert.equal(activeBox.length,2);
  assert.equal(activeBox[0].shift_text,'BUD1_06:30');
  const mergedBrief=await c.buildScheduleMonthBrief('2026-12',{});
  assert.equal(mergedBrief.boxLogAvailable,true);
  assert.deepEqual(Array.from(mergedBrief.warehouses.BUD1[0].differences,row=>row.time),['10:30','12:00','13:30']);
  assert.equal(mergedBrief.sourceUpdatedAt.muszakproBox,'2026-12-03T13:00:00Z');
  const standbyRequest=(code,time)=>({booking_code:code,action_type:'MŰSZAKKÉRELEM (TF BOX)',
    actor_email:'email@example.test',timestamp_text:'2026-12-03T08:30:00Z',
    details_text:`Dátum: 2026-12-17 (BUD1) | Kör: BUD1_${time} (TF)`});
  const cancelled=standbyRequest('TF-TEST2','16:00'),converted=standbyRequest('TF-TEST3','17:00');
  reserveEvents=[standbyRequest('TF-TEST1','14:30'),cancelled,
    {...cancelled,action_type:'TÖRLÉS (TF)',timestamp_text:'2026-12-03T09:30:00Z'},converted,
    {...converted,action_type:'FOGLALÁS',timestamp_text:'2026-12-03T09:30:00Z'}];
  const standbyBrief=await c.buildScheduleMonthBrief('2026-12',{});
  const standbyRows=standbyBrief.warehouses.BUD1[0].differences.filter(row=>row.standby);
  assert.equal(standbyRows.length,1);
  assert.equal(standbyRows[0].time,'14:30');
  assert.equal(standbyRows[0].courierId,'9996');
  assert.equal(standbyRows[0].standbyOnly,true);
  const liveCalls=[];
  c.fetch=async (value,options)=>{
    const url=new URL(value);
    if(url.hostname==='storage.example.test')return Response.json({
      headers:{Cookie:'expired-fixture'},backupHeaders:{Cookie:'valid-fixture'},
    });
    assert.equal(url.hostname,'courier-hub.kifli.hu');
    assert.equal(url.searchParams.get('dateFrom'),'2026-12-01');
    assert.equal(url.searchParams.get('dateTo'),'2026-12-31');
    const warehouse=url.pathname.includes('/warehouses/1/')?'BUD1':'BUD2';
    liveCalls.push([warehouse,options.headers.cookie]);
    if(options.headers.cookie==='expired-fixture')return new Response(null,{status:401});
    return Response.json(warehouse==='BUD1'?[{date:bookingDate,blockKey:'live',slotFrom:'08:15',opened:2,assigned:1,status:'OPEN',
      assignments:[{courierId:9996},{courierId:10033,active:false}]}]:[]);
  };
  const liveUrl='https://test/api/schedule-month-brief/hub-refresh?month=2026-12';
  const callLive=origin=>c.scheduleMonthHubRefresh(new Request(liveUrl,{
    method:'POST',headers:{origin,'content-type':'application/json'},body:'{}',
  }),storageEnv);
  assert.equal((await callLive('https://unrelated.test')).status,403);
  assert.equal(liveCalls.length,0);
  const liveResponse=await callLive('https://test');
  assert.equal(liveResponse.status,200);
  const liveBrief=await liveResponse.json();
  assert.equal(liveCalls.length,4);
  assert.equal(liveBrief.sourceUpdatedAt.hubBookings,liveBrief.hubLiveAt);
  assert.equal(liveBrief.sourceUpdatedAt.hubCapacity,liveBrief.hubLiveAt);
  assert.deepEqual(liveBrief.warehouses.BUD1[0].free,[{id:'live',time:'08:15',slots:1}]);
  assert.deepEqual(liveBrief.warehouses.BUD1[0].differences.filter(row=>row.source==='Hub').map(row=>row.courierId),['9996']);
  assert.equal(liveBrief.warehouses.BUD2.length,0);
  const readBrief=c.buildScheduleMonthBrief;
  const nameVersion=vm.runInContext('scheduleBriefNameVersion',c);
  let rebuilt=0, cacheReads=0;
  c.supabaseFetch=async(_env,_schema,table)=>{
    assert.equal(table,'hub_schedule_month_brief_cache');
    cacheReads++;
    return [{payload:{nameVersion,warehouses:{BUD1:[{date:bookingDate,free:[{time:'06:30',slots:1}]}]}},
      generated_at:new Date().toISOString()}];
  };
  c.buildScheduleMonthBrief=async()=>{
    rebuilt++;
    return {nameVersion,warehouses:{BUD1:[{date:bookingDate,free:[]}]},generatedAt:new Date().toISOString()};
  };
  c.fetch=async()=>new Response(null,{status:201});
  const monthBriefUrl='https://test/api/schedule-month-brief?month=2026-12';
  const cachedBrief=await (await c.scheduleMonthBrief(new Request(monthBriefUrl),storageEnv)).json();
  assert.equal(cachedBrief.warehouses.BUD1[0].free.length,1);
  assert.equal(rebuilt,0);
  const refreshedBrief=await (await c.scheduleMonthBrief(new Request(monthBriefUrl+'&refresh=1'),storageEnv)).json();
  assert.equal(refreshedBrief.warehouses.BUD1[0].free.length,0);
  assert.equal(rebuilt,1);
  assert.equal(cacheReads,1);
  c.buildScheduleMonthBrief=readBrief;
  c.fetch=savedFetch;
  c.supabaseFetch=productionFetch;
  const actualFetch=c.supabaseFetch,documentId='00000000-0000-0000-0000-000000000001';
  c.supabaseFetch=async(env,schema,table,params)=>{assert.equal(table,'peopleforce_documents');assert.equal(params.id,'eq.'+documentId);assert.equal(params.courier_id,'eq.6959');return [{file_name:'invoice.pdf',mime_type:'application/pdf',file_size:5,file_content_base64:'JVBERi0='}]};
  let document=await c.courier360Document(new Request(`https://test/api/courier360-document?courier=6959&id=${documentId}`),{});assert.equal(document.status,200);assert.equal(await document.text(),'%PDF-');assert.equal(document.headers.get('cache-control'),'no-store');
  c.supabaseFetch=async()=>[];document=await c.courier360Document(new Request(`https://test/api/courier360-document?courier=6958&id=${documentId}`),{});assert.equal(document.status,404);c.supabaseFetch=actualFetch;
  console.log('Freshness, route-day isolation, next stop, cancelled shifts, checkout, DST and admin access OK');
  c.supabaseFetch=async(_env,_schema,table,params)=>{
    if(table==='courier_master')return [{courier_name:'Test Courier'}];
    if(table==='courier_hub_route_statistics'&&params.and)return [{work_date:date,route_id:'42',tip_huf:250}];
    return [];
  };
  for(const scope of ['', 'day']){
    const response=await c.courier360Data(new Request(`https://test/api/courier360?courier=6959&date=${date}&month=2026-11&scope=${scope}`),{},now);
    assert.equal(response.status,200);
    const payload=await response.json();
    assert.equal(payload.courier.id,'6959');
    if(!scope){
      assert.equal(payload.courier.name,'Test Courier');
      assert.equal(payload.monthlyPerformance.tipHuf,250);
    }
  }
  c.supabaseFetch=actualFetch;
  if(process.argv.includes('--live')){
    const text=fs.readFileSync(path.join(root,'.streamlit/secrets.toml'),'utf8');const setting=name=>text.match(new RegExp('^'+name+'\\s*=\\s*"([^"]+)"','m'))?.[1];
    const env={SUPABASE_URL:setting('SUPABASE_URL'),SUPABASE_SERVICE_ROLE_KEY:setting('SUPABASE_SERVICE_ROLE_KEY')};
    const response=await c.courier360Data(new Request('https://test/api/courier360?courier=6959&date=2026-11-16&month=2026-10'),env);
    const p=await response.json();assert.equal(response.status,200);assert.equal(p.courier.id,'6959');assert.ok(p.financeSnapshot);assert.ok(!p.operational.route?.active||p.operational.fresh);
    assert.equal(p.payment.snapshotId,p.financeSnapshot.id);
    console.log(JSON.stringify({courier:p.courier,working:p.operational.currentWorking,label:p.operational.label,snapshotVersion:p.financeSnapshot.version,payable:p.finance.payable,complaints:p.complaints.length,documents:p.documents.length,shifts:p.operational.shifts.length,unavailable:p.sources.filter(s=>!s.available).map(s=>s.table),payment:{transferResult:p.payment.transfer.result,cashResult:p.payment.cash.result,hasBankAccount:Boolean(p.payment.bankAccount),hasSavedTig:p.payment.transfer.expectedHuf!==null,canClose:p.payment.canClose,blockingReasons:p.payment.blockingReasons,eventCount:p.payment.events.length}}));
  }
})().catch(e=>{console.error(e.stack);process.exitCode=1});
