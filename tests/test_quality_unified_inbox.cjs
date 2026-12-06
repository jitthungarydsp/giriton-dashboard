const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../pwa/app.js'),'utf8');
const helpers=source.slice(source.indexOf('function qualityInboxTopic('),source.indexOf('function renderAdminRouteSignals('))+source.slice(source.indexOf('function qualitySignalOrigin('),source.indexOf('async function loadQualityComplaints('));
function setup(api){const ctx={api,Date,Intl};vm.runInNewContext(helpers,ctx);return ctx;}

test('saved route notes appear in courier signals and keep their route, date and text',async()=>{
 const note={id:112,courier_id:'7829',courier_name:'Teszt futár',work_date:'2026-12-01',
   route_id:'1625227',note:'Első sor\n<script>',updated_at:'2026-12-02T10:59:00Z'};
 const ctx=setup(async url=>url.includes('route-signals')?{alerts:[],shifts:[],notes:[note,{...note,id:113,note:'  '}]}:{items:[]});
 const payload=await ctx.loadQualityInboxPages();
 const [item]=ctx.filterQualityInbox(payload.items,'courier');
 assert.equal(payload.items.length,1);
 assert.equal(item.id,'signal:note:112');
 assert.equal(item.affected_items[0].date,'2026-12-01');
 assert.equal(item.affected_items[0].routeId,'1625227');
 assert.equal(item.message,note.note);
 assert.equal(ctx.filterQualityInbox(payload.items,'pending-forward').length,0);
 assert.equal(ctx.filterQualityInbox(payload.items,'unrecorded').length,0);
 Object.assign(ctx,{state:{},escapeHtml:value=>String(value??'').replaceAll('<','&lt;').replaceAll('>','&gt;'),shortDateTime:value=>value});
 const html=ctx.renderQualityInboxSignal(item);
 for(const text of ['Túramegjegyzés','Mentett megjegyzés','2026-12-01','1625227','Első sor\n&lt;script&gt;'])assert.ok(html.includes(text),text);
 assert.ok(html.includes('data-route-signal-complaint="112" data-signal-kind="note"'));
 assert.ok(html.includes('Reklamáció kezelése / Google-űrlap'));
 assert.ok(!html.includes('data-signal-close-duplicate'));
 const draft={id:'complaint',status:'open',affected_items:[{signalKind:'note',signalId:'112'}]};
 const [linked]=ctx.mergeQualityInbox([draft],[],[],[note]);
 assert.equal(linked.id,draft.id);
 assert.equal(ctx.qualityInboxTopic(linked),'Túramegjegyzés');
});

test('Juhász sibling signals match the submitted route only; another tour stays independent',()=>{
 const ctx=setup();
 const complaint={id:'case',courier_id:'9460',topic:'uncleanedTimeWindowLate',status:'forwarded',affected_items:[{date:'2026-11-20',routeId:'1612799'}],delivery:{state:'sent',route_id:'1612799'}};
 const result=ctx.mergeQualityInbox([complaint],[{id:112,courier_id:9460,route_id:'1612799',created_at:'2026-11-20'},
  {id:114,courier_id:9460,route_id:'different-route',created_at:'2026-11-20'}],[]);
 assert.equal(result.find(x=>x.id==='signal:route:112').relatedComplaint.id,'case');
 assert.equal(result.find(x=>x.id==='signal:route:114').relatedComplaint,null);
 assert.deepEqual(Array.from(ctx.filterQualityInbox(result,'unrecorded'),x=>x.id),['signal:route:114']);
 assert.equal(ctx.filterQualityInbox(result,'pending-forward').length,0);
 assert.equal(ctx.qualityComplaintRouteLabel(complaint),'Beküldött Route ID: 1612799');
 assert.equal(ctx.qualityComplaintRouteLabel({topic:'uncleanedTimeWindowLate'}),'Route ID: nincs rögzítve');
});

test('unrecorded filter requires a known route and pending forwarding excludes sent and closed cases',()=>{
 const ctx=setup();const items=ctx.mergeQualityInbox([
  {id:'open',status:'open'},{id:'sent',status:'open',delivery:{state:'sent'}},{id:'closed',status:'closed'}],
  [{id:1,courier_id:1,created_at:'2026-11-20'}],[]);
 assert.equal(ctx.filterQualityInbox(items,'unrecorded').length,0);
 assert.deepEqual(Array.from(ctx.filterQualityInbox(items,'pending-forward'),x=>x.id),['open']);
});

test('loads every source page, merges linked cases once and retains original automatic source',async()=>{
  const calls=[];
  const ctx=setup(async url=>{
    calls.push(url);const offset=Number(new URL('http://test'+url).searchParams.get('offset'));
    if(url.includes('/complaints?'))return {items:offset===0?Array.from({length:50},(_,i)=>({id:'c'+i,status:i===0?'closed':'open',created_at:'2026-11-01',affected_items:i===0?[{signalKind:'route',signalId:'auto'}]:[]})):[{id:'c50',status:'forwarded',created_at:'2026-11-03'}],hasMore:offset===0,canManage:true,forwardingEnabled:true};
    return offset===0?{alerts:[{id:'auto',status:'auto',created_at:'2026-11-01',complaint:{id:'c0'}},{id:'raw',status:'auto',created_at:'2026-11-04'}],shifts:[{id:'s1',event_type:'coordinator_shift_late',created_at:'2026-11-02'}],hasMore:true}:{alerts:[],shifts:[{id:'s2',created_at:'2026-11-05'}],hasMore:false};
  });
  const data=await ctx.loadQualityInboxPages();
  assert.equal(data.items.length,54);
  assert.ok(!ctx.filterQualityInbox(data.items,'all').some(x=>x.id==='c50'));
  assert.equal(data.items[0].id,'signal:shift:s2');
  assert.equal(data.items.find(x=>x.id==='c0').inboxOrigin,'automatic');
  assert.equal(data.items.find(x=>x.id==='c0').status,'closed');
  assert.equal(data.items.filter(x=>x.inboxOrigin==='automatic').length,2);
  assert.equal(data.items.find(x=>x.id==='signal:shift:s1').inboxOrigin,'courier');
  assert.ok(!data.items.some(x=>x.id==='signal:route:auto'));
  assert.equal(calls.length,4);
  assert.ok(calls.every(x=>!x.includes('complaint=')&&!x.includes('courier=')));
  assert.equal(data.canManage,true);
});

test('failed source never produces an apparently complete partial inbox',async()=>{
  const ctx=setup(async url=>{if(url.includes('route-signals'))throw Error('Source unavailable');return {items:[{id:'existing'}]};});
  await assert.rejects(ctx.loadQualityInboxPages(),/Source unavailable/);
});

test('forwarded complaints and linked raw signals stay hidden and closed cases stay out of the open list',()=>{
  const ctx=setup();
  const complaints=[
    {id:'forwarded',status:'forwarded',affected_items:[{signalKind:'route',signalId:'1'}]},
    {id:'open',status:'open'},
    {id:'closed',status:'closed'},
  ];
  const alerts=[{id:'1',status:'auto',complaint:{id:'forwarded',status:'forwarded'}},
    {id:'2',status:'auto',complaint:{id:'out-of-period',status:'forwarded'}},
    {id:'3',status:'new'}];
  const shifts=[{id:'4',complaint:{id:'shift-case',status:'forwarded'}}];
  const rows=ctx.mergeQualityInbox(complaints,alerts,shifts);
  assert.deepEqual(Array.from(ctx.filterQualityInbox(rows,'all'),x=>x.id).sort(),['open','signal:route:3']);
  for(const filter of ['automatic','courier'])assert.ok(ctx.filterQualityInbox(rows,filter).every(row=>row.status!=='forwarded'));
  assert.equal(complaints[0].status,'forwarded');
  assert.equal(alerts.length,3);
});

test('cancelled older load stops fetching further pages',async()=>{
  let current=true,calls=0;
  const ctx=setup(async()=>{calls++;current=false;return {items:[{id:'a'}],hasMore:true};});
  assert.equal(await ctx.loadQualityInboxPages(()=>current),null);
  assert.equal(calls,1);
});

test('saved automatic origin survives missing source and repeated pages fail visibly',async()=>{
  const ctx=setup(async()=>({items:[{id:'a'}],hasMore:true}));
  const items=ctx.mergeQualityInbox([{id:'a',affected_items:[{signalOrigin:'automatic'}]}],[],[]);
  assert.equal(items[0].inboxOrigin,'automatic');
  await assert.rejects(ctx.loadQualityInboxPages(),/teljes jelzéslista/);
});

test('duplicate closures hide only resolved raw signals and keep their source records intact',()=>{
  const ctx=setup();
  const raw=[{id:'1',status:'auto',resolution:{reason:'duplicate'}},{id:'2',status:'new'}];
  const result=ctx.mergeQualityInbox([],raw,[{id:'3',resolution:{reason:'duplicate'}}]);
  assert.deepEqual(Array.from(result,row=>row.id),['signal:route:2']);
  assert.equal(raw.length,2);
  assert.equal(raw[0].status,'auto');
});

test('courier-written filter combines original text across categories and states',()=>{
  const ctx=setup();
  const complaints=[
    {id:'prepared',status:'open',delivery:{state:'prepared'},message:'Kérem a késés törlését.',created_by:'Teszt Futár',courier_name:'Teszt Futár'},
    {id:'forwarded',status:'forwarded',message:'Késett a rakodás.',affected_items:[{courierWritten:true}]},
    {id:'linked',status:'closed',message:'Autócsere miatt késtem.',affected_items:[{signalKind:'route',signalId:'1'}]},
    {id:'admin',status:'open',message:'Nem mentesített címkésés ellenőrzése.',created_by:'Admin',courier_name:'Teszt Futár'},
    {id:'staff',status:'open',message:'Admin által felvett kérés.',affected_items:[{courierWritten:false}]},
    {id:'reply',status:'closed',message:' ',admin_response:'Admin válasza',affected_items:[{courierWritten:true}]},
  ];
  const alerts=[{id:1,status:'new',message:'Autócsere miatt késtem.'},
    {id:2,status:'auto',message:'Automatikusan rögzített késés.'},{id:3,status:'new',message:'  '},
    {id:4,status:'new',message:'Futár szövege egy lezárt jelzésen.',resolution:{reason:'duplicate'}},
    {id:5,status:'new',message:'Futár írta a menet közbeni jelzést.'}];
  const shifts=[{id:6,event_type:'shift_late',shift_name:'BUD1-07:00'}];
  const notes=[{id:7,note:'A kocsit kicserélték.'}];
  const items=ctx.mergeQualityInbox(complaints,alerts,shifts,notes);
  assert.deepEqual(Array.from(ctx.filterQualityInbox(items,'courier-written'),item=>item.id).sort(),
    ['forwarded','linked','prepared','signal:note:7','signal:route:4','signal:route:5']);
  assert.ok(!ctx.filterQualityInbox(items,'all').some(item=>item.id==='signal:route:4'));
});

test('open written signals omit active deliveries, sent or closed cases and linked raw duplicates',()=>{
  const ctx=setup();
  const item={status:'open',hasCourierText:true};
  const written=[{...item,id:'note',inboxSignal:{signalKind:'note'}},{...item,id:'new'},
    {...item,id:'forwarded',status:'forwarded'},{...item,id:'timestamp',forwarded_at:'2026-12-06'},
    {...item,id:'closed',status:'closed'},{...item,id:'duplicate',inboxSignal:{resolution:{reason:'duplicate'}}},
    {...item,id:'related',relatedComplaint:{status:'open',delivery:{state:'sent'}}},
    {...item,id:'linked',inboxSignal:{complaint:{status:'open',forwarded_at:'2026-12-06'}}},
    ...['queued','processing','prepared','uncertain','sent','failed','login_required'].map(state=>({...item,id:state,delivery:{state}}))];
  const ids=result=>Array.from(result,row=>row.id);
  assert.deepEqual(ids(ctx.filterQualityInbox(written,'courier-written-open')),['note','new','failed','login_required']);
  assert.equal(ctx.filterQualityInbox(written,'courier-written').length,written.length);
});

test('page has only one source filter and a shared list without paging or extra panels',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../pwa/index.html'),'utf8');
  const section=html.slice(html.indexOf('<div id="quality-complaints-content"'),html.indexOf('<div id="today-workers-content"'));
  for(const option of ['all','courier','courier-written','courier-written-open','in-transit','time-window'])assert.ok(section.includes(`value="${option}"`));
  assert.ok(section.includes('quality-complaints-list'));
  assert.ok(section.includes('quality-complaints-search'));
  assert.ok(!section.includes('value="automatic"'));
  for(const removed of ['quality-complaints-prev','quality-complaints-next','quality-route-signals-panel','quality-workspace-panel','quality-form-test'])assert.ok(!section.includes(removed));
});

test('category filters and roster counts distinguish signals from submitted complaints',()=>{
  const ctx=setup();
  const rows=[
    {id:'transit',courier_id:1,courier_name:'Zóra',status:'open',inboxSignal:{signalKind:'route'},affected_items:[{routeId:1614777}]},
    {id:'auto',courier_id:1,status:'open',inboxSignal:{signalKind:'route'},inboxOrigin:'automatic'},
    {id:'label',courier_id:1,status:'open',topic:'cleanedTimeWindowLate'},
    {id:'closed-label',courier_id:1,status:'closed',topic:'cleanedTimeWindowLate',forwarded_at:'2026-11-01'},
    {id:'sent',courier_id:1,status:'open',delivery:{state:'sent'}},
  ];
  assert.deepEqual(Array.from(ctx.filterQualityInbox(rows,'in-transit'),row=>row.id),['transit']);
  assert.deepEqual(Array.from(ctx.filterQualityInbox(rows,'time-window'),row=>row.id),['label']);
  assert.ok(ctx.qualityInboxMatches(rows[0],ctx.qualityInboxSearchText('ZORA')));
  assert.ok(ctx.qualityInboxMatches(rows[0],'161477'));
  const groups=ctx.qualityInboxCourierGroups([{courierId:'1',courierName:'Zora'},{courierId:'2',courierName:'Bela'}],
    rows,ctx.filterQualityInbox(rows,'all'));
  assert.deepEqual(Array.from(groups,row=>[row.id,row.open,row.submitted,row.items.length]),[['1',1,2,2],['2',0,0,0]]);
});
