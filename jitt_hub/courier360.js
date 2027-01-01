/* Read-only courier detail. Operational day and settlement month are independent. */
const courier360State={id:null,tab:'live',date:null,month:null,payload:null,sequence:0,previousScroll:0,backLabel:'Vissza a futárlistához'};
const c360PinnedCouriers = new Map();

function rememberPinnedCourier() {
  const {id, date, month, tab}=courier360State;
  const pinned=c360PinnedCouriers.get(id);
  if(pinned && !$('#courier360-page').hidden) Object.assign(pinned,{date,month,tab});
}

function updatePinnedCourierSelection() {
  const active=$('#courier360-page').hidden ? '' : courier360State.id;
  for(const button of $$('[data-c360-open-pinned]')) {
    button.setAttribute('aria-current',String(button.dataset.c360OpenPinned===active));
  }
}

function renderPinnedCouriers() {
  const bar=$('#c360-pinned');
  bar.hidden=c360PinnedCouriers.size===0;
  bar.innerHTML=[...c360PinnedCouriers].map(([id,courier])=>`
    <div class="c360-pinned-entry">
      <button type="button" class="c360-button" data-c360-open-pinned="${esc(id)}" aria-label="${esc(courier.name)} (#${esc(id)}) ${courier.complaintId?'reklamációjának':'profiljának'} megnyitása"><span>${esc(courier.name)}</span> <small>#${esc(id)}</small></button>
      <button type="button" class="c360-button" data-c360-remove-pinned="${esc(id)}" aria-label="${esc(courier.name)} (#${esc(id)}) profiljának bezárása">×</button>
    </div>`).join('');
  updatePinnedCourierSelection();
  for(const button of $$('[data-daily-pin-courier]')){
    const pinned=c360PinnedCouriers.has(button.dataset.dailyPinCourier);
    button.textContent=pinned?'Kitűzve alul':'Kitűzés alulra';button.setAttribute('aria-pressed',String(pinned));
  }
}

function clearPinnedCouriers() {
  c360PinnedCouriers.clear();
  renderPinnedCouriers();
}

function pinCurrentCourier() {
  const {id,payload}=courier360State;
  if(String(payload?.courier?.id)!==id || $('#courier360-page').hidden)return;
  c360PinnedCouriers.set(id,{name:payload.courier.name || 'Futár'});
  closeCourier360();
  renderPinnedCouriers();
  const pinnedButton=$(`[data-c360-open-pinned="${CSS.escape(id)}"]`);
  pinnedButton?.scrollIntoView({block:'nearest',inline:'nearest'});
  pinnedButton?.focus({preventScroll:true});
}
function pinSettlementComplaint(row) {
  const id=String(row?.courier_id||''),month=String(row?.document_month||'').slice(0,7),complaintId=String(row?.id||'');
  if(!/^\d{1,12}$/.test(id)||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||!complaintId)return false;
  c360PinnedCouriers.set(id,{...c360PinnedCouriers.get(id),name:row.courier_name||'Futár',month,tab:'finance',complaintId});
  renderPinnedCouriers();return true;
}
const c360Today = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Budapest',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const c360OperationalMonth = () => courier360State.operationalMonth || c360Today().slice(0,7);
function c360DefaultDayForMonth(month,today=c360Today()) {
  if(month===today.slice(0,7))return today;
  if(month>today.slice(0,7))return month+'-01';
  const [year,number]=month.split('-').map(Number);
  return new Date(Date.UTC(year,number,0)).toISOString().slice(0,10);
}
const c360Tabs=[['live','Élő helyzet'],['cars','Autók'],['routes','Túrák és címek'],['statistics','Statisztika'],['finance','Pénzügy'],['forecast','Pénzügyi előrejelzés'],['complaints','Reklamációk'],['logs','Dokumentumok és napló']];
const c360TabPresentation={live:['◉','Élő helyzet','Aktuális műszakok, túrák és a kiválasztott nap eseményei'],cars:['▣','Autók','A futár Hub-műszakai és a rögzített járműhasználat'],routes:['↗','Túrák és címek','Havi túrák és a kiválasztott nap címei'],statistics:['▥','Statisztika','Havi teljesítmény és minőségi mutatók'],finance:['◈','Pénzügy','Elszámolás, számlák és kifizetés'],forecast:['▥','Pénzügyi előrejelzés','API-ból számolt várható havi elszámolás'],complaints:['◌','Reklamációk','A futár bejelentései és a rögzített válaszok'],logs:['▤','Dokumentumok és napló','Havi dokumentumok és rögzített események']};
function c360TabHeading(tab){const [icon,title,description]=c360TabPresentation[tab]||c360TabPresentation.live;return `<span class="c360-view-icon" aria-hidden="true">${icon}</span><div><h2>${title}</h2><p>${description}</p></div>`;}
function c360Date(value,time=true){if(!value)return 'Nincs rögzítve';if(/^\d{2}:\d{2}/.test(value))return value.slice(0,5);const d=new Date(value);return Number.isFinite(d.getTime())?d.toLocaleString('hu-HU',{timeZone:'Europe/Budapest',year:'numeric',month:'2-digit',day:'2-digit',...(time?{hour:'2-digit',minute:'2-digit'}:{})}):esc(value)}
function c360Time(value){if(!value)return '—';if(/^\d{2}:\d{2}/.test(value))return value.slice(0,5);const d=new Date(value);return Number.isFinite(d.getTime())?d.toLocaleTimeString('hu-HU',{timeZone:'Europe/Budapest',hour:'2-digit',minute:'2-digit'}):'—'}
function c360Missing(text='Nincs rögzített adat'){return `<div class="empty">${esc(text)}</div>`}
function c360Table(headers,rows){return `<div class="c360-table-wrap"><table class="table"><thead><tr>${headers.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.length?rows.map(cells=>`<tr>${cells.map(cell=>`<td>${cell}</td>`).join('')}</tr>`).join(''):`<tr><td colspan="${headers.length}">Nincs rögzített adat.</td></tr>`}</tbody></table></div>`}
function c360Pair(label,value){return `<div class="c360-pair"><span>${esc(label)}</span><b>${value}</b></div>`}
function c360Source(source,at){return `<p class="c360-source">${esc(source)} · frissítés: ${c360Date(at)}</p>`}
function c360Go(tab,label){return `<button type="button" class="c360-button" data-c360-go="${tab}">${esc(label)}</button>`}
function c360Timeline(logs){return logs.length?`<ol class="c360-timeline">${logs.map(row=>`<li><time>${c360Date(row.at)}</time><div><strong>${esc(row.label||'Esemény')}</strong><p>${esc(row.detail||'')}</p><small>${esc(row.source||'')}${row.actor?' · '+esc(row.actor):''}</small></div></li>`).join('')}</ol>`:c360Missing('A kiválasztott naphoz nincs rögzített esemény.')}
function c360Route(route){
  if(!route)return c360Missing('A kiválasztott naphoz nincs azonosítható túra.');
  const currentNext=Boolean(route.active&&route.stopsFresh),next=currentNext?route.nextStop:route.lastKnownNextStop;
  return `<div class="panel-head"><div><h3>Túra #${esc(route.id)}</h3><p>${esc(route.warehouse||'Raktár nincs rögzítve')}</p></div><span class="badge">${route.active?'Friss túrajelzés':'Utolsó ismert túraadat'}</span></div>
    <div class="c360-route-stats">${c360Pair('Teljesített / összes cím',`${nf.format(route.completedStops??0)} / ${route.totalStops==null?'—':nf.format(route.totalStops)}`)}${c360Pair('Raktári indulás',c360Time(route.departedAt))}${c360Pair('Tervezett visszaérkezés',c360Time(route.plannedReturn))}${c360Pair('Visszaérkezés',c360Time(route.returnedAt))}</div>
    <div class="c360-next"><span class="c360-label">${currentNext?'KÖVETKEZŐ NEM TELJESÍTETT CÍM':'UTOLSÓ ISMERT NEM TELJESÍTETT CÍM'}</span><h3>${esc(next?.address||'Nincs címinformáció')}</h3><p>Időablak: ${c360Time(next?.windowFrom)}–${c360Time(next?.windowTo)} · érkezés: ${c360Time(next?.estimatedArrival||next?.plannedArrival)}</p>${next?.note?`<p>${esc(next.note)}</p>`:''}${c360Source('Címadatok',route.stopsUpdatedAt)}${c360Go('routes','Túra és címlista megnyitása ↗')}</div>
    ${c360Pair('Jármű rendszáma',esc(route.vehiclePlate||'Nincs rögzítve'))}${c360Source('Hub',route.updatedAt)}`;
}
function c360Calendar(date) {
  const month = courier360State.calendarMonth || date.slice(0,7);
  const first = new Date(month + '-01T12:00:00Z');
  const offset = (first.getUTCDay() + 6) % 7;
  const count = new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();
  const today = c360Today();
  const label = monthLabel(month);
  return `<div class="c360-calendar">
      <div class="c360-calendar-head"><strong>${esc(label)}</strong><div role="group" aria-label="Naptárhónap">
        <button type="button" class="c360-button" data-c360-month-step="-1" aria-label="Előző hónap">‹</button>
        <button type="button" class="c360-button" data-c360-month-step="0">Ma</button>
        <button type="button" class="c360-button" data-c360-month-step="1" aria-label="Következő hónap">›</button>
      </div></div>
      <div class="c360-calendar-grid" role="group" aria-label="${esc(label)} napjai">
        ${['H','K','Sze','Cs','P','Szo','V'].map(day=>`<span class="c360-weekday" aria-hidden="true">${day}</span>`).join('')}
        ${'<span aria-hidden="true"></span>'.repeat(offset)}
        ${Array.from({length:count},(_,index)=>{
          const value = month+'-'+String(index+1).padStart(2,'0');
          return `<button type="button" data-c360-day="${value}" aria-haspopup="dialog" ${value === today ? 'aria-current="date"' : ''}
            data-operational-day="${value === date}" aria-label="${c360Date(value,false)}">${index+1}</button>`;
        }).join('')}
      </div>
      <div class="c360-calendar-legend"><span><i aria-hidden="true"></i>Van műszak</span><small id="c360-calendar-status" role="status"></small></div>
    </div>`;
}

let c360CalendarShifts;
function c360MarkCalendar() {
  const status = $('#c360-calendar-status');
  if (!status) return;
  const entry = c360CalendarShifts;
  status.textContent = !entry ? '' : entry.error || (entry.loading ? 'Műszakok betöltése…' : entry.partial ? 'Részleges műszakadat' : '');
  $$('.c360-calendar-grid [data-c360-day]').forEach(button=>{
    const date = button.dataset.c360Day;
    const hasShift = entry?.dates?.has(date);
    button.setAttribute('data-has-shift',String(Boolean(hasShift)));
    button.setAttribute('aria-label',c360Date(date,false)+(hasShift ? ' · van műszak' : ''));
  });
}

async function c360LoadCalendar() {
  const {id,calendarMonth:month} = courier360State;
  if (!$('#c360-calendar-status') || !id || !month) return;
  if (c360CalendarShifts?.id === id && c360CalendarShifts.month === month && !c360CalendarShifts.error) {
    c360MarkCalendar();
    return;
  }
  const entry = c360CalendarShifts = {id,month,loading:true};
  c360MarkCalendar();
  try {
    const data = await api('/api/courier360?' + new URLSearchParams({courier:id,date:month+'-01',scope:'calendar'}));
    if (String(data.courierId) !== id || data.month !== month) throw Error('Eltérő naptáradat érkezett.');
    entry.dates = new Set(data.dates);
    entry.partial = data.partial;
  } catch {
    entry.error = 'A havi műszakok nem érhetők el.';
  } finally {
    entry.loading = false;
    if (c360CalendarShifts === entry) c360MarkCalendar();
  }
}

function c360ShiftList(shifts) {
  return shifts.length ? `<ul class="c360-agenda-shifts">${shifts.map(row=>`<li><time>${c360Time(row.start)}</time><div><strong>${esc(row.label || 'Műszak')}</strong><small>${[row.warehouse,row.source].filter(Boolean).map(esc).join(' · ')}</small></div></li>`).join('')}</ul>` :
    c360Missing('Nincs rögzített műszak.');
}

function c360DailyRoutes(p) {
  const {route,dayStatistics=[],routeHistory=[],routeEvents=[],attendance}=p.operational;
  const events=[],seen=new Set(),routes=new Map();
  const localDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Budapest',year:'numeric',month:'2-digit',day:'2-digit'}),localTime=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Budapest',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  const add=(at,label,routeId,warehouse,source)=>{
    if(!at)return;
    const text=String(at),clock=c360Time(text);if(clock==='—')return;
    let day=p.date,sortTime=text.slice(0,8);if(!/^\d{2}:\d{2}/.test(text)){const parsed=new Date(text);if(!Number.isFinite(parsed.getTime()))return;day=localDate.format(parsed);sortTime=localTime.format(parsed);}
    const id=routeId==null?'':String(routeId),key=[day,sortTime,label,id].join('|');if(seen.has(key))return;seen.add(key);
    events.push({at:text,clock,day,sortTime,label,id,warehouse,source});
  };
  if(attendance){add(attendance.checkin_start,'Belépés a Giritonba',null,null,'Giriton jelenlét');if(!/^work$/i.test(String(attendance.activity_status||'').trim()))add(attendance.checkin_end,'Kilépés a Giritonból',null,null,'Giriton jelenlét');}
  for(const row of routeHistory)if(row.route_id!=null){routes.set(String(row.route_id),row);add(row.departed_at,'Elindult a t\u00far\u00e1ra',row.route_id,row.warehouse_code,'Hub');}
  for(const row of dayStatistics){
    if(row.route_id==null)continue;const id=String(row.route_id);routes.set(id,{...routes.get(id),...row});
    add(row.route_assigned_at,'Túrát kapott',id,row.warehouse_code,'Hub túrastatisztika');
    add(row.departed_at,'Elindult a túrára',id,row.warehouse_code,'Hub túrastatisztika');
    add(row.returned_at,'Visszaérkezett',id,row.warehouse_code,'Hub túrastatisztika');
  }
  const eventLabels={SHIFT_AVAILABLE:'Sorba lépett',ROUTE_ASSIGNED:'Túrát kapott',DEPARTED:'Elindult a túrára',WAREHOUSE_ARRIVED:'Visszaérkezett'};
  for(const event of routeEvents){const id=String(event.routeId||''),row=routes.get(id);if(eventLabels[event.type])add(event.at,eventLabels[event.type],id,row?.warehouse_code,'Hub eseménynapló');}
  if(route?.id!=null){const id=String(route.id),previous=routes.get(id)||{};routes.set(id,{...previous,route_id:id,warehouse_code:route.warehouse||previous.warehouse_code});
    add(route.departedAt,'Elindult a túrára',id,route.warehouse,'Hub');add(route.returnedAt,'Visszaérkezett',id,route.warehouse,'Hub');}
  events.sort((a,b)=>(a.day+' '+a.sortTime).localeCompare(b.day+' '+b.sortTime));
  const withEvents=new Set(events.map(event=>event.id).filter(Boolean));
  const withoutEvents=[...routes.values()].filter(row=>!withEvents.has(String(row.route_id)));
  const unavailable=p.sources?.some(source=>!source.available&&['courier_hub_route_statistics','courier_route_performance_detail_raw','giriton_attendance_raw','Giriton névazonosítás'].includes(source.table));
  const eventHtml=events.map(event=>`<li><time>${event.day!==p.date?esc(event.day)+' · ':''}${esc(event.clock)}</time><div><strong>${esc(event.label)}</strong>${event.id?`<button type="button" class="c360-day-route-link" data-c360-monthly-route="${esc(event.id)}" data-route-date="${esc(p.date)}" aria-haspopup="dialog">#${esc(event.id)}${event.warehouse?' · '+esc(event.warehouse):''} ↗</button>`:''}<small>${esc(event.source)}</small></div></li>`).join('');
  const missingRoutes=withoutEvents.map(row=>`<li><time>—</time><div><strong>Túra · időpont nem ismert</strong><button type="button" class="c360-day-route-link" data-c360-monthly-route="${esc(row.route_id)}" data-route-date="${esc(p.date)}" aria-haspopup="dialog">#${esc(row.route_id)}${row.warehouse_code?' · '+esc(row.warehouse_code):''} ↗</button></div></li>`).join('');
  return `<div class="c360-day-timeline-wrap">${unavailable?'<p class="c360-day-timeline-note">Egyes források nem érhetők el, az eseménysor hiányos lehet.</p>':''}${eventHtml||missingRoutes?`<ol class="c360-day-timeline">${eventHtml}${missingRoutes}</ol>`:c360Missing('A kiválasztott naphoz nincs rögzített esemény.')}</div>`;
}

function c360Live(p) {
  const op = p.operational, route = op.route;
  const today = op.shifts.filter(row => row.date === p.date);
  const open = p.complaints.filter(row => ['new','open','in_progress'].includes(String(row.status).trim().toLowerCase())).length;
  const completed=route?.completedStops, total=route?.totalStops;
  const percentage=Number.isFinite(completed)&&Number.isFinite(total)&&total>0?Math.round(completed*100/total):null;
  return `<div class="c360-main c360-live-layout">
      <div class="c360-live-shifts"><section class="panel c360-current-shift"><h3>◷ &nbsp; Aktuális műszak</h3><p>${c360Date(p.date,false)} · indulási idősávok</p>${today.length?`<ul class="c360-live-shift-list">${today.map(row=>`<li><strong>${c360Time(row.start)}${row.end?'–'+c360Time(row.end):''}</strong><small>${esc([row.warehouse,row.source].filter(Boolean).join(' · ')||'Raktár nincs megadva')}</small></li>`).join('')}</ul>`:c360Missing('Nincs rögzített műszak.')}</section><section class="panel c360-live-next"><h3>▦ &nbsp; Következő műszak</h3><strong>${op.nextShift?`${c360Date(op.nextShift.date,false)} · ${c360Time(op.nextShift.start)}`:'Nincs rögzítve'}</strong></section></div>
      <section class="panel c360-live-route-card" aria-labelledby="c360-brief-title"><h3 id="c360-brief-title">▱ &nbsp; Mai túrák · ${c360Date(p.date,false)}</h3>${c360DailyRoutes(p)}</section>
      <section class="panel c360-live-calendar" aria-labelledby="c360-agenda-title"><h3 id="c360-agenda-title">▦ &nbsp; Naptár</h3>${c360Calendar(p.date)}</section>
      <section class="panel c360-live-day-summary" aria-label="Napi összesítő"><h3>▥ &nbsp; Futár összesítő – nap</h3>${c360Pair('Műszakok',nf.format(today.length))}${c360Pair('Teljesített címek',completed==null?'—':nf.format(completed))}${c360Pair('Összes cím',total==null?'—':nf.format(total))}${c360Pair('Hátralévő címek',completed==null||total==null?'—':nf.format(Math.max(0,total-completed)))}${c360Pair('Nyitott reklamációk',nf.format(open))}${percentage==null?'':`<div class="c360-live-ring" style="--progress:${Math.min(100,Math.max(0,percentage))}%"><span>${percentage}%<small>Teljesítés</small></span></div>`}${route?c360Source('Túraadatok',route.updatedAt):''}</section>
    </div>`;
}

const c360PerformanceTitles={routes:'Havi túrák',tips:'Borravaló eddig',types:'Kifutott túrák típus szerint',finance:'Bónusz és malusz'};
const c360PerformanceTypes={express:'Express',city:'City',other:'Egyéb / ismeretlen'};
function c360PerformanceHeading(kind){
  return `<h4><button type="button" class="c360-performance-open" data-c360-performance="${kind}" aria-haspopup="dialog">${c360PerformanceTitles[kind]} <span aria-hidden="true">↗</span></button></h4>`;
}
function c360PerformanceDetails(p,kind){
  const routes=p.monthlyPerformance;
  if(kind==='finance'){
    const f=p.performanceAdjustments;
    if(!f)return c360Missing('A JITT bónusz- és malusznapló nem érhető el.');
    const labels={bonus:'Bónusz',malus:'Malusz',correction_income:'Jóváíró korrekció',correction_deduction:'Levonó korrekció'};
    return c360Pair('Bónusz összesen',huf(f.bonus))+c360Pair('Malusz összesen',huf(f.malus))+
      '<p class="c360-source">A korrekciók külön tételek, a diagram a bónusz és a malusz összegét mutatja.</p>'+
      c360Table(['Nap','Típus','Indok','Összeg'],f.rows.map(row=>[
        c360Date(row.effective_date,false),esc(labels[row.adjustment_type]),esc(row.note||'—'),huf(row.amount_huf)
      ]));
  }
  if(!routes?.items)return c360Missing('A havi túrák részletei jelenleg nem érhetők el.');
  const items=[...routes.items].reverse(), day=row=>c360Date(row.date,false), id=row=>'#'+esc(row.id);
  if(kind==='tips'){
    const daily=[...(routes.dailyTips||[])].reverse();
    return c360Pair('Borravaló összesen',huf(routes.tipHuf))+
      c360Table(['Nap','Napi borravaló'],daily.map(row=>[day(row),huf(row.amount)]))+
      '<h3 class="c360-gap">Borravaló túránként</h3>'+
      c360Table(['Nap','Túra','Borravaló'],items.filter(row=>row.tipHuf!==0).map(row=>[day(row),id(row),huf(row.tipHuf)]));
  }
  if(kind==='types'){
    return Object.entries(c360PerformanceTypes).map(([type,label])=>{
      const matching=items.filter(row=>row.completed&&row.type===type);
      return `<h3 class="c360-gap">${label} · ${nf.format(matching.length)}</h3>`+
        (matching.length?c360Table(['Nap','Túra','Forrás szerinti típus'],matching.map(row=>[day(row),id(row),esc(row.typeLabel||'—')])):'');
    }).join('');
  }
  return c360Pair('Kifutott / rögzített',`${nf.format(routes.completed)} / ${nf.format(routes.total)}`)+
    c360Table(['Nap','Túra','Visszaérkezés'],items.map(row=>[day(row),id(row),row.completed?c360Date(row.returnedAt):'Nincs rögzítve']));
}
function c360OpenPerformance(kind){
  const p=courier360State.payload;
  if(!p||!Object.hasOwn(c360PerformanceTitles,kind))return;
  const performance=c360PerformancePayload(p);
  $('#c360-performance-title').textContent=c360PerformanceTitles[kind];
  $('#c360-performance-detail').innerHTML=`<p class="c360-source">${esc(monthLabel(performance.performancePeriodStart.slice(0,7)))}</p>`+c360PerformanceDetails(performance,kind);
  $('#c360-performance-dialog').showModal();
}
function c360Performance(p) {
  const month=esc(monthLabel(p.performancePeriodStart?.slice(0,7)||c360OperationalMonth())),routes=p.monthlyPerformance;
  if(window.hubSuperCoordinator)return `<p class="c360-source">${month}</p>${routes?`<p>Teljesített túrák: ${nf.format(routes.completed||0)} / ${nf.format(routes.total||0)}</p><p>Express: ${nf.format(routes.express||0)} · City: ${nf.format(routes.city||0)} · Egyéb: ${nf.format(routes.other||0)}</p>`:'<p>A havi túraadatok jelenleg nem érhetők el.</p>'}`;
  const finance=p.performanceAdjustments;
  const bar=(label,value,total,format,tone)=>`<div class="c360-performance-row">
    <div><span>${label}</span><strong>${format(value)}</strong></div>
    <div class="c360-performance-track" aria-hidden="true"><span data-tone="${tone}" style="width:${total>0?Math.min(100,100*value/total):0}%"></span></div>
  </div>`;
  const bonus=finance?.bonus??0,malus=finance?.malus??0;
  const tips=routes?.dailyTips||[],peak=Math.max(0,...tips.map(row=>Math.abs(row.amount)));
  const tipChart=tips.length?`<div class="c360-tip-chart" role="img" aria-label="${esc(tips.map(row=>c360Date(row.date,false)+': '+huf(row.amount)).join(', '))}">${tips.map(row=>
    `<span style="height:${peak?Math.max(4,100*Math.abs(row.amount)/peak):4}%" title="${esc(c360Date(row.date,false)+' · '+huf(row.amount))}"></span>`).join('')}</div>`:'';

  return `<p class="c360-source">${month}</p>
    <div class="c360-performance-block"><h4>Óradíj</h4>${p.hourlyRate?.available?`<strong>${huf(p.hourlyRate.hourlyHuf)} / óra</strong><p class="c360-source">Mentett bevétel − kiadás: ${huf(p.hourlyRate.amountHuf)} · Jelenlét: ${Math.floor(p.hourlyRate.seconds/3600)} ó ${Math.floor(p.hourlyRate.seconds%3600/60)} perc · ${p.hourlyRate.days} nap${p.hourlyRate.incomplete?` · ${p.hourlyRate.incomplete} hiányos nap nincs beleszámítva`:''}</p><p class="c360-source">Becsekkolástól kicsekkolásig; szünetekkel együtt. Pénzügyi mentés: ${esc(c360Date(p.hourlyRate.snapshotAt))}</p>`:`<p class="c360-source">${esc(p.hourlyRate?.reason||'Óradíj betöltése…')}</p>`}</div>
    ${routes?`<div class="c360-performance-block">${c360PerformanceHeading('routes')}
      ${bar('Kifutott / rögzített',routes.completed,routes.total,value=>nf.format(value)+' / '+nf.format(routes.total),'route')}
    </div><div class="c360-performance-block">${c360PerformanceHeading('tips')}<strong>${huf(routes.tipHuf)}</strong>${tipChart}</div>
    <div class="c360-performance-block">${c360PerformanceHeading('types')}
      ${bar('Express',routes.express,routes.completed,nf.format,'route')}
      ${bar('City',routes.city,routes.completed,nf.format,'city')}
      ${routes.other?bar('Egyéb / ismeretlen',routes.other,routes.completed,nf.format,'other'):''}
    </div>`:'<p class="c360-source">A havi túraadatok jelenleg nem érhetők el.</p>'}
    <div class="c360-performance-block">${c360PerformanceHeading('finance')}
      ${finance?`<p class="c360-source">JITT bónusz- és malusznapló</p>
      ${bar('Bónusz',bonus,bonus+malus,huf,'city')}
      ${bar('Malusz',malus,bonus+malus,huf,'malus')}`:'<p class="c360-source">A JITT bónusz- és malusznapló nem érhető el.</p>'}
    </div>`;
}

function c360Profile(p) {
  const op=p.operational, name=p.courier.name||'Futár';
  const initials=name.trim().split(/\s+/).slice(0,2).map(part=>part[0]).join('').toLocaleUpperCase('hu');
  const presence=op.liveStatus||(op.currentWorking===true?'Műszakban':op.currentWorking===false?'Nincs aktív jelenléti jelzés':'Nem állapítható meg');
  return `<section class="c360-profile-section" aria-labelledby="c360-profile-title"><h3 id="c360-profile-title">♙ &nbsp; Futár adatok</h3>
    <button type="button" class="c360-profile-person" data-c360-profile aria-haspopup="dialog" aria-label="${esc(name)} adatlapja">${c360Portrait(p.courier.id,initials)}<strong>${esc(name)} <small>#${esc(p.courier.id)}</small></strong><span class="c360-profile-action">Adatlap megnyitása ↗</span></button>
    ${c360Pair('Bázis (hub)',esc(p.courier.warehouse||'Nincs megadva'))}${c360Pair('Jelenlét',esc(op.attendance?.activity_status||'Nincs egyező adat'))}${c360Pair('Státusz',esc(presence))}
    <details class="c360-profile-more"><summary>További adatok</summary>${c360Pair('E-mail',esc(p.courier.email||'Nincs megadva'))}${c360Pair('Belépés / kilépés',`${c360Time(op.attendance?.checkin_start)} / ${c360Time(op.attendance?.checkin_end)}`)}${c360Source(op.liveSource||(op.attendanceFresh?'Giriton':'Hub'),op.liveAt||(op.attendanceFresh?op.attendance?.updated_at:op.lastSourceAt))}</details></section>`;
}

function c360Portrait(id, initials) {
  return `<span class="c360-initials" aria-hidden="true">${esc(initials)}<img alt="" decoding="async" data-c360-portrait data-src="/api/courier360-portrait?courier=${encodeURIComponent(id)}"></span>`;
}

function c360LoadPortrait(root, refresh = false) {
  const portrait = root?.querySelector('[data-c360-portrait]');
  if (!portrait) return;
  portrait.addEventListener('load', () => portrait.classList.add('is-loaded'), {once:true});
  portrait.src = portrait.dataset.src + (refresh ? '&v='+Date.now() : '');
}

function c360Cars(){
  return `<div class="c360-cars-layout"><article class="panel c360-car-current"><h3>▱ &nbsp; Aktuálisan hozzárendelt autó</h3><div id="c360-car-current" role="status">Autóbeosztás betöltése…</div></article>
    <div class="c360-car-middle"><article class="panel c360-car-shifts"><h3>▦ &nbsp; Műszakhoz rendelés</h3><p>A kiválasztott operatív nap</p><div id="c360-car-day" role="status">Autóbeosztás betöltése…</div></article><article class="panel c360-car-last"><h3>♧ &nbsp; Legutóbbi túra járműve</h3><div id="c360-car-last-route" role="status">Túraadatok betöltése…</div></article></div>
    <article class="panel c360-gap"><h3>⇄ &nbsp; Legutóbbi túraautók · ${esc(monthLabel(c360OperationalMonth()))}</h3><p>A túrákhoz rögzített autók, rendszámonként.</p><div id="c360-monthly-cars" aria-live="polite">Járműhasználat betöltése…</div></article></div>`;
}
function c360CurrentCar(data,courierId){
  const rows=(data.rows||[]).filter(row=>String(row.courierId)===String(courierId));
  const plates=[...new Set(rows.map(row=>row.plate).filter(Boolean))];
  if(!plates.length)return c360Missing('A kiválasztott napra nincs hozzárendelt autó.');
  const actual=[...new Set(rows.flatMap(row=>row.actual||[]).filter(Boolean))];
  return `<div class="c360-current-vehicle"><div><div class="c360-current-plates">${plates.map(plate=>`<strong>${esc(plate)}</strong>`).join('')}</div><svg class="c360-vehicle-illustration" viewBox="0 0 180 72" role="img" aria-label="Jármű illusztráció"><path fill="#d5d9e4" stroke="#9da4b4" d="M8 48l6-14 25-6 15-19h72c7 0 11 4 14 10l10 23 14 3 6 8v8H8z"/><path fill="#657487" d="M54 15h34v18H40zM94 15h31c4 0 6 3 8 7l5 11H94z"/><circle cx="40" cy="61" r="9" fill="#292b35"/><circle cx="40" cy="61" r="4" fill="#a9b0ba"/><circle cx="139" cy="61" r="9" fill="#292b35"/><circle cx="139" cy="61" r="4" fill="#a9b0ba"/></svg></div><div>${c360Pair('Típus','Nincs adat')}${c360Pair('Szín','Nincs adat')}${c360Pair('Állapot','Nincs adat')}</div></div>${c360Pair('Napi túraautó',actual.length?actual.map(esc).join(', '):'Nincs adat')}<p class="c360-source">Az autóbeosztás forrása a műszakoknál látható.</p>`;
}
function c360CarDay(data,courierId){
  const rows=(data.rows||[]).filter(row=>String(row.courierId)===String(courierId));
  if(!rows.length)return c360Missing('A kiválasztott naphoz nincs aktív Hub-műszak.');
  const source={hub:'Hubban beosztva',sheet:data.boxSource==='muszakpro'?'MűszakPro':'Táblázat'};
  return `<div class="c360-car-shift-grid">${rows.map(row=>`<div class="c360-car-shift"><div><span class="c360-car-caption">${esc(row.warehouse||'Raktár nincs megadva')} · ${esc(row.from||'—')}${row.to?'–'+esc(row.to):''}</span><strong>${esc(row.plate||'Nincs hozzárendelt autó')}</strong><small>${row.plate?esc(source[row.plateSource]||'Forrás nem ismert'):row.sheetAmbiguous?'A táblázatos hozzárendelés nem egyértelmű':row.identityUnknown?'A táblázatos hozzárendelés nem ellenőrizhető':'Nincs beosztás'}</small></div><div><span class="c360-car-caption">Túraautó</span><strong>${row.actual?.length?row.actual.map(esc).join(', '):'Nincs adat'}</strong>${row.actualSource==='live'&&row.actualObservedAt?'<small>Élő Hub · '+esc(c360Date(row.actualObservedAt))+'</small>':row.actualSource==='route_statistics'?'<small>Túrastatisztika</small>':''}${row.sheetConflict?'<small>A Hub- és táblázatos beosztás eltér.</small>':''}</div></div>`).join('')}</div>${data.sheetAvailable===false?'<p role="status">A táblázatos beosztás nem ellenőrizhető teljes körűen.</p>':''}`;
}
const c360VehicleDayCache=new Map();
function c360ReadCarDay(date){
  const cached=c360VehicleDayCache.get(date);if(cached&&cached.expires>Date.now())return cached.promise;
  if(c360VehicleDayCache.size>=3)c360VehicleDayCache.delete(c360VehicleDayCache.keys().next().value);
  const entry={expires:Date.now()+60000};entry.promise=api('/api/hub-vehicle-day?'+new URLSearchParams({date})).catch(error=>{if(c360VehicleDayCache.get(date)===entry)c360VehicleDayCache.delete(date);throw error;});
  c360VehicleDayCache.set(date,entry);return entry.promise;
}
function c360CarsTable(data){
  const cars=new Map();
  for(const row of [...(data.items||[])].reverse()){
    const plate=String(row.vehiclePlate||'').trim(),normalized=plate.toUpperCase().replace(/[^A-Z0-9]/g,'');
    if(!normalized)continue;
    if(!cars.has(normalized))cars.set(normalized,{plate,routes:[]});
    cars.get(normalized).routes.push(row);
  }
  if(!cars.size)return c360Missing('Ebben a hónapban nincs rendszámmal rögzített túra.');
  const recent=[...cars.values()][0],last=recent.routes[0];
  return `<div class="c360-last-vehicle"><span>Legutóbbi rögzített túraautó</span><strong>${esc(recent.plate)}</strong><small>${esc(last.date)} · túra #${esc(last.id)} · ${esc(last.warehouse||'Raktár nincs megadva')}</small><button type="button" class="c360-button" data-c360-monthly-route="${esc(last.id)}" data-route-date="${esc(last.date)}">Túra részletei ↗</button></div>`+[...cars.values()].map(({plate,routes})=>`<details class="c360-quality-row"><summary>
    <strong>${esc(plate)}</strong><span>${esc(routes[0].date)} · utolsó használat</span><b>${nf.format(routes.length)} túra</b>
    <span class="c360-quality-toggle" aria-hidden="true">⌄</span></summary>
    <div class="c360-quality-detail">${c360Table(['Nap','Túra','Raktár'],routes.map(row=>[
      esc(row.date),`<button type="button" class="c360-button" data-c360-monthly-route="${esc(row.id)}" data-route-date="${esc(row.date)}" aria-haspopup="dialog">#${esc(row.id)} ↗</button>`,
      esc(row.warehouse||'—')
    ]))}</div></details>`).join('');
}

function c360Routes(p){
  return `<div class="c360-routes-layout"><div class="c360-routes-list"><label class="panel c360-route-date">▦ &nbsp; Dátum <input type="date" data-c360-route-day value="${esc(p.date)}"></label><article class="panel"><h3>▱ &nbsp; Túrák · ${c360Date(p.date,false)}</h3><div id="c360-monthly-routes" aria-live="polite">Túrák betöltése…</div></article></div>
    <section class="c360-routes-current" aria-label="A kiválasztott túra adatai és címei"><div id="c360-inline-route">${c360CurrentRoute(p)}</div></section></div>`;
}

function c360Statistics(p){
  return `<div id="c360-monthly-statistics" aria-live="polite">Statisztika betöltése…</div>`;
}

const c360QualityEvents = new Map();
function c360QualityComplaints(event, context){
  const cases=event.complaints||[];
  const action=context&&event.complaintsComplete&&!cases.length&&/^\d{1,12}$/.test(String(context.courier?.id||''))&&/^\d{4}-\d{2}-\d{2}$/.test(String(event.date||''))&&(!['cleanedTimeWindowLate','uncleanedTimeWindowLate'].includes(context.topic)||/^\d+$/.test(String(event.routeId||'')))
    ? `<button type="button" class="c360-button" data-c360-quality-create="${esc(context.key)}">Reklamáció felvétele</button>` : '';
  if(!cases.length)return (event.complaintsComplete?'Nincs kapcsolódó reklamáció':'A reklamációk nem ellenőrizhetők teljes körűen')+(action?' '+action:'');
  return cases.map((row,index)=>{
    const decision=row.partnerDecision;
    const decisionLabel={accepted:'Kifli elfogadta',rejected:'Kifli elutasította',partially_accepted:'Kifli részben elfogadta'}[decision?.status];
    const steps=[
      ['Rögzítve a PWA-ban',row.created_at],['Továbbítva',row.forwarded_at],
      ['Válasz érkezett',decision?.respondedAt||row.responded_at],['Lezárva',row.closed_at],
    ];
    const current=decisionLabel||(row.closed_at||row.status==='closed'?'Lezárva':row.responded_at?'Megválaszolva':
      row.forwarded_at||row.status==='forwarded'?'Továbbítva':row.status==='open'?'Nyitott':row.status||'Rögzítve');
    return `<details class="c360-quality-case"><summary>${String(row.id).startsWith('excel:')?'Excel-reklamáció':`Reklamáció ${index+1}`} · ${esc(current)}</summary>
      <ol class="c360-quality-timeline">${steps.map(([label,time])=>`<li data-recorded="${Boolean(time)}"><strong>${label}</strong><span>${time?c360Date(time):'Nincs rögzítve'}</span></li>`).join('')}</ol>${decision?`<div class="c360-answer"><strong>${esc(decisionLabel)}</strong>${decision.reason?`<p class="c360-message">${esc(decision.reason)}</p>`:''}${decision.reference?`<small>Panaszazonosító: ${esc(decision.reference)}</small>`:''}</div>`:''}${row.partnerDecisionWarning?`<p>${esc(row.partnerDecisionWarning)}</p>`:''}${context&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(String(row.id||''))?`<button type="button" class="c360-button" data-c360-quality-case="${esc(row.id)}" data-c360-quality-month="${esc(context.month)}">Megnyitás a Rekiben</button><span data-c360-quality-case-status role="status"></span>`:''}</details>`;
  }).join('')+(event.complaintsComplete?'':'<small>Az ellenőrzés részleges.</small>');
}
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-c360-quality-create]');if(!button)return;
  const context=c360QualityEvents.get(button.dataset.c360QualityCreate);
  if(context)openRekiCreate(context,()=>c360LoadMonthlyTab(courier360State.payload,'statistics'));
});
document.addEventListener('click',async event=>{
  const button=event.target.closest('[data-c360-quality-case]');if(!button||button.disabled)return;
  const status=button.parentElement.querySelector('[data-c360-quality-case-status]');button.disabled=true;status.textContent='Betöltés…';
  try{
    const data=await api('/api/courier-reki?month='+encodeURIComponent(button.dataset.c360QualityMonth));
    const row=rekiDataRows(data).find(item=>String(item.id)===button.dataset.c360QualityCase);
    if(!row)throw Error('A reklamáció nem található a Reki listában.');
    status.textContent='';openRekiCase(row,()=>c360LoadMonthlyTab(courier360State.payload,'statistics'));
  }catch(error){status.textContent=error.message||'A reklamáció nem tölthető be.';}
  finally{button.disabled=false;}
});

function c360StatisticsCards(current,previous,month,profile){
  c360QualityEvents.clear();
  const metrics=[
    ['Összes kör','Kivitt túrák','summary','routes',nf.format],
    ['Összes cím','Teljesített rendelések','summary','orders',nf.format],
    ['No-show','Nem jelent meg műszakban','qualitySummary','noShowCount',nf.format],
    ['Műszakkésés','Késő sorba állás / műszakkezdés','qualitySummary','lateShiftCount',nf.format],
    ['Borravaló','Összes borravaló','summary','tipsTotalHuf',huf],
    ['Várható bevétel','Havi várható kifizetés',null,null,huf],
  ];
  const cards=metrics.filter(([label])=>!window.hubSuperCoordinator||!['Borravaló','Várható bevétel'].includes(label)).map(([label,note,group,key,format])=>{
    const value=current?.[group]?.[key], before=previous?.[group]?.[key];
    const percent=value==null?0:Math.max(8,Math.min(92,Math.round(100*value/Math.max(value,before||0,1))));
    const delta=value==null||before==null?'—':value===before?'Nincs változás':before===0?'Előző hónap: 0':
      (value>before?'▲ ':'▼ ')+nf.format(Math.abs((value-before)/before)*100)+'%';
    const trend=value==null||before==null||value===before?'neutral':value>before?'up':'down';
    return `<section class="panel c360-stat-card" data-trend="${trend}"><h4>${label}</h4><p>${note}</p>
      <div class="c360-stat-ring" style="--stat-share:${percent}%"><b>${value==null?'—':format(value)}</b></div>
      <p>${group?delta:'Adatfeltöltés után'}</p>${group?c360Pair('Előző hónap',before==null?'—':format(before)):''}</section>`;
  }).join('');
  const quality=current.qualitySummary;
  const qualityRows=[
    ['Műszakkésés','lateShift','lateShiftCount'],['Nem mentesített címkésés','uncleanedTimeWindowLate','uncleanedTimeWindowLateCount','uncleanedTimeWindowLateMinutes'],
    ['Mentesített címkésés','cleanedTimeWindowLate','cleanedTimeWindowLateCount','cleanedTimeWindowLateMinutes'],['No-show','noShow','noShowCount'],
  ];
  const max=Math.max(1,...qualityRows.map(([, ,key])=>quality?.[key]||0));
  return `<article class="panel"><h3>Havi összehasonlítás · ${esc(monthLabel(month))}</h3><div class="c360-stat-grid">${cards}</div></article>
    <article class="panel c360-gap"><h3>${quality?.ok===true?'Szép munka, tiszta hónap':'Minőségi mutatók'}</h3>
      ${quality?qualityRows.map(([label,topic,key,minutes])=>{
        const count=quality[key], rows=quality.details?.[topic]||[];
        const caption=minutes&&quality[minutes]!=null?`${nf.format(quality[minutes])} perc összesen`:'';
        return `<details class="c360-quality-row" data-count="${count==null?'unknown':count>0?'positive':'zero'}">
          <summary>
            <span class="c360-quality-label"><strong>${label}</strong>${caption?`<small>${caption}</small>`:''}</span>
            <span class="c360-performance-track" aria-hidden="true"><span style="width:${100*(count||0)/max}%"></span></span>
            <b>${count==null?'Nincs adat':nf.format(count)}</b>
            <span class="c360-quality-toggle" aria-hidden="true">⌄</span>
          </summary>
          <div class="c360-quality-detail">${['lateShift','noShow'].includes(topic)&&rows.some(row=>row.complaints?.length)?'<p class="c360-source">Kapcsolódó reklamációk a futár, a nap és az eseménytípus alapján.</p>':''}${rows.length?c360Table(['Nap','Esemény','Megjegyzés','Reklamáció'],rows.map((row,index)=>{
            const key=topic+':'+index,context={key,topic,courier:profile?.courier,month,event:row};c360QualityEvents.set(key,context);
            return [esc(row.date),esc(row.label||'—'),esc(row.note||'—'),c360QualityComplaints(row,context)];
          })):c360Missing(count===0?'Nincs rögzített eset.':'Ehhez a mutatóhoz nincs rögzített részletezés.')}</div>
        </details>`;
      }).join(''):c360Missing('A minőségi adatok nem érhetők el.')}</article>`;
}

async function c360LoadMonthlyTab(p,tab){
  if(tab!=='routes'&&tab!=='statistics'&&tab!=='cars')return;
  const target=$('#c360-monthly-'+tab),sequence=courier360State.sequence;
  const month=c360OperationalMonth();
  const read=(m,scope)=>api('/api/courier360?'+new URLSearchParams({courier:p.courier.id,date:p.date,month:m,scope}));
  try{
    let markup;
    if(tab==='cars'){
      const carTarget=$('#c360-car-day');
      const currentTarget=$('#c360-car-current');
      const dayPromise=c360ReadCarDay(p.date).then(data=>{if(sequence===courier360State.sequence&&carTarget?.isConnected){carTarget.innerHTML=c360CarDay(data,p.courier.id);if(currentTarget?.isConnected)currentTarget.innerHTML=c360CurrentCar(data,p.courier.id);}}).catch(()=>{if(sequence===courier360State.sequence&&carTarget?.isConnected){carTarget.textContent='A Hub-autóbeosztás jelenleg nem érhető el.';if(currentTarget?.isConnected)currentTarget.textContent='Az autóbeosztás nem érhető el.';}});
      const routeData=await read(month,'monthly-routes');markup=c360CarsTable(routeData);const latest=[...(routeData.items||[])].reverse().find(row=>row.vehiclePlate);const lastTarget=$('#c360-car-last-route');if(sequence===courier360State.sequence&&lastTarget?.isConnected)lastTarget.innerHTML=latest?`<p><button type="button" class="c360-button" data-c360-monthly-route="${esc(latest.id)}" data-route-date="${esc(latest.date)}">#${esc(latest.id)}</button> &nbsp; ${esc(latest.date)} &nbsp; → &nbsp; <strong>${esc(latest.vehiclePlate)}</strong></p>`:c360Missing('Nincs rendszámmal rögzített túra.');await dayPromise;
    }else if(tab==='routes'){
      const data=await read(month,'monthly-routes');
      const items=[...(data.items||[])].reverse(), day=items.filter(row=>row.date===p.date),other=items.filter(row=>row.date!==p.date);
      const routeRow=row=>`<button type="button" class="c360-route-choice" data-c360-inline-route="${esc(row.id)}" data-route-date="${esc(row.date)}" aria-pressed="false"><span aria-hidden="true">${row.completed?'✓':'◷'}</span><strong>#${esc(row.id)}<small>${esc(row.date)} · ${esc(row.warehouse||'Raktár nincs megadva')}</small></strong><b>${row.completed?'Teljesítve':'Rögzítve'}</b><span aria-hidden="true">›</span></button>`;
      markup=(day.length?day.map(routeRow).join(''):c360Missing('A kiválasztott naphoz nincs rögzített túra.'))+(other.length?`<details class="c360-route-others"><summary>Hónap további túrái · ${nf.format(other.length)}</summary>${other.map(routeRow).join('')}</details>`:'');
    }else{
      const before=new Date(month+'-01T12:00:00Z');
      before.setUTCMonth(before.getUTCMonth()-1);
      const [current,previous]=await Promise.all([read(month,'statistics'),read(before.toISOString().slice(0,7),'statistics').catch(()=>null)]);
      markup=c360StatisticsCards(current,previous,month,p);
    }
    if(sequence===courier360State.sequence&&target?.isConnected)target.innerHTML=markup;
  }catch(error){
    if(sequence===courier360State.sequence&&target?.isConnected)target.textContent=error.message;
  }
}

function c360RouteStops(route){return c360Table(['Sorrend','Cím','Állapot','Időablak','Tervezett / becsült','Tényleges érkezés','Rendelés'],(route?.stops||[]).map(row=>[String(row.position),esc(row.address||'Cím nincs rögzítve'),esc(({COMPLETED:'Teljesítve',CURRENT:'Aktuális',PENDING:'Hátralévő',UNKNOWN:'Nem ismert',REJECTED:'Elutasítva'})[row.state]||row.state),c360Time(row.windowFrom)+'–'+c360Time(row.windowTo),c360Time(row.estimatedArrival||row.plannedArrival),c360Time(row.actualArrival),esc(row.orderId||'—')]))}
function c360CurrentRoute(p){const route=p.operational.route;if(!route)return `<article class="panel"><h3>Túra adatok</h3>${c360Missing('Nincs kiválasztott túra.')}</article><article class="panel c360-gap"><h3>Címlista</h3>${c360Missing('Válassz túrát a címek megtekintéséhez.')}</article>`;const total=route.totalStops,done=route.completedStops;return `<article class="panel"><h3>♧ &nbsp; Túra adatok</h3>${c360Pair('Túra azonosító','#'+esc(route.id))}${c360Pair('Raktár (hub)',esc(route.warehouse||'Nincs megadva'))}${c360Pair('Állapot',route.active?'Folyamatban':route.returnedAt?'Teljesítve':'Utolsó ismert adat')}${c360Pair('Címek összesen',total==null?'—':nf.format(total))}${c360Pair('Teljesített címek',done==null?'—':nf.format(done))}${c360Pair('Hátralévő címek',total==null||done==null?'—':nf.format(Math.max(0,total-done)))}<details class="c360-route-more"><summary>További túraadatok</summary>${c360Route(route)}</details></article><article class="panel c360-gap"><h3>⌖ &nbsp; Címlista – #${esc(route.id)}</h3>${c360RouteStops(route)}</article>`}
let c360InlineRouteRequest=0;
async function c360ShowInlineRoute(button){
  const p=courier360State.payload,target=$('#c360-inline-route'),id=button.dataset.c360InlineRoute,date=button.dataset.routeDate,sequence=courier360State.sequence,request=++c360InlineRouteRequest;
  if(!p||!target||!id||!date)return;
  document.querySelectorAll('[data-c360-inline-route]').forEach(item=>item.setAttribute('aria-pressed',String(item===button)));
  target.innerHTML='<article class="panel"><p role="status">Túra és címek betöltése…</p></article>';
  try{const result=await api('/api/courier360?'+new URLSearchParams({courier:p.courier.id,date,month:date.slice(0,7),route:id,scope:'route'}));
    if(sequence!==courier360State.sequence||request!==c360InlineRouteRequest||!target.isConnected)return;
    if(String(result.courierId)!==String(p.courier.id)||result.date!==date||String(result.route?.id)!==String(id))throw Error('Eltérő túraadatok érkeztek.');
    target.innerHTML=c360CurrentRoute({...p,operational:{...p.operational,route:result.route}});
  }catch(error){if(sequence===courier360State.sequence&&request===c360InlineRouteRequest&&target.isConnected)target.innerHTML=`<article class="panel"><p role="alert">${esc(error.message)}</p></article>`;}
}
const c360FinanceCards={
  base:'Alapdíj',tip:'Borravaló',delay_bonus:'Késedelmi díj',compliance_bonus:'Túramegfelelés',
  correction_income:'Korrekció +',correction_deduction:'Korrekció -',correction:'Korrekció',
  kiflis_bonus_malus:'Kiflis levonások / bónuszok',bonus_malus:'JITT bónusz / malus',
  atm_effect:'ATM hatás',salary_advance:'Fizetés előleg',reserve:'Céltartalék 10%',
  insurance_fee:'Biztosítási díj',other_expense:'Egyéb költség',customer_rating:'Ügyfélértékelési bónusz',
  loyalty_bonus:'Lojalitás',address_bonus_kifli:'Címbónusz',
};
function c360HubExcelFinance(p){
  if(p.hubExcelFinanceError)return c360Missing(p.hubExcelFinanceError)+'<button type="button" class="c360-button" data-c360-excel-finance-refresh>Excel-adatok újratöltése</button>';
  if(!p.hubExcelFinanceLoaded)return c360Missing('A Hub Excel elszámolás betöltése…');
  const data=p.hubExcelFinance;
  if(!data?.row)return c360Missing('Ehhez a hónaphoz nincs feltöltött Hub Excel elszámolás ennél a futárnál.');
  return dailyWorkbenchMarkup(data,false,true,p.payment?.efo);
}
function c360ApplyWorkbench(result){
  const p=courier360State.payload;
  if(!p||String(p.courier.id)!==String(result.courier)||p.periodStart.slice(0,7)!==result.month)return;
  p.hubExcelFinance=result;p.hubExcelFinanceLoaded=true;p.hubExcelFinanceFetchedAt=Date.now();
  if((courier360State.tab!=='finance'&&!document.querySelector('#c360-section-finance[data-loaded=true]')))return;
  const content=$('#courier360-page .c360-content'),slot=content?.querySelector('[data-c360-hub-excel-finance]');
  if(slot){slot.financeWorkbench=result;slot.innerHTML=c360HubExcelFinance(p);}
  const summary=content?.querySelector('.c360-finance-summary');
  if(summary){const template=document.createElement('template');template.innerHTML=c360Finance(p).trim();summary.replaceWith(template.content.firstElementChild);}
  if(c360ActiveFinanceStep(p)!=='settlement')c360RenderWorkflowPanel(p);
  c360ObserveFinanceSticky();
}
async function c360LoadHubExcelFinance(p){
  if((courier360State.tab!=='finance'&&!document.querySelector('#c360-section-finance[data-loaded=true]'))||p.hubExcelFinanceLoading||(p.hubExcelFinanceFetchedAt&&Date.now()-p.hubExcelFinanceFetchedAt<300000))return;
  p.hubExcelFinanceLoading=true;
  try{
    const result=await api('/api/hub-finance-workbench?'+new URLSearchParams({month:p.periodStart.slice(0,7),courier:p.courier.id}));
    if(result.row&&String(result.row.courierId)!==String(p.courier.id))throw Error('Eltérő futár elszámolása érkezett.');
    p.hubExcelFinance=result;
    p.hubExcelFinanceLoaded=true;p.hubExcelFinanceError='';
  }catch(error){p.hubExcelFinanceError=error.message||'A Hub Excel elszámolás nem érhető el.';}
  finally{p.hubExcelFinanceLoading=false;p.hubExcelFinanceFetchedAt=Date.now();}
  if(courier360State.payload!==p||(courier360State.tab!=='finance'&&!document.querySelector('#c360-section-finance[data-loaded=true]')))return;
  if(p.hubExcelFinanceError){const slot=$('#courier360-page .c360-content')?.querySelector('[data-c360-hub-excel-finance]');if(slot)slot.innerHTML=c360HubExcelFinance(p);}
  else c360ApplyWorkbench(p.hubExcelFinance);
}

function c360NovemberStatusDialog(p){
  const states=p.workflowStates||{}, done=key=>states[key]?.status==='done';
  const doc=p.payment?.transfer?.document;
  const summary=done('settlement')&&done('tig');
  const check=states.invoice_check||{};
  const efo=p.payment?.efo;
  const invoice=efo?'EFO – nem szükséges':done('invoice_check')?'Jóváhagyva':done('invoice_submit')?'Ellenőrzésre vár':summary?'Feltöltésre vár':'Zárolva';
  const payment=done('invoice_payment')||p.payment?.closed?'Kifizetve':efo&&summary?'Kifizetésre vár':!efo&&done('invoice_check')?'Kifizetési feltételek ellenőrzése':'Zárolva';
  const mayReview=!efo&&!!doc&&done('invoice_submit')&&!done('invoice_check')&&!done('invoice_payment')&&!p.payment?.closed&&!!p.financeSnapshot?.id&&!p.hubExcelFinance?.hasChanges;
  return `<p>${esc(p.periodStart.slice(0,7))} · #${esc(p.courier.id)}</p>
    <p><strong>1. Teljesítés-összesítő:</strong> ${summary?'Elfogadva':'Elfogadásra vár'}</p>
    <p><strong>2. Számlakezelés:</strong> ${invoice}</p>
    <p><strong>3. Kifizetés:</strong> ${payment}</p>
    ${summary&&!done('invoice_payment')&&!p.payment?.closed&&p.financeSnapshot?.id?`<form data-c360-november-reset><label>Visszaállítás indoka<textarea name="note" required maxlength="1000"></textarea></label><p>A teljesítés-összesítőt újra el kell fogadni. ${efo?'':'A számla jóváhagyását újra ellenőrizni kell. '} a dokumentumok és reklamációk megmaradnak.</p><p role="status" data-reset-result></p><button class="c360-button" type="submit">Vissza az összesítő elfogadásához</button></form>`:''}
    ${!efo&&doc?`<h3>Bevételi számla</h3>${paymentDocumentLink(p,doc)}<p style="white-space:pre-wrap">${esc(check.status_note||'Admin ellenőrzésre vár.')}</p><button type="button" class="c360-button" data-c360-invoice-recheck ${!mayReview?'disabled':''}>Számla újraellenőrzése</button> <button type="button" class="c360-button" data-c360-profile>Futár adatlapja</button><p role="status" data-invoice-recheck-result></p>`:''}
    ${mayReview?`<form data-c360-november-review><label>Döntés indoka<textarea name="note" required maxlength="1000"></textarea></label>
      <p role="status" data-review-result></p><button class="c360-button" type="submit" name="decision" value="approve_invoice">Számla elfogadása</button>
      <button class="c360-button" type="submit" name="decision" value="reject_invoice">Visszaküldés számlafeltöltésre</button></form>`:''}`;
}
function c360Finance(p){
  const f=p.finance,snapshot=p.financeSnapshot,details=p.financeDetails;
  const steps=p.payment?.efo?['settlement','tig','invoice_payment']:['settlement','tig','invoice_submit','invoice_check','invoice_payment'];
  const paid=p.closure?.status==='done'||p.workflowStates?.invoice_payment?.status==='done';
  const current=paid?null:steps.find(key=>p.workflowStates?.[key]?.status!=='done');
  const currentNote=current?p.workflowStates?.[current]?.status_note:'';
  const advance=details?.advance,unavailable=p.financeDetailsError?'Nem elérhető':details?'Nincs megadva':'Betöltés…';
  const active=c360ActiveFinanceStep(p);
  return `<div class="c360-finance-summary">
    <article class="panel c360-finance-total"><span>Kifizetendő</span><strong>${p.hubExcelFinance?.row?(p.hubExcelFinance.row.finalAmountHuf==null?'Ellenőrizendő':huf(p.hubExcelFinance.row.finalAmountHuf)):'—'}</strong><small>${p.hubExcelFinance?.row?`Hub ${esc(p.hubExcelFinance.row.source)} ${p.hubExcelFinance.hasChanges?'munkapéldány':'elszámolás'}`:p.hubExcelFinanceLoaded?'Nincs feltöltött Hub Excel elszámolás':'Hub Excel betöltése…'}</small></article>
    <button type="button" class="panel c360-settlement-status" data-c360-settlement-status aria-haspopup="dialog"><span>Elszámolás állapota</span><strong>${esc(p.payment?.efo&&current==='invoice_payment'?'Kifizetésre vár':f?.status||'Nincs rögzítve')}</strong><small>${snapshot?c360Date(snapshot.createdAt):''}</small></button>
    <button type="button" class="panel c360-advance-card" data-c360-advance aria-haspopup="dialog"><span>${advance&&(advance.activeCount||advance.pendingCount||advance.unlinkedCount||advance.remainingHuf>0)?'<i class="c360-advance-light" aria-label="Van nyitott előleg" role="img"></i> ':''}Nyitott fizetési előleg</span><strong>${advance?huf(advance.remainingHuf):esc(unavailable)}</strong>${advance?`<small>Fennmaradó törlesztés · ${advance.pendingCount} elbírálásra váró igény${advance.pendingCount?' · '+huf(advance.pendingHuf):''}${advance.unlinkedCount?' · ütemezés nélküli előleg is van':''}</small>`:''}</button>
    <article class="panel"><span>ÁFA-státusz</span><strong>${esc(details?.vatStatus||unavailable)}</strong></article>
  </div>
  <p><button class="c360-button" type="button" data-c360-email-open>E-mail küldése</button></p>
  ${currentNote?`<p class="c360-source">${esc(currentNote)}</p>`:''}
  ${active!=='settlement'?`<button type="button" class="c360-button c360-finance-return" data-c360-finance-step="settlement">← Vissza az elszámoláshoz</button><div data-c360-workflow-panel>${c360FinanceWorkflowMarkup(p,active)}</div>`:`<article class="panel c360-hub-excel-finance"><div data-c360-hub-excel-finance>${c360HubExcelFinance(p)}</div></article>`}`;
}

async function c360LoadFinanceDetails(p){
  if((courier360State.tab!=='finance'&&!document.querySelector('#c360-section-finance[data-loaded=true]'))||p.financeDetails||p.financeDetailsLoading)return;
  p.financeDetailsLoading=true;
  try{
    const result=await api('/api/courier360-finance-details?'+new URLSearchParams({courier:p.courier.id,month:p.periodStart.slice(0,7)}));
    if((p.financeSnapshot?.id||null)!==result.snapshotId)throw new Error('Új pénzügyi változat érhető el. Frissítsd az adatlapot.');
    p.financeDetails=result;
    p.financeDetailsError='';
  }catch(error){p.financeDetailsError=error.message||'A részletek nem érhetők el.';}
  finally{p.financeDetailsLoading=false;}
  if(courier360State.payload===p&&(courier360State.tab==='finance'||!!document.querySelector('#c360-section-finance[data-loaded=true]'))){
    const content=$('#courier360-page .c360-content');
    content.querySelectorAll('.c360-finance-summary').forEach(summary=>{
      const template=document.createElement('template');template.innerHTML=c360Finance(p).trim();
      summary.replaceWith(template.content.firstElementChild);
    });
    c360ObserveFinanceSticky();
    const dialog=$('#c360-finance-dialog');
    if(dialog?.open&&!dialog.querySelector('#c360-finance-correction'))c360OpenFinanceItem(dialog.dataset.item);
  }
}
function c360OpenFinanceItem(key){
  const p=courier360State.payload,label=c360FinanceCards[key];
  if(!p||!Object.hasOwn(c360FinanceCards,key))return;
  const item=p.financeSnapshot?.items.find(row=>row.section==='finance'&&row.item_key===key);
  const rows=p.financeDetails?.drilldowns?.[label]??p.financeDetails?.drilldowns?.[item?.item_label];
  const columns=Array.isArray(rows)?[...new Set(rows.flatMap(row=>Object.keys(row)))]:[];
  $('#c360-finance-title').textContent=label;
  const type=key==='correction_deduction'?key:'correction_income';
  const corrections=p.financeDetails?.corrections;
  const locked=p.payment?.closed||['settlement','tig','invoice_submit','invoice_check','invoice_payment','manual_invoice_skip'].some(name=>p.workflowStates?.[name]?.status==='done')||p.payment?.transfer?.document||p.payment?.cash?.document;
  const ownRows=Array.isArray(corrections)&&['correction','correction_income','correction_deduction'].includes(key)
    ?corrections.filter(row=>key==='correction'||row.adjustment_type===key):[];
  $('#c360-finance-detail').innerHTML=c360Pair('Mentett összeg',item?huf(item.amount_value):'—')+
    (columns.length?c360Table(columns.map(esc),rows.map(row=>columns.map(name=>esc(typeof row[name]==='object'&&row[name]!==null?JSON.stringify(row[name]):row[name]??'—')))):
      c360Missing(p.financeDetailsError||(p.financeDetails?'Ehhez a kártyához nincs mentett tételes bontás.':'A pénzügyi részletek betöltése folyamatban van.')))+
    (ownRows.length?'<h3>Adatbázisban rögzített korrekciók</h3>'+c360Table(['Indok','Összeg','Módosítva','Művelet'],ownRows.map(row=>[
      esc(row.note||'—'),huf(row.adjustment_type==='correction_deduction'?-row.amount_huf:row.amount_huf),c360Date(row.updated_at),
      !locked&&(!row.source_key||row.source_key.startsWith('hub_finance:'))?`<button class="c360-button" type="button" data-c360-finance-edit="${esc(row.id)}">Javítás</button>`:'—',
    ])):'')+
    (p.financeSnapshot&&Array.isArray(corrections)&&!locked?`<h3>Kézi korrekció</h3><form id="c360-finance-correction" data-item="${key}">
      <label>Irány <select name="type"><option value="correction_income">Jóváírás</option><option value="correction_deduction" ${type==='correction_deduction'?'selected':''}>Levonás</option></select></label>
      <label>Összeg (Ft) <input name="amount" type="number" min="1" max="1000000000" step="1" required></label>
      <label>Indoklás <textarea name="note" maxlength="2000" required></textarea></label>
      <p data-c360-finance-preview aria-live="polite"></p><p data-c360-finance-save-status role="status"></p>
      <button class="c360-button" type="submit">Korrekció mentése</button>
    </form>`:locked?'<p>A javításhoz előbb vissza kell nyitni az elszámolást.</p>':'');
  const dialog=$('#c360-finance-dialog');
  dialog.dataset.item=key;
  if(!dialog.open)dialog.showModal();
}
function c360FinancePreview(form){
  const current=Number(form.dataset.oldAmount||0),amount=Number(form.elements.amount.value);
  const delta=(amount-current)*(form.elements.type.value==='correction_deduction'?-1:1);
  form.querySelector('[data-c360-finance-preview]').textContent=amount>0
    ?'Tétel közvetlen hatása: '+huf(delta)+' · a végösszeg újraszámítás után frissül.':'';
}
document.addEventListener('input',event=>{
  const form=event.target.closest('#c360-finance-correction');
  if(form)c360FinancePreview(form);
});
document.addEventListener('submit',async event=>{
  const form=event.target.closest('#c360-finance-correction');
  if(!form)return;
  event.preventDefault();
  const p=courier360State.payload,button=form.querySelector('button[type="submit"]');
  if(!p||button.disabled)return;
  button.disabled=true;
  const status=form.querySelector('[data-c360-finance-save-status]');
  try{
    await api('/api/courier360-finance-correction',{method:'POST',body:JSON.stringify({
      courier:p.courier.id,month:p.periodStart.slice(0,7),snapshot:p.financeSnapshot.id,
      operation:form.dataset.operation||=crypto.randomUUID(),id:form.dataset.id,expected:form.dataset.expected,
      type:form.elements.type.value,amount:Number(form.elements.amount.value),note:form.elements.note.value,
    })});
    status.textContent='Korrekció mentve. Futtasd az elszámolás újraszámítását a mentett végösszeg frissítéséhez.';
    delete p.financeDetails;
    await c360LoadFinanceDetails(p);
  }catch(error){status.textContent=error.message;button.disabled=false;}
});
function c360ComplaintAnswered(row) {
  return ['closed','resolved'].includes(String(row.status).trim().toLowerCase()) || row.responded_at || String(row.admin_response||'').trim();
}
function c360ComplaintStatusLabel(status){const value=String(status||'').trim();return ({new:'Új',open:'Nyitott',in_progress:'Folyamatban',forwarded:'Továbbítva',closed:'Lezárt',resolved:'Megoldva',rejected:'Elutasított',accepted:'Elfogadott'})[value.toLowerCase()]||value||'Nincs állapot';}
function c360Complaints(p){
  const answered=p.complaints.filter(c360ComplaintAnswered);
  const durations=answered.map(row=>(Date.parse(row.responded_at)-Date.parse(row.created_at))/3600000).filter(value=>Number.isFinite(value)&&value>=0);
  return `<div class="c360-summary-grid"><article class="panel"><label class="c360-label">REKLAMÁCIÓK A HÓNAPBAN</label><b class="c360-value">${p.complaints.length} db</b><p>Minden nem törölt reklamációtípus.</p></article><article class="panel"><label class="c360-label">MEGVÁLASZOLT / LEZÁRT</label><b class="c360-value">${answered.length} db</b><p>Állapot vagy rögzített válasz alapján.</p></article><article class="panel"><label class="c360-label">ÁTLAGOS VÁLASZIDŐ</label><b class="c360-value">${durations.length?hours(durations.reduce((a,b)=>a+b,0)/durations.length):'Nem mérhető'}</b><p>${durations.length} időbélyeges válasz alapján.</p></article></div><article class="panel c360-complaints-panel"><div class="c360-section-head"><h3>Ügyek, beküldések és válaszok</h3><span>${p.complaints.length} ügy</span></div><div class="c360-complaint-tools"><div role="group" aria-label="Reklamációk szűrése">${[['all','Összes'],['open','Nyitott'],['answered','Megválaszolt / lezárt']].map(([value,label])=>`<button type="button" class="c360-button" data-c360-complaint-filter="${value}" aria-pressed="${value==='all'}">${label}</button>`).join('')}</div><label>Keresés <input type="search" data-c360-complaint-search placeholder="Típus vagy szöveg"></label></div><div data-c360-complaint-list>${p.complaints.length?p.complaints.map(row=>`<details class="c360-details c360-complaint-card" data-c360-complaint data-answered="${Boolean(c360ComplaintAnswered(row))}" data-search="${esc([row.document_type,row.status,c360ComplaintStatusLabel(row.status),row.message,row.admin_response].filter(Boolean).join(' ').toLocaleLowerCase('hu'))}"><summary><span><strong>${esc(row.document_type||'Reklamáció')}</strong><small>${c360Date(row.created_at)}</small></span><b>${esc(c360ComplaintStatusLabel(row.status))}</b></summary><p class="c360-message">${esc(row.message||'Nincs rögzített szöveg')}</p><div class="c360-answer"><strong>Válasz a futárnak</strong><p class="c360-message">${esc(row.admin_response||'Nincs rögzített válaszszöveg')}</p><small>${esc(row.responded_by||'—')} · ${c360Date(row.responded_at)}</small></div><button type="button" class="c360-button" data-status-courier="${esc(p.courier.id)}" data-status-label="Reklamáció" data-status-complaint="${esc(row.id||'')}">Reklamáció ügyintézése</button></details>`).join(''):c360Missing('Ehhez a hónaphoz nincs rögzített reklamáció.')}</div><p data-c360-complaint-empty hidden>Nincs találat a szűrőre.</p></article>`;
}
function c360FilterComplaints(root){const panel=root?.closest('.c360-complaints-panel');if(!panel)return;const filter=panel.querySelector('[data-c360-complaint-filter][aria-pressed="true"]')?.dataset.c360ComplaintFilter||'all',query=(panel.querySelector('[data-c360-complaint-search]')?.value||'').trim().toLocaleLowerCase('hu');let shown=0;panel.querySelectorAll('[data-c360-complaint]').forEach(row=>{const match=(filter==='all'||(filter==='answered')===(row.dataset.answered==='true'))&&(!query||row.dataset.search.includes(query));row.hidden=!match;if(match)shown++;});const empty=panel.querySelector('[data-c360-complaint-empty]');if(empty)empty.hidden=shown>0||!panel.querySelector('[data-c360-complaint]');}
document.addEventListener('click', event=>{const button=event.target.closest('[data-c360-complaint-filter]');if(!button)return;button.parentElement.querySelectorAll('[data-c360-complaint-filter]').forEach(item=>item.setAttribute('aria-pressed',String(item===button)));c360FilterComplaints(button);});
document.addEventListener('input',event=>{if(event.target.matches('[data-c360-complaint-search]'))c360FilterComplaints(event.target);});
function c360Logs(p){return `<article class="panel c360-documents-panel"><div class="c360-section-head"><div><h3>Havi dokumentumok</h3><p>A kiválasztott elszámolási hónap dokumentumai</p></div><span>${p.documents.length} dokumentum</span></div><div class="c360-document-list">${p.documents.length?p.documents.map(row=>`<div class="c360-document-row"><span class="c360-document-icon" aria-hidden="true">▤</span><div><strong>${esc(row.title||row.file_name||row.document_type)}</strong><small>${esc(row.document_type||'Dokumentum')} · ${c360Date(row.uploaded_at)} · ${esc(row.uploaded_by||'—')}</small></div><a class="c360-button" href="/api/courier360-document?courier=${encodeURIComponent(p.courier.id)}&id=${encodeURIComponent(row.id)}" target="_blank" rel="noopener">Megnyitás ↗</a></div>`).join(''):c360Missing('Ehhez a hónaphoz nincs feltöltött dokumentum.')}</div></article><article class="panel c360-gap c360-log-panel"><h3>Operatív nap és havi elszámolás eseménynaplója</h3>${c360Timeline(p.eventLog)}</article><details class="panel c360-gap c360-sources"><summary>Forrásadatok elérhetősége</summary>${c360Table(['Forrás','Állapot'],p.sources.map(row=>[esc(row.table),row.available?`${row.count} sor`:'Nem elérhető']))}</details>`}
function c360SearchControls(id, placeholder = 'Futár, Courier ID, rendszám, túra ID vagy tétel') {
  return `<form class="c360-search" id="${id}" role="search" aria-label="Futár keresése">
    <input type="search" id="${id}-input" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" aria-controls="${id}-results" autocomplete="off">
    <details class="c360-search-help"><summary aria-label="Keresési súgó">?</summary>
      <div class="c360-search-help-box">
        <strong>Keresési példák</strong>
        <button type="button" class="c360-button" data-c360-example="Gurzó Balázs">Futár · Gurzó Balázs</button>
        <button type="button" class="c360-button" data-c360-example="courier ID 7644">Kifli Hub Courier ID · courier ID 7644</button>
        <button type="button" class="c360-button" data-c360-example="Gurzó Balázs 2026-11-12">Adatlap adott napra · Gurzó Balázs 2026-11-12</button>
        <button type="button" class="c360-button" data-c360-example="7644 2026-11-01 – 2026-11-30">Túrák időszakra · 7644 2026-11-01 – 2026-11-30</button>
        <button type="button" class="c360-button" data-c360-example="1621121">Túraazonosító · 1621121</button>
        <button type="button" class="c360-button" data-c360-example="AIGH120">Rendszám · AIGH120</button>
        <button type="button" class="c360-button" data-c360-example="7644 malusz">Futár maluszai · 7644 malusz</button>
        <button type="button" class="c360-button" data-c360-example="Gurzó Balázs bónusz">Futár bónuszai · Gurzó Balázs bónusz</button>
        <button type="button" class="c360-button" data-c360-example="S-1789036115227">Tranzakció · S-1789036115227</button>
        <button type="button" class="c360-button" data-c360-example="tétel">Utolsó 10 tétel · tétel</button>
        <button type="button" class="c360-button" data-c360-example="Túrán">Élő státusz · Túrán</button>
      </div>
    </details>
    <div id="${id}-results" class="c360-search-results" hidden></div>
    <p id="${id}-status" class="c360-search-status" role="status"></p>
  </form>
  <div class="c360-live-tools" role="group" aria-label="Élő státuszszűrők">
    ${['Túrán','Nem jelent meg','Csúszik','Tétlen','Rakodik'].map(label=>`<button type="button" class="c360-button" data-c360-live-filter="${label}" aria-pressed="false">${label}</button>`).join('')}
  </div>`;
}

function c360Header(loading = false, profile = false) {
  return `<div class="c360-head" data-c360-search-area>
    <button type="button" class="c360-button" data-c360-close>← ${esc(courier360State.backLabel)}</button>
    ${c360SearchControls('c360-search')}
    ${profile ? `<button type="button" class="c360-button c360-pin" data-c360-pin>${c360PinnedCouriers.has(courier360State.id) ? 'Összecsukás alulra' : 'Rögzítés alul'}</button>` : ''}
    <button type="button" class="c360-button c360-refresh" data-c360-refresh ${loading ? 'disabled' : ''}>Frissítés</button>
  </div>`;
}

const c360ProfileGroups = [
  ['Futár adatai', [['Futár ID', 'courier_id'], ['Futár neve', 'courier_name'], ['E-mail', 'email'], ['Telefonszám', 'phone_number'], ['Preferált raktár', 'warehouse_name'], ['Munkakezdés', 'work_start_date']]],
  ['Számlázási adatok', [['Vállalkozás neve', 'company_name'], ['Vállalkozás székhelye', 'company_address'], ['Adószám', 'tax_number'], ['Bankszámlaszám', 'bank_account_number'], ['Számlázási e-mail', 'billing_email']]],
];
let c360ProfileSequence = 0;
function c360AppendProfileEditor(card, form, label) {
  const details=document.createElement('details');details.className='c360-profile-editor';
  const summary=document.createElement('summary');summary.textContent=label;details.append(summary,form);card.append(details);
}

async function c360UploadPortrait(form, courierId, dialog) {
  const status=form.querySelector('p'), button=form.querySelector('button');
  const file=form.elements.portrait.files[0];
  if (!file) return;
  button.disabled=true;
  status.textContent='Profilkép feltöltése…';
  try {
    if (file.size>12*1024*1024) throw Error('A kiválasztott fájl legfeljebb 12 MB lehet.');
    const bitmap=await createImageBitmap(file);
    const canvas=document.createElement('canvas');
    const size=Math.min(bitmap.width,bitmap.height);
    canvas.width=canvas.height=Math.min(512,size);
    canvas.getContext('2d').drawImage(bitmap,(bitmap.width-size)/2,(bitmap.height-size)/2,size,size,0,0,canvas.width,canvas.height);
    bitmap.close();
    const jpeg=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.9));
    if (!jpeg) throw Error('A képet nem sikerült JPEG formátumba alakítani.');
    await api('/api/courier360-portrait?courier='+encodeURIComponent(courierId),{
      method:'PUT',headers:{'content-type':'image/jpeg'},body:jpeg,
    });
    form.reset();
    status.textContent='A profilkép mentve.';
    c360LoadPortrait(dialog,true);
    if (courier360State.id===String(courierId)) c360LoadPortrait($('#c360-profile-rail'),true);
  } catch (error) {
    status.textContent=error.message;
  } finally {
    button.disabled=false;
  }
}

const c360AdvanceLabels={requested:'Elbírálásra vár',approved:'Jóváhagyva',closed:'Kifizetve és lezárva',
  paid:'Kifizetve',rejected:'Elutasítva',open:'Nyitott',done:'Levonva',cancelled:'Törölve'};

async function c360OpenAdvance(courierOverride=null) {
  const p=courierOverride?null:courier360State.payload,courier=courierOverride||p?.courier,dialog=courierOverride?$('#daily-advance-dialog'):$('#c360-advance-dialog');
  if(!courier||!dialog||dialog.open)return;
  dialog.querySelector('h2').textContent='Fizetési előleg · '+(courier.name||'Futár #'+courier.id);
  const body=dialog.querySelector('[data-advance-body]');
  const status=dialog.querySelector('[data-advance-status]');
  const path='/api/courier360-salary-advance?courier='+encodeURIComponent(courier.id);
  const render=async()=>{
    const {requests,installments,plans=[],invoices=[],invoiceDocumentsAvailable=true,canManage,managementNotice}=await api(path);
    if(!dialog.open||!dialog.isConnected)return;
    if(managementNotice)status.textContent=managementNotice;
    const createForm=canManage?`<section class="panel c360-advance-request"><h3>Új fizetésielőleg-igény</h3><form data-advance-create><div class="c360-advance-fields"><label>Igényelt összeg (Ft)<input name="amount" type="number" min="1" max="10000000" step="1" required></label><label>Hónapok száma<input name="months" type="number" min="1" max="60" value="1" required></label><label>Kezdő hónap<input name="start" type="month" value="${esc(courier.startMonth||c360Today().slice(0,7))}" required></label></div><label>Megjegyzés<textarea name="note" maxlength="1000"></textarea></label><button class="c360-button" type="submit">Előlegigény rögzítése</button><p>Az igény rögzítése nem indít kifizetést. Jóváhagyás után indul a folyamat.</p></form></section>`:'';
    const currentMonth=c360Today().slice(0,7),current=installments.filter(row=>row.status==='open'&&row.period_start?.slice(0,7)===currentMonth).reduce((sum,row)=>sum+Number(row.amount_huf||0),0),remaining=installments.filter(row=>row.status==='open').reduce((sum,row)=>sum+Number(row.amount_huf||0),0);
    body.innerHTML=`<div class="c360-advance-overview"><div><span>Aktuális havi nyitott részlet · ${esc(currentMonth)}</span><strong>${huf(current)}</strong></div><div><span>Összes hátralévő részlet</span><strong>${huf(remaining)}</strong></div></div>`+createForm+`<h3>Előlegigények</h3>`+(requests.map(row=>{
      const editable=canManage&&row.status!=='rejected';
      const active=editable&&['requested','approved'].includes(row.status);
      const files=row.process_id?invoices.filter(file=>String(file.processId||'').toLowerCase()===String(row.process_id).toLowerCase()&&file.month===row.start_date):[];
      const invoiceIndicator=files.length?`<div class="c360-advance-invoices">${files.map(file=>`<a href="/api/courier360-document?courier=${encodeURIComponent(courier.id)}&id=${encodeURIComponent(file.id)}" target="_blank" rel="noopener noreferrer" title="Feltöltött számla megnyitása"><span aria-hidden="true">●</span> ${esc(file.name)} ↗</a>`).join('')}</div>`:!invoiceDocumentsAvailable?'<span class="c360-advance-invoice-unknown">A számla nem ellenőrizhető</span>':'';
      return `<section class="panel c360-advance-request${row.status==='approved'?' c360-advance-approved':''}"><div class="c360-advance-request-head"><h3>${huf(row.requested_amount_huf)} · ${esc(c360AdvanceLabels[row.status]||row.status)}</h3>${invoiceIndicator}</div>
        <p>${esc(row.start_date)} · ${esc(row.installment_months)} hónap · havi ${huf(row.monthly_amount_huf)}</p><p>Folyamat: ${esc(row.process_id||'—')} · Igényelte: ${esc(row.requested_by||'—')}${row.requested_at?' · '+esc(c360Date(row.requested_at)):''}</p>
        ${row.note?`<p class="c360-message">${esc(row.note)}</p>`:''}
        ${editable?`<form data-advance-form data-id="${esc(row.id)}" data-expected="${esc(row.updated_at)}">
          <div class="c360-advance-fields"><label>Összeg (Ft)<input name="amount" type="number" min="1" max="10000000" step="1" value="${esc(row.requested_amount_huf)}" required></label>
          <label>Kezdő hónap<input name="start" type="month" value="${esc(row.start_date?.slice(0,7))}" required></label>
          <label>Hónapok száma<input name="months" type="number" min="1" max="60" value="${esc(row.installment_months)}" required></label></div>
          <label>Megjegyzés vagy elutasítás indoka<textarea name="note" maxlength="1000"></textarea></label>
          <div class="c360-advance-actions"><button class="c360-button" value="schedule">Ütemezés mentése</button>
          ${row.status==='requested'?'<button class="c360-button" value="approve" formnovalidate>Jóváhagyás és folyamat indítása</button>':''}
          ${row.status==='approved'?'<button class="c360-button" value="close" formnovalidate>Kifizetve / lezárás</button>':''}
          ${active?'<button class="c360-button" value="reject" formnovalidate>Elutasítás</button>':''}</div>
        </form>`:''}</section>`;
    }).join('') || c360Missing('Ehhez a futárhoz nincs fizetési előlegigény.'));
    const linked=new Set(requests.map(row=>row.plan_id).filter(Boolean));
    const standalone=plans.filter(plan=>!linked.has(plan.id));
    if(standalone.length)body.insertAdjacentHTML('beforeend',`<section class="panel c360-advance-request"><h3>Korábbi önálló törlesztési tervek</h3>${standalone.map(row=>`<p>${esc(row.start_date)} · ${huf(row.requested_amount_huf)} · ${esc(c360AdvanceLabels[row.status]||row.status)} · ${esc(row.installment_months)} hónap</p>`).join('')}</section>`);
    if(installments.length)body.insertAdjacentHTML('beforeend',`<section class="panel c360-advance-request"><h3>Levonási részletek</h3>${
      c360Table(['Hónap','Részlet','Összeg','Státusz'],installments.map(row=>[esc(row.period_start?.slice(0,7)),
        esc(row.installment_no)+' / '+esc(row.installment_count),huf(row.amount_huf),esc(c360AdvanceLabels[row.status]||row.status)]))
    }</section>`);
  };
  body.textContent='Előlegek betöltése…';
  status.textContent='';
  dialog.showModal();
  dialog.onsubmit=async event=>{
    const form=event.target;
    if(!form.matches('[data-advance-form], [data-advance-create]'))return;
    event.preventDefault();
    if(form.matches('[data-advance-create]')){if(!form.reportValidity()||body.inert)return;const fields=new FormData(form);const id=form.dataset.requestId||(form.dataset.requestId=crypto.randomUUID());body.inert=true;status.textContent='Új igény mentése…';try{await api(path,{method:'POST',body:JSON.stringify({id,action:'create',amount:Number(fields.get('amount')),months:Number(fields.get('months')),start:fields.get('start'),note:String(fields.get('note')||'')})});status.textContent='Az előlegigény rögzítve.';await render();if(courierOverride&&typeof loadDailyTasks==='function')loadDailyTasks();}catch(error){status.textContent=error.message;}finally{body.inert=false;}return;}
    const action=event.submitter?.value;
    if(!action||body.inert)return;
    if(action==='close'&&!confirm('Megerősíted, hogy az előleg már ki lett fizetve, és lezárható?'))return;
    const fields=new FormData(form);
    body.inert=true;
    status.textContent='Mentés…';
    try {
      await api(path,{method:'POST',body:JSON.stringify({id:form.dataset.id,expected:form.dataset.expected,action,
        note:fields.get('note'),amount:Number(fields.get('amount')),months:Number(fields.get('months')),start:fields.get('start')})});
      status.textContent='Mentve.';
      if(p){delete p.financeDetails;c360LoadFinanceDetails(p);c360LoadHubExcelFinance(p);c360LoadFinanceWorkflow(p);}
      else if(typeof loadDailyTasks==='function')loadDailyTasks();
      await render();
    }catch(error){status.textContent=error.message;}
    finally{body.inert=false;}
  };
  try{await render();}catch(error){body.textContent='';status.textContent=error.message;}
}

async function openCourierProfile() {
  const courier = courier360State.payload?.courier;
  const dialog = $('#c360-profile-dialog');
  if (!courier || !dialog?.isConnected || dialog.open) return;
  const sequence = ++c360ProfileSequence;
  const body = $('#c360-profile-data');
  $('#c360-profile-dialog-title').textContent = 'Futárprofil';
  body.innerHTML = '<p role="status">Adatlap betöltése…</p>';
  dialog.addEventListener('close', () => {
    if (!dialog.open) body.replaceChildren();
  }, {once: true});
  dialog.showModal();
  try {
    const {profile,canUploadPortrait,canEditTaxStatus} = await api('/api/courier360-profile?courier=' + encodeURIComponent(courier.id));
    if (sequence !== c360ProfileSequence || !dialog.open || !dialog.isConnected) return;
    if (String(profile?.courier_id) !== String(courier.id)) throw new Error('A kapott adatlap másik futárhoz tartozik.');
    const initials=courier.name?.trim().split(/\s+/).slice(0,2).map(part=>part[0]).join('').toLocaleUpperCase('hu')||'';
    const groups=c360ProfileGroups.map(([title,fields])=>`<section class="c360-profile-card" data-profile-card="${title==='Futár adatai'?'personal':'billing'}"><h3>${title==='Futár adatai'?'Személyes adatok':'Számlázási és banki adatok'}</h3><dl>${fields.map(([label,field])=>`<div><dt>${label}</dt><dd data-c360-profile-field="${esc(field)}">${esc(profile[field]||'Nincs megadva')}</dd></div>`).join('')}</dl></section>`);
    body.innerHTML = `<div class="c360-profile-photo">${c360Portrait(courier.id,initials)}<div class="c360-profile-identity"><strong>${esc(profile.courier_name||courier.name)} · #${esc(courier.id)}</strong><div><span class="c360-profile-badge" data-profile-badge data-active="${profile.hub_profile_active!==false}">${profile.hub_profile_active===false?'Inaktív':'Aktív'}</span> <span class="c360-profile-role">${esc(profile.employment_type||profile.vat_status||'Nincs megadva')} · ${profile.hub_job_role==='coordinator'?'Koordinátor':'Futár'}</span></div></div>${canUploadPortrait?'<details class="c360-profile-photo-edit"><summary>Profilkép módosítása</summary><form><label>Profilkép <input type="file" name="portrait" accept="image/jpeg,image/png,image/webp" required></label><button type="submit" class="c360-button">Kép mentése</button><p role="status"></p></form></details>':''}</div><div class="c360-profile-grid"><div><section class="c360-profile-card" data-profile-card="access"><h3>Profil és hozzáférés</h3><p class="c360-profile-access" data-profile-access data-active="${profile.hub_profile_active!==false}">${profile.hub_profile_active===false?'PWA-hozzáférés letiltva':'PWA-hozzáférés engedélyezve'}</p><p class="c360-profile-note">Inaktív profilnál a PWA-hozzáférés tiltott, a futár nem szerepel az elszámolási listában. Az adatok megmaradnak.</p></section>${groups[0]}</div><div><section class="c360-profile-card" data-profile-card="employment"><h3>Foglalkoztatás</h3><dl><div><dt>Beosztás</dt><dd data-profile-role>${profile.hub_job_role==='coordinator'?'Koordinátor':'Futár'}</dd></div><div><dt>Besorolás</dt><dd data-profile-classification>${esc(profile.employment_type||profile.vat_status||'Nincs megadva')}</dd></div><div><dt>Munkakezdés</dt><dd data-profile-start>${esc(profile.work_start_date||'Nincs megadva')}</dd></div></dl></section>${!window.hubSuperCoordinator?groups[1]:''}</div></div>`;
    const accessCard=body.querySelector('[data-profile-card="access"]'),employmentCard=body.querySelector('[data-profile-card="employment"]'),billingCard=body.querySelector('[data-profile-card="billing"]');
    if(canEditTaxStatus){
      const activeForm=document.createElement('form');
      activeForm.className='c360-profile-edit';
      activeForm.innerHTML=`<label>Profil állapota <select name="active"><option value="true">Aktív</option><option value="false">Inaktív</option></select></label> <button class="c360-button" type="submit">Állapot mentése</button><p role="status"></p>`;
      activeForm.elements.active.value=String(profile.hub_profile_active!==false);accessCard.append(activeForm);
      activeForm.onsubmit=async event=>{event.preventDefault();const button=activeForm.querySelector('button'),status=activeForm.querySelector('[role=status]'),active=activeForm.elements.active.value==='true';
        if(!active&&profile.hub_profile_active!==false&&!window.confirm('Inaktiválod a profilt? A futár PWA-hozzáférése megszűnik, és az elszámolási listából is eltűnik.'))return;
        button.disabled=true;try{const result=await api('/api/courier360-profile',{method:'POST',body:JSON.stringify({action:'profile_active',courier:courier.id,active,expectedActive:profile.hub_profile_active!==false})});profile.hub_profile_active=result.active;status.textContent=result.active?'A profil aktív.':'A profil inaktív, a PWA-hozzáférés tiltva.';const badge=body.querySelector('[data-profile-badge]'),access=body.querySelector('[data-profile-access]');badge.dataset.active=access.dataset.active=String(result.active);badge.textContent=result.active?'Aktív':'Inaktív';access.textContent=result.active?'PWA-hozzáférés engedélyezve':'PWA-hozzáférés letiltva';if(typeof loadDailyTasks==='function')void loadDailyTasks().catch(()=>{});}catch(error){status.textContent=error.message;}finally{button.disabled=false;}};
    }
    if(canEditTaxStatus){
      const roleForm=document.createElement('form');
      roleForm.innerHTML=`<h3>Beosztás</h3><label>Beosztás <select name="jobRole"><option value="courier">Futár</option><option value="coordinator">Koordinátor</option></select></label> <button class="c360-button" type="submit">Beosztás mentése</button><p role="status">A beosztás nem módosítja az adózást vagy a PWA-jogosultságokat.</p>`;
      roleForm.elements.jobRole.value=profile.hub_job_role||'courier';c360AppendProfileEditor(employmentCard,roleForm,'Beosztás módosítása');
      roleForm.onsubmit=async event=>{event.preventDefault();const button=roleForm.querySelector('button'),status=roleForm.querySelector('[role=status]');button.disabled=true;try{const result=await api('/api/courier360-profile',{method:'POST',body:JSON.stringify({action:'job_role',courier:courier.id,role:roleForm.elements.jobRole.value,expectedRole:profile.hub_job_role||'courier'})});profile.hub_job_role=result.role;body.querySelector('[data-profile-role]').textContent=result.role==='coordinator'?'Koordinátor':'Futár';status.textContent=result.auditSaved?'Beosztás mentve.':'Beosztás mentve, a változás naplózása nem sikerült.';}catch(error){status.textContent=error.message;}finally{button.disabled=false;}};
    }
    if(canEditTaxStatus){
      const current=profile.employment_type==='efo'?'efo':/alanyi/i.test(profile.vat_status||'')?'alanyi':/áfa-alany/i.test(profile.vat_status||'')?'afas':'';
      const form=document.createElement('form');
      const month=courier360State.payload.periodStart.slice(0,7);
      form.innerHTML=`<h3>Foglalkoztatási és adózási besorolás</h3><p>Jelenlegi adat: ${esc(profile.employment_type||'nincs megadva')} · ${esc(profile.vat_status||'nincs megadva')}</p><label>Besorolás <select name="classification" required><option value="">Válassz</option><option value="efo">EFO</option><option value="alanyi">Alanyi adómentes</option><option value="afas">Áfás</option></select></label> <label data-efo-date>EFO kezdő hónap <input type="month" name="effectiveMonth" value="${esc(month)}"></label> <button class="c360-button" type="submit">Besorolás mentése</button><p role="status"></p>`;
      form.elements.classification.value=current;c360AppendProfileEditor(employmentCard,form,'Besorolás módosítása');
      const showDate=()=>{const isEfo=form.elements.classification.value==='efo';form.querySelector('[data-efo-date]').hidden=!isEfo;form.elements.effectiveMonth.required=isEfo;};form.elements.classification.onchange=showDate;showDate();
      form.onsubmit=async event=>{event.preventDefault();const button=form.querySelector('button'),status=form.querySelector('[role=status]'),isEfo=form.elements.classification.value==='efo',selectedMonth=isEfo?form.elements.effectiveMonth.value:month;button.disabled=true;try{const result=await api('/api/courier360-profile',{method:'POST',body:JSON.stringify({courier:courier.id,classification:form.elements.classification.value,month:selectedMonth,effectiveFrom:isEfo?selectedMonth+'-01':null})});status.textContent=result.snapshot==='failed'?result.message:result.snapshot==='prepared'?'Besorolás mentve; új, rejtett snapshot elkészült.':result.snapshot==='published'?'Besorolás mentve; a megnyitott elszámolás frissült.':'Besorolás mentve.';}catch(error){status.textContent=error.message;}finally{button.disabled=false;}};
    }
    c360LoadPortrait(body);
    const upload=body.querySelector('.c360-profile-photo form');
    if(upload)upload.addEventListener('submit',event=>{
      event.preventDefault();
      c360UploadPortrait(upload,courier.id,dialog);
    });
    if(canEditTaxStatus){
      const workForm=document.createElement('form');
      workForm.innerHTML=`<h3>Munkakezdés javítása</h3><label>Munkakezdés dátuma <input type="date" name="workStartDate" value="${esc(profile.work_start_date||'')}" required></label> <button class="c360-button" type="submit">Munkakezdés mentése</button><p role="status">A dátum a lojalitási bónusz számításához szükséges.</p>`;
      c360AppendProfileEditor(employmentCard,workForm,'Munkakezdés módosítása');
      workForm.onsubmit=async event=>{event.preventDefault();const button=workForm.querySelector('button'),status=workForm.querySelector('[role=status]');button.disabled=true;try{
        const result=await api('/api/courier360-profile',{method:'POST',body:JSON.stringify({action:'work_start_date',courier:courier.id,workStartDate:workForm.elements.workStartDate.value,expectedWorkStartDate:profile.work_start_date||null})});
        profile.work_start_date=result.workStartDate;body.querySelector('[data-profile-start]').textContent=result.workStartDate;status.textContent=result.auditSaved?'Munkakezdés mentve. Számold újra az elszámolást.':'Munkakezdés mentve, de a változási napló nem menthető. Számold újra az elszámolást.';
      }catch(error){status.textContent=error.message;}finally{button.disabled=false;}};
    }
    if(canEditTaxStatus && billingCard){
      const bank=document.createElement('form');bank.className='c360-profile-edit';
      bank.innerHTML=`<h3>Bankszámlaszám módosítása</h3><label>Bankszámlaszám<input name="bankAccount" inputmode="numeric" autocomplete="off" maxlength="40" value="${esc(profile.bank_account_number||'')}" required></label><button class="c360-button" type="submit">Bankszámlaszám mentése</button><p role="status"></p>`;
      c360AppendProfileEditor(billingCard,bank,'Bankszámlaszám módosítása');
      bank.onsubmit=async event=>{event.preventDefault();if(!bank.reportValidity())return;const button=bank.querySelector('button'),status=bank.querySelector('[role=status]');button.disabled=true;status.textContent='Mentés…';try{
        const result=await api('/api/courier360-profile',{method:'POST',body:JSON.stringify({action:'bank_account',courier:courier.id,bankAccount:bank.elements.bankAccount.value,expectedBankAccount:profile.bank_account_number??null})});
        profile.bank_account_number=result.bankAccount;profile.billing_data_updated_at=result.updatedAt;bank.elements.bankAccount.value=result.bankAccount;const display=body.querySelector('[data-c360-profile-field="bank_account_number"]');if(display)display.textContent=result.bankAccount;status.textContent=result.auditSaved?'A bankszámlaszám mentve.':'A bankszámlaszám mentve, de a változási napló nem menthető.';
      }catch(error){status.textContent=error.message;}finally{button.disabled=false;}};
    }
    if(canEditTaxStatus && billingCard){
      const form=document.createElement('form');
      form.className='c360-profile-edit';
      form.innerHTML=`<h3>Számlázási adatok javítása</h3>${[['company_name','Vállalkozás neve'],['company_address','Vállalkozás címe'],['tax_number','Adószám'],['billing_email','Számlázási e-mail']].map(([name,label])=>`<label>${label}<input name="${name}" maxlength="300" value="${esc(profile[name]||'')}"></label>`).join('')}<button class="c360-button" type="submit">Számlázási adatok mentése</button> <button class="c360-button" type="button" data-c360-check-tax>Adószám ellenőrzése Billingóval</button><p role="status"></p><p data-c360-tax-result role="status"></p>`;
      c360AppendProfileEditor(billingCard,form,'Számlázási adatok szerkesztése és adószám ellenőrzése');
      form.onsubmit=async event=>{event.preventDefault();const button=form.querySelector('button'),status=form.querySelector('[role=status]');button.disabled=true;
        try{const fields=Object.fromEntries(['company_name','company_address','tax_number','billing_email'].map(k=>[k,form.elements[k].value]));const result=await api('/api/courier360-profile',{method:'POST',body:JSON.stringify({action:'billing_profile',courier:courier.id,fields,expectedUpdatedAt:profile.billing_data_updated_at||null})});profile.billing_data_updated_at=result.updatedAt;Object.assign(profile,fields);for(const [field,value] of Object.entries(fields)){const display=body.querySelector(`[data-c360-profile-field="${field}"]`);if(display)display.textContent=value||'Nincs megadva';}form.querySelector('[data-c360-tax-result]').textContent='';document.dispatchEvent(new CustomEvent('hub-tax-check-updated',{detail:{courier:String(courier.id),taxNumber:fields.tax_number.trim()}}));status.textContent=result.auditSaved?'A számlázási adatok mentve.':'Az adatok mentve, de a változási napló mentése nem sikerült.';}
        catch(error){status.textContent=error.message;}finally{button.disabled=false;}};
      form.querySelector('[data-c360-check-tax]').onclick=async event=>{const button=event.currentTarget,output=form.querySelector('[data-c360-tax-result]');if(form.elements.tax_number.value.trim()!==String(profile.tax_number||'').trim()){output.textContent='Ellenőrzés előtt mentsd el az adószámot.';return;}button.disabled=true;output.textContent='Billingo-ellenőrzés folyamatban…';try{const result=await api('/api/billingo-tax-check',{method:'POST',body:JSON.stringify({action:'checkCourier',courier:String(courier.id)})});output.textContent=result.status==='valid'?'✓ Az adószám érvényes.':'Az adószám érvénytelen.';output.dataset.status=result.status;document.dispatchEvent(new CustomEvent('hub-tax-check-updated',{detail:{courier:String(courier.id),taxNumber:result.taxNumber,status:result.status,checkedAt:result.checkedAt}}));}catch(error){output.textContent=error.message;delete output.dataset.status;}finally{button.disabled=false;}};
    }
  } catch (error) {
    if (sequence === c360ProfileSequence && dialog.open && dialog.isConnected) {
      body.innerHTML = `<p role="alert">${esc(error.message)}</p>`;
    }
  }
}

const c360SearchText = text => String(text ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
const c360HubId = value => String(value ?? '').trim().match(/^(?:(?:kifli\s+)?hub(?:[ -]?id)?|courier[ -]?id)[\s:#-]*(\d{1,12})$/i)?.[1];
const c360EmbeddedCourierId = value => /\p{L}/u.test(value) ? value.match(/(?:^|\s)D?(\d{4,5})(?=\s|$)/i)?.[1] : '';
function c360CourierNameKey(value, id) {
  return c360SearchText(value).split(/\s+/).filter(word => word !== id && word !== 'd'+id).join(' ');
}

function c360ActiveQuery(value) {
  const query = c360SearchText(value).replace(/\s+/g,' ');
  if (/^(turan|turan van|dolgozik|muszakban)$/.test(query)) return 'active';
  if (query === 'nem jelent meg') return 'Nem jelent meg';
  if (query === 'csuszik') return 'Csúszik';
  if (/^(tetlen|tetel)$/.test(query)) return 'Tétlen';
  if (query === 'rakodik') return 'Rakodik';
  return '';
}
const c360SearchStates = new WeakMap();
let c360ActiveRequest;
let c360LiveTimer;

function c360ReadLive() {
  c360ActiveRequest ||= api('/api/courier360-active?scope=all').finally(() => { c360ActiveRequest = null; });
  return c360ActiveRequest;
}

function c360SearchMatches(value, form) {
  const hubId = c360HubId(value);
  const rawQuery = hubId || c360SearchText(value).replace(/^#(?=\d+$)/, '');
  const aliases=new Map((data?.courierAliases||[]).map(row=>[String(row.legacy_courier_id),String(row.canonical_courier_id)]));
  const query=aliases.get(rawQuery)||rawQuery;
  if (!query) return [];
  const daily = form?.id === 'attendance-c360-search' ? attendanceSearchOptions() : [];
  const matches = new Map();
  for (const row of [...daily,...(data?.couriers || []),...(data?.inactiveCouriers || [])]) {
    if (!/^\d{1,12}$/.test(row.courierId)) continue;
    const id=aliases.get(String(row.courierId))||String(row.courierId);
    if (hubId ? id!==query : !c360SearchText([row.courierName,id,row.searchTerms].join(' ')).includes(query)) continue;
    if (!matches.has(id)) matches.set(id,row);
  }
  return [...matches.values()].sort((a,b)=>Number(String(b.courierId)===query)-Number(String(a.courierId)===query));
}

function c360SearchRows(results, rows, active = false) {
  const aliases=new Map((data?.courierAliases||[]).map(row=>[String(row.legacy_courier_id),String(row.canonical_courier_id)]));
  const unique=new Map();
  for(const row of rows){
    const oldId=String(row.courierId),id=aliases.get(oldId)||oldId;
    const preferred=(data?.couriers||[]).find(item=>String(item.courierId)===id);
    if(!unique.has(id)||oldId===id)unique.set(id,{...row,...(preferred||{}),courierId:id});
  }
  rows=[...unique.values()];
  results.innerHTML = rows.map(row => `<button type="button" data-c360-switch="${esc(row.courierId)}" ${row.vehiclePlate ? 'data-c360-vehicle-result' : ''}>
    <span>${esc(row.courierName || 'Futár')}${active ? `<small class="c360-search-courier-status" data-status="${esc(row.status)}">${row.stale ? 'Utolsó ismert: ' : ''}${esc(row.status)}${row.warehouse ? ' · '+esc(row.warehouse) : ''}${row.stale && row.at ? ' · '+c360Date(row.at) : ''}</small>` : ''}</span><small>#${esc(row.courierId)}${row.profileInactive?' · Inaktív':''}${row.vehiclePlate?' · '+esc(row.vehiclePlate)+' · '+esc(row.lastUsedOn):''}</small>
  </button>`).join('');
  results.hidden = !rows.length;
}

function c360SearchState(form) {
  if (!c360SearchStates.has(form)) c360SearchStates.set(form,{sequence:0,expanded:false,filter:'',liveRows:[]});
  return c360SearchStates.get(form);
}

function c360DismissSearch(form) {
  const state = c360SearchState(form);
  state.expanded = false;
  form.querySelector('.c360-search-results').hidden = true;
  form.querySelector('.c360-search-status').textContent = '';
  delete form.querySelector('input').dataset.liveSearch;
}

function c360DismissOtherSearches(target) {
  for (const form of $$('.c360-search')) {
    if (!form.contains(target)) {
      c360DismissSearch(form);
      const help=form.querySelector('.c360-search-help');
      if(help)help.open=false;
    }
  }
}

function c360ShowLiveSearch(form, couriers, partial, filter) {
  const rows = couriers.filter(row=>filter === 'active' ? row.working : row.status === filter)
    .sort((a,b)=>Number(Boolean(a.stale))-Number(Boolean(b.stale)));
  const state = c360SearchState(form);
  state.liveRows = rows;
  form.dispatchEvent(new Event('c360-search-change'));
  if (!state.expanded) return;
  c360SearchRows(form.querySelector('.c360-search-results'),rows,true);
  form.querySelector('.c360-search-status').textContent = rows.length ? `${rows.length} futár${partial ? ' · Részleges adat' : ''}.`
    : partial ? 'A rendelkezésre álló forrásokban nincs friss találat.' : 'Nincs friss találat erre az állapotra.';
}

function c360RouteQuery(value) {
  const match=value.trim().match(/^(?:(?:route|túra)\s*#?\s*(\d{1,16})|#?(\d{6,16}))$/i);
  return match?.[1]||match?.[2];
}

const c360AdjustmentLabels={bonus:'Bónusz',malus:'Malusz',correction_income:'Korrekció +',correction_deduction:'Korrekció −'};

function c360AdjustmentQuery(value){
  const input=value.trim();
  if(/^(?:S|TR)-\d+$/i.test(input))return {q:input};
  const first=input.match(/^(b[oó]nusz|malu[sz]+|t[ée]tel)(?:\s+(.*))?$/i);
  const last=first?null:input.match(/^(.+?)\s+(b[oó]nusz|malu[sz]+)$/i);
  if(!first&&!last)return null;
  const label=(first?.[1]||last[2]).toLowerCase();
  return {q:first?.[2]||last?.[1]||'',type:label.startsWith('b')?'bonus':label.startsWith('m')?'malus':''};
}

function c360AdjustmentCourierId(query,form){
  const hubId=c360HubId(query);
  if(hubId)return hubId;
  const name=value=>c360SearchText(value).replace(/\b\d+\b/g,' ').replace(/\s+/g,' ').trim();
  if(!query||/^(?:#?\d+|(?:S|TR)-\d+)$/i.test(query))return null;
  const wanted=name(query);
  if(!wanted)return null;
  const daily=form.id==='attendance-c360-search'?attendanceSearchOptions():[];
  const current=courier360State.payload?.courier;
  const candidates=[...daily,...(typeof data==='undefined'?[]:data?.couriers||[]),{courierId:current?.id,courierName:current?.name}];
  const ids=new Set(candidates.filter(row=>/^\d{1,12}$/.test(row.courierId)&&name(row.courierName||'')===wanted)
    .map(row=>String(row.courierId)));
  return ids.size===1?[...ids][0]:null;
}

async function c360OpenAdjustment(id){
  const request=++c360RouteRequest;
  const dialog=$('#c360-route-dialog'),body=$('#c360-route-data');
  dialog.dataset.mode='adjustment';
  $('#c360-route-title').textContent='Bónusz- vagy malusztétel';
  body.innerHTML='<p role="status">Tétel betöltése…</p>';
  if(!dialog.open)dialog.showModal();
  try{
    const {item,versions}=await api('/api/courier360-adjustment-search?'+new URLSearchParams({id}));
    if(!dialog.open||request!==c360RouteRequest)return;
    const label=row=>c360AdjustmentLabels[row.adjustment_type]||row.adjustment_type;
    $('#c360-route-title').textContent=label(item)+' · '+item.transaction.toUpperCase();
    const history=versions.flatMap(row=>[
      {at:row.created_at,action:'Rögzítve',row},
      ...(row.updated_at&&Date.parse(row.updated_at)>Date.parse(row.created_at)&&row.updated_at!==row.deleted_at?[{at:row.updated_at,action:'Módosítva',row}]:[]),
      ...(row.deleted_at?[{at:row.deleted_at,action:'Kivezetve',row}]:[]),
    ]).sort((a,b)=>a.at.localeCompare(b.at));
    body.innerHTML=c360Pair('Futár',esc(item.name+' · #'+item.courier_id))+
      c360Pair('Hatály napja',c360Date(item.effective_date,false))+c360Pair('Összeg',huf(item.amount_huf))+
      c360Pair('Indok',esc(item.note||'—'))+
      '<h3 class="c360-gap">Változások</h3>'+
      c360Table(['Időpont','Esemény','Típus','Mentett összeg'],history.map(({at,action,row})=>[c360Date(at),action,esc(label(row)),huf(row.amount_huf)]));
  }catch(error){
    if(dialog.open&&request===c360RouteRequest)body.innerHTML=`<p role="alert">${esc(error.message)}</p>`;
  }
}

function c360DatedCourierQuery(input){
  const value=input.trim();
  const match=value.match(/^(.+?)\s+(\d{4}-\d{2}-\d{2})(?:\s*(?:–|—|\.\.|-)\s*(\d{4}-\d{2}-\d{2}))?(?:\s+t[uú]r[aá]i)?$/i);
  if(match)return {query:match[1],from:match[2],to:match[3]||match[2],profile:!match[3]};
  const today=value.match(/^(.+?)\s+t[uú]r[aá]i$/i);
  if(today)return {query:today[1],from:c360Today(),to:c360Today(),profile:false};
  return null;
}

function c360RouteSearchButtons(routes){
  return routes.map(row=>
    `<button type="button" data-c360-search-route="${esc(row.routeId)}" data-route-date="${esc(row.date)}" data-route-courier="${esc(row.courierId)}" data-route-name="${esc(row.courierName||'')}" data-route-warehouse="${esc(row.warehouse||'')}" data-route-plate="${esc(row.vehiclePlate||'')}" data-route-departure="${esc(row.departedAt||'')}" aria-haspopup="dialog">
      <span>Túra #${esc(row.routeId)}<small class="c360-search-courier-status">${esc(row.courierName||'#'+row.courierId)}${row.warehouse?' · '+esc(row.warehouse):''}</small></span><small>${c360Date(row.date,false)}</small>
    </button>`).join('');
}

async function c360RenderSearch(input, {expand = true} = {}) {
  const form = input.form;
  const state = c360SearchState(form);
  const sequence = ++state.sequence;
  if (expand) state.expanded = true;
  const results = form.querySelector('.c360-search-results');
  const status = form.querySelector('.c360-search-status');
  const filter = c360ActiveQuery(input.value);
  const changed = state.filter !== filter;
  if (changed) state.liveRows = [];
  state.filter = filter;
  form.closest('[data-c360-search-area]').querySelectorAll('[data-c360-live-filter]').forEach(button=>
    button.setAttribute('aria-pressed',String(c360ActiveQuery(button.dataset.c360LiveFilter) === filter)));
  form.dispatchEvent(new Event('c360-search-change'));
  if (filter) {
    if (state.expanded) {
      input.dataset.liveSearch = 'true';
      if (changed || !state.liveRows.length) {
        results.hidden = true;
        status.textContent = 'Élő futárstátuszok betöltése…';
      }
    }
    try {
      const {couriers, partial} = await c360ReadLive();
      if (sequence !== state.sequence || !input.isConnected) return;
      c360ShowLiveSearch(form,couriers,partial,filter);
    } catch (error) {
      if (sequence !== state.sequence || !input.isConnected) return;
      state.liveRows = [];
      form.dispatchEvent(new Event('c360-search-change'));
      if (state.expanded) {
        results.hidden = true;
        status.textContent = error.message;
      }
    }
    return;
  }
  delete input.dataset.liveSearch;
  if (!state.expanded) return;
  const dated=c360DatedCourierQuery(input.value);
  if(dated){
    c360SearchRows(results,[]);
    const {query,from,to,profile}=dated;
    const valid=date=>new Date(date).toJSON()?.slice(0,10)===date;
    if(!valid(from)||!valid(to)||from>to||Date.parse(to)-Date.parse(from)>30*86400000){
      status.textContent='Érvényes napot vagy legfeljebb 31 napos időszakot adj meg.';
      return;
    }
    const localId=c360AdjustmentCourierId(query,form);
    const id=c360HubId(query)||(/^#?\d{1,12}$/.test(query)?query.replace(/^#/,''):localId);
    status.textContent=profile?'Futár keresése…':'Túrák keresése…';
    try{
      const current=courier360State.payload?.courier;
      const local=profile&&id&&(c360SearchMatches(query,form).find(row=>String(row.courierId)===id)
        ||(String(current?.id)===id&&{courierId:id,courierName:current.name}));
      const data=local?{couriers:[local]}:await api('/api/courier360-courier-routes?'+new URLSearchParams({
        ...(id?{courier:id}:{name:query}),from,to,...(profile?{profile:'1'}:{}),
      }));
      if(sequence!==state.sequence||!state.expanded||!input.isConnected)return;
      const rows=profile?data.couriers:data.routes;
      results.innerHTML=profile?rows.map(row=>`<button type="button" data-c360-dated-profile="${esc(row.courierId)}" data-route-date="${esc(from)}">
        <span>${esc(row.courierName||'Futár')} · #${esc(row.courierId)}</span><small>${c360Date(from,false)}</small></button>`).join(''):c360RouteSearchButtons(rows);
      results.hidden=!rows.length;
      status.textContent=rows.length?(profile?'Futáradatlap megnyitása a megadott napra.':`${rows.length} túra.`):(profile?'Nem található ilyen futár.':'Nincs rögzített túra erre az időszakra.');
    }catch(error){if(sequence===state.sequence&&state.expanded&&input.isConnected)status.textContent=error.message;}
    return;
  }
  const adjustments=c360AdjustmentQuery(input.value);
  if(adjustments){
    c360SearchRows(results,[]);
    status.textContent='Bónusz- és malusztételek keresése…';
    try{
      const courierId=c360AdjustmentCourierId(adjustments.q,form);
      const params=new URLSearchParams({...adjustments,q:courierId||adjustments.q}).toString();
      if(state.adjustmentRequest?.params!==params){
        const pending={params};
        pending.promise=api('/api/courier360-adjustment-search?'+params).finally(()=>{
          if(state.adjustmentRequest===pending)state.adjustmentRequest=null;
        });
        state.adjustmentRequest=pending;
      }
      const {items}=await state.adjustmentRequest.promise;
      if(sequence!==state.sequence||!state.expanded||!input.isConnected)return;
      results.innerHTML=items.map(row=>`<button type="button" data-c360-adjustment="${esc(row.id)}" aria-haspopup="dialog">
        <span>${esc(c360AdjustmentLabels[row.adjustment_type]||row.adjustment_type)} · ${huf(row.amount_huf)}
        <small class="c360-search-courier-status">${esc(row.name)} · ${esc(row.transaction.toUpperCase())}</small></span><small>${c360Date(row.effective_date,false)}</small></button>`).join('');
      results.hidden=!items.length;
      status.textContent=items.length?`${items.length} legutóbbi találat.`:'Nincs találat a bónusz- és malusztételek között.';
    }catch(error){if(sequence===state.sequence&&state.expanded&&input.isConnected)status.textContent=error.message;}
    return;
  }
  const searchValue = input.value.trim();
  const matches = c360SearchMatches(searchValue,form);
  const embeddedId=c360EmbeddedCourierId(searchValue);
  const hubId=c360HubId(searchValue)||searchValue.match(/^#?(\d{1,12})$/)?.[1]||embeddedId;
  const needsCourier=hubId&&!matches.some(row=>String(row.courierId)===hubId);
  const routeId=c360RouteQuery(input.value);
  if(routeId||needsCourier){
    c360SearchRows(results,matches.slice(0,8));
    status.textContent=needsCourier?'Futár keresése…':'Túra keresése…';
    const [routeResult,courierResult]=await Promise.allSettled([
      routeId?api('/api/courier360-route-search?'+new URLSearchParams({route:routeId})):null,
      needsCourier?api('/api/courier360-courier-routes?'+new URLSearchParams({courier:hubId,profile:'1'})):null,
    ]);
    if(sequence!==state.sequence||!state.expanded||!input.isConnected)return;
    const routes=routeResult.value?.routes||[];
    const fromDirectory=(courierResult.value?.couriers||[]).filter(row => !embeddedId ||
      c360CourierNameKey(row.courierName,embeddedId)===c360CourierNameKey(searchValue,embeddedId));
    const couriers=[...new Map([...matches,...fromDirectory].map(row=>[String(row.courierId),row])).values()];
    c360SearchRows(results,couriers.slice(0,8));
    results.insertAdjacentHTML('afterbegin',c360RouteSearchButtons(routes));
    results.hidden=!routes.length&&!couriers.length;
    status.textContent=routes.length&&couriers.length?'Túra- és futártalálat.':
      routes.length?'Túra részletei megnyithatók.':couriers.length?'Futártalálat.':
      (courierResult.reason||routeResult.reason)?.message||'Nincs találat erre az azonosítóra.';
    return;
  }
  const plate=input.value.trim().toUpperCase().replace(/[\s-]/g,'');
  if(/^(?:[A-Z]{2}[0-9]{1,5}|[A-Z]{3,4}[0-9]{1,3})$/.test(plate) || (!matches.length && /^[A-Z]{3,4}$/.test(plate))){
    const month=c360OperationalMonth();
    c360SearchRows(results,[]);
    status.textContent='Rendszám keresése · '+monthLabel(month)+'…';
    try{
      await new Promise(resolve=>setTimeout(resolve,200));
      if(sequence!==state.sequence||!state.expanded||!input.isConnected)return;
      const {couriers}=await api('/api/courier360-vehicle-search?'+new URLSearchParams({plate,month}),{signal:AbortSignal.timeout(10000)});
      if(sequence!==state.sequence||!input.isConnected)return;
      c360SearchRows(results,couriers);
      status.textContent=couriers.length?`${couriers.length} találat · ${monthLabel(month)}.`:'Nincs találat erre a rendszámra.';
    }catch(error){if(sequence===state.sequence&&input.isConnected)status.textContent=error.name==='TimeoutError'?'A rendszámkeresés időtúllépés miatt nem sikerült. Próbáld újra.':error.message;}
    return;
  }
  c360SearchRows(results, matches.slice(0, 8));
  status.textContent = !input.value.trim() ? '' : matches.length
    ? `${matches.length} találat${matches.length > 8 ? ', az első 8 látható' : ''}.`
    : '';
  if (searchValue.length < 2 || searchValue.length > 80 || !/^\p{L}[\p{L} .'-]*$/u.test(searchValue)) return;
  if (!matches.length) status.textContent = 'Keresés a futártörzsben…';
  await new Promise(resolve => setTimeout(resolve, 220));
  if (sequence !== state.sequence || !state.expanded || !input.isConnected) return;
  try {
    const {couriers} = await api('/api/courier360-courier-routes?' + new URLSearchParams({name:searchValue,profile:'1'}));
    if (sequence !== state.sequence || !state.expanded || !input.isConnected) return;
    const combined = [...new Map([...matches,...couriers].map(row=>[String(row.courierId),row])).values()];
    c360SearchRows(results,combined.slice(0,8));
    status.textContent = combined.length ? `${combined.length} találat${combined.length>8?', az első 8 látható':''}.` :
      'Nincs ilyen nevű futár a futártörzsben.';
  } catch {
    if (sequence === state.sequence && state.expanded && input.isConnected && !matches.length) {
      status.textContent = 'A futártörzs keresése most nem érhető el.';
    }
  }
}

async function c360RefreshLive() {
  const p = courier360State.payload;
  if (!p || document.hidden || $('#courier360-page').hidden || p.date !== c360Today()) return;
  const sequence = courier360State.sequence;
  const indicator = $('#c360-live-checked');
  if (!indicator) return;
  try {
    const {couriers, partial} = await c360ReadLive();
    if (sequence !== courier360State.sequence || !indicator?.isConnected) return;
    const input = $('#c360-search-input');
    const statusFilter = c360ActiveQuery(input.value);
    if (statusFilter && input.dataset.liveSearch && document.activeElement === input) {
      c360ShowLiveSearch(input.form,couriers,partial,statusFilter);
    }
    const row = couriers.find(row=>String(row.courierId) === String(p.courier.id));
    const op = p.operational, oldRoute = op.route;
    if (row?.at) {
      const notice = $('#c360-freshness-note');
      op.fresh = !row.stale && row.source.startsWith('Kifli Hub');
      if (notice) notice.hidden = op.fresh;
      indicator.textContent = (row.stale ? 'Utolsó ismert · ' : '')+row.source+' · '+c360Date(row.at);
      Object.assign(op,{liveStatus:row.stale ? 'Utolsó ismert: '+row.status : row.status,
        currentWorking:row.stale ? null : row.working,liveSource:row.source,liveAt:row.at,liveDelay:row.stale ? null : row.delayMinutes});
      if (row.routeId) {
        const same = oldRoute?.id === row.routeId;
        op.route = {...(same ? oldRoute : {stops:[]}),id:row.routeId,warehouse:row.warehouse,active:!row.stale && row.routeActive,updatedAt:row.at,
          completedStops:row.completedStops ?? (same ? oldRoute.completedStops : null),totalStops:row.totalStops ?? (same ? oldRoute.totalStops : null),
          stopsFresh:Boolean(!row.stale && same && oldRoute.stopsFresh && row.completedStops === oldRoute.completedStops && Date.now()-Date.parse(oldRoute.stopsUpdatedAt)<1200000)};
      } else if (oldRoute) op.route = {...oldRoute,active:false,stopsFresh:false};
    } else {
      const absent = !op.attendance?.checkin_start && /didn.t come|absent|nem érkezett/i.test(op.attendance?.activity_status || '');
      indicator.textContent = absent ? 'Giriton · rögzített hiányzás · '+c360Date(op.attendance.updated_at)
        : partial ? 'A friss futáradat részlegesen érhető el.' : 'A futárról nincs friss státusz.';
      Object.assign(op,{liveStatus:absent ? 'Giriton: nem jelent meg' : 'Nincs friss státusz',currentWorking:absent ? false : null,liveDelay:null});
      if (absent) Object.assign(op,{liveSource:'Giriton',liveAt:op.attendance.updated_at});
      if (oldRoute) op.route = {...oldRoute,active:false,stopsFresh:false};
    }
    c360RefreshView(p);
    if(!p.timelineRefreshAt||Date.now()-p.timelineRefreshAt>120000){
      p.timelineRefreshAt=Date.now();
      try{const update=await api('/api/courier360?'+new URLSearchParams({courier:String(p.courier.id),date:p.date,month:p.date.slice(0,7),scope:'timeline'}));
        if(sequence===courier360State.sequence&&courier360State.payload===p&&update.date===p.date&&String(update.courier?.id)===String(p.courier.id)){
          for(const field of ['dayStatistics','routeHistory','routeEvents','attendance'])op[field]=update.operational[field];
          const tables=new Set((update.sources||[]).map(source=>source.table));p.sources=[...(p.sources||[]).filter(source=>!tables.has(source.table)),...(update.sources||[])];c360RefreshView(p);
        }
      }catch{p.timelineRefreshAt=0;}
    }
  } catch {
    if (sequence !== courier360State.sequence || !indicator?.isConnected) return;
    indicator.textContent = 'Frissítés sikertelen · utolsó ismert adatok';
    p.operational.liveStatus = 'Nincs ellenőrzött friss státusz';
    p.operational.currentWorking = null;
    p.operational.liveDelay = null;
    if (p.operational.route) Object.assign(p.operational.route,{active:false,stopsFresh:false});
    c360RefreshView(p);
  }
}

function c360RouteModalMarkup(route,courier,date,name){
  const card=(icon,label,value)=>`<div class="c360-route-metric"><span aria-hidden="true">${icon}</span><div><small>${label}</small><strong>${value}</strong></div></div>`;
  const nameLink=`<button type="button" class="c360-route-person" data-c360-route-profile="${esc(courier)}" data-route-date="${esc(date)}">${esc(name||'Futár')} · #${esc(courier)} ↗</button>`;
  const done=route.completedStops,total=route.totalStops;
  const known=Number.isFinite(Number(done))&&done!=null&&Number.isFinite(Number(total))&&total!=null&&Number(total)>0;
  const percent=known?Math.min(100,Math.max(0,Math.round(Number(done)/Number(total)*100))):null;
  const statusLabels={COMPLETED:'Teljesítve',CURRENT:'Aktuális',PENDING:'Hátralévő',UNKNOWN:'Nem ismert',REJECTED:'Elutasítva'};
  const stops=Array.isArray(route.stops)?route.stops:[];
  const rows=stops.map(row=>{const state=Object.hasOwn(statusLabels,row.state)?row.state:'UNKNOWN';return `<tr><td>${esc(row.position??'—')}</td><td class="c360-route-address"><span aria-hidden="true">⌖</span> ${esc(row.address||'Cím nincs rögzítve')}</td><td><span class="c360-route-status" data-state="${state}">${statusLabels[state]}</span></td><td>${c360Time(row.windowFrom)}–${c360Time(row.windowTo)}</td><td>${c360Time(row.estimatedArrival||row.plannedArrival)}</td><td>${c360Time(row.actualArrival)}</td><td>${esc(row.orderId||'—')}</td></tr>`}).join('');
  const validNumber=value=>value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value))&&Number(value)>=0;
  const minutes=value=>{const n=Math.round(Number(value)),hours=Math.floor(n/60),rest=n%60;return hours?`${nf.format(hours)} óra${rest?' '+nf.format(rest)+' perc':''}`:nf.format(rest)+' perc';};
  const plannedTime=validNumber(route.plannedDurationMinutes),actualTime=validNumber(route.durationMinutes),plannedKm=validNumber(route.plannedDistanceKm),actualKm=validNumber(route.distanceKm);
  const estimates=`<div class="c360-route-estimates" aria-label="Túra időtartama és távolsága"><div><small>${plannedTime?'Tervezett túraidő':actualTime?'Rögzített túraidő':'Tervezett túraidő'}</small><strong>${plannedTime?minutes(route.plannedDurationMinutes):actualTime?minutes(route.durationMinutes):'Nincs adat'}</strong>${route.plannedReturn?`<span>Tervezett visszaérkezés: ${c360Time(route.plannedReturn)}</span>`:''}</div><div><small>${plannedKm?'Tervezett távolság':actualKm?'Rögzített távolság':'Tervezett távolság'}</small><strong>${plannedKm?nf.format(route.plannedDistanceKm)+' km':actualKm?nf.format(route.distanceKm)+' km':'Nincs adat'}</strong></div></div>`;
  const more=c360Pair('Típus',esc(route.type||'Nincs adat'))+c360Pair('Távolság',route.distanceKm==null?'Nincs adat':nf.format(route.distanceKm)+' km')+c360Pair('Túraidő',route.durationMinutes==null?'Nincs adat':nf.format(route.durationMinutes)+' perc')+c360Pair('Tervezett visszaérkezés',c360Time(route.plannedReturn))+c360Pair('Visszaérkezés',c360Time(route.returnedAt))+(window.hubSuperCoordinator?'':c360Pair('Borravaló',route.tipHuf==null?'Nincs adat':huf(route.tipHuf)));
  return `<div class="c360-route-modal-layout"><div class="c360-route-metrics">${card('♙','Futár',nameLink)}${card('⌂','Raktár',esc(route.warehouse||'Nincs adat'))}${card('▱','Jármű',esc(route.vehiclePlate||'Nincs adat'))}${card('◷','Indulás',c360Time(route.departedAt))}</div>${estimates}<div class="c360-route-progress"><span class="c360-route-progress-icon" aria-hidden="true">✓</span><div><small>Teljesített címek</small><strong>${done==null?'—':esc(done)} / ${total==null?'—':esc(total)}</strong></div><div class="c360-route-progress-track" ${percent==null?'':'role="progressbar" aria-label="Teljesített címek" aria-valuemin="0" aria-valuemax="100" aria-valuenow="'+percent+'"'}><i style="width:${percent??0}%;--route-progress-lightness:${82-(percent??0)*0.42}%"></i></div><b>${percent==null?'Nincs adat':percent+'%'}</b></div><section class="c360-route-stop-panel" aria-label="Címek és rendelésazonosítók"><div class="c360-route-stop-scroll" tabindex="0"><table><thead><tr><th>Sorrend</th><th>Cím</th><th>Állapot</th><th>Időablak</th><th>Tervezett / becsült</th><th>Tényleges</th><th>Rendelés</th></tr></thead><tbody>${rows||'<tr><td colspan="7">Nincs megjeleníthető cím.</td></tr>'}</tbody></table></div></section><details class="c360-route-extra"><summary>› &nbsp; További túraadatok</summary><div>${more}</div></details></div>`;
}
let c360RouteRequest=0;
async function c360OpenRoute(id,date,courier=courier360State.id,summary={}) {
  const request=++c360RouteRequest;
  const dialog=$('#c360-route-dialog'),body=$('#c360-route-data');
  dialog.dataset.mode='route';
  const {sequence}=courier360State;
  const month=date.slice(0,7);
  $('#c360-route-title').textContent='Túra #'+id+' · '+c360Date(date,false);
  const name=summary.routeName||(courier===courier360State.id?courier360State.payload?.courier?.name:'');
  const profile=c360Pair('Futár',`<button type="button" class="c360-button" data-c360-route-profile="${esc(courier)}" data-route-date="${esc(date)}">${esc(name||'Futár')} · #${esc(courier)} ↗</button>`);
  body.innerHTML=profile+c360Pair('Raktár',esc(summary.routeWarehouse||'—'))+
    c360Pair('Jármű',esc(summary.routePlate||'—'))+c360Pair('Indulás',c360Time(summary.routeDeparture))+
    '<p role="status">Túraadatok betöltése…</p>';
  if(!dialog.open)dialog.showModal();
  try {
    const result=await api('/api/courier360?'+new URLSearchParams({courier,date,month,route:id,scope:'route'}));
    if(sequence!==courier360State.sequence||!dialog.open||!dialog.isConnected||request!==c360RouteRequest)return;
    const route=result.route;
    if(result.courierId!==courier||result.date!==date||route?.id!==id)throw Error('Eltérő túraadatok érkeztek.');
    body.innerHTML=c360RouteModalMarkup(route,courier,date,name);
  } catch(error) {
    if(sequence===courier360State.sequence&&dialog.open&&request===c360RouteRequest)body.innerHTML=profile+`<p role="alert">${esc(error.message)}</p>`;
  }
}

function c360RefreshView(p) {
  if ($('#c360-route-dialog')?.open || $('#c360-performance-dialog')?.open || $('#c360-profile-dialog')?.open || $('#c360-day-dialog')?.open) return;
  const content = $('#c360-live-content');
  const profile = $('#c360-profile-rail');
  if (profile && !profile.contains(document.activeElement) && !profile.querySelector('details[open]')) {
    const photo=profile.querySelector('[data-c360-portrait]');
    profile.innerHTML = c360Profile(p);
    if(photo)profile.querySelector('[data-c360-portrait]')?.replaceWith(photo);
  }
  if (content && !content.contains(document.activeElement)) {
    content.innerHTML = c360Live(p);
    c360MarkCalendar();
  }
}

let c360DayRequest = 0;
let c360DayOpener;
function c360CloseDay() {
  $('#c360-day-dialog').close();
  if (c360DayOpener?.isConnected) c360DayOpener.focus();
  c360DayOpener = null;
}

function c360HistoryTime(at) {
  if (!at?.value) return {day:'Ismeretlen időpont',time:'—'};
  if (at.local) return {day:at.value.slice(0,10),time:at.value.slice(11,16)};
  const d=new Date(at.value);if(!Number.isFinite(d.getTime()))return {day:'Ismeretlen időpont',time:'—'};
  return {day:new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Budapest',year:'numeric',month:'2-digit',day:'2-digit'}).format(d),time:new Intl.DateTimeFormat('hu-HU',{timeZone:'Europe/Budapest',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(d)};
}
function c360RenderShiftHistory(history) {
  if(!history)return '<p class="c360-history-warning">A műszaktörténet jelenleg nem érhető el.</p>';
  const missing=Object.entries(history.availability||{}).filter(([,ok])=>!ok).map(([name])=>name);
  const shifts=history.shifts||[];
  const states=['muszakpro','hub','giriton'],labels=['MűszakPro','Hub','Giriton'];
  const cards=states.map((source,i)=>{
    const values=[...new Set(shifts.map(shift=>shift.states?.[source]).filter(Boolean))];
    const summary=values.length===1?values[0]:values.length>1?'Műszakonként eltér':'Nincs igazolt adat';
    return `<div class="c360-history-summary-card" data-source="${source}"><span class="c360-history-summary-icon">${['▦','◇','↗'][i]}</span><div><strong>${labels[i]}</strong><small>${esc(summary)}</small></div></div>`;
  }).join('');
  const panels=shifts.map(shift=>{
    const days=new Map();
    for (const event of (shift.events||[])) {
      const {day,time}=c360HistoryTime(event.at);
      if (!days.has(day)) days.set(day,[]);
      const sourceLink=event.url?` <a href="${esc(event.url)}" target="_blank" rel="noopener noreferrer">Napló megnyitása ↗</a>`:'';
      days.get(day).push(`<li class="c360-history-event" data-kind="${esc(event.type||'neutral')}"><span class="c360-history-dot"></span><time>${esc(time)}</time><div><strong>${esc(event.label)}</strong><small>${esc(event.source)}${event.detail?' · '+esc(event.detail):''}${sourceLink}</small></div></li>`);
    }
    const events=[...days].map(([day,items])=>`<section class="c360-history-day"><div class="c360-history-date"><button type="button" class="c360-history-date-button" data-c360-toggle-history-day aria-expanded="true">▣ &nbsp;${esc(day)} <span class="c360-history-chevron" aria-hidden="true">▾</span> <span class="c360-history-toggle-label">Összecsukás</span></button></div><ol>${items.join('')}</ol></section>`).join('');
    return `<details class="c360-history-card" open><summary class="c360-history-card-header"><span class="c360-history-card-icon">▣</span><h3>${esc(shift.warehouse)} · ${esc(shift.time)}</h3><span class="c360-history-card-toggle"><span class="open-label">Összecsukás ▴</span><span class="closed-label">Kinyitás ▾</span></span></summary><div class="c360-history-card-content"><div class="c360-history-source-states">${states.map((source,i)=>`<span><b>${labels[i]}:</b> ${esc(shift.states?.[source]||'Nincs igazolt adat')}</span>`).join('')}</div>${events||'<p>Nincs időbélyeges esemény.</p>'}</div></details>`;
  }).join('');
  const unassigned=(history.unmatched||[]).length?`<details class="c360-history-warning"><summary>${history.unmatched.length} esemény nem rendelhető biztosan műszakhoz – részletek</summary><ol>${history.unmatched.map(event=>{const {day,time}=c360HistoryTime(event.at);return `<li><strong>${esc(day)} · ${esc(time)} · ${esc(event.label)}</strong><br>${esc(event.source)}${event.detail?' · '+esc(event.detail):''}</li>`}).join('')}</ol></details>`:'';
  return `<div class="c360-history-summary">${cards}</div>${missing.length?`<p class="c360-history-warning">Nem teljesek az adatok: ${esc(missing.join(', '))}. Az üres adat nem jelent törlést.</p>`:''}${unassigned}${panels||'<div class="empty">Ehhez a naphoz nincs biztosan azonosítható műszaktörténet.</div>'}<p class="c360-history-note">Az észlelés ideje nem feltétlenül a foglalás vagy törlés tényleges időpontja. A régebbi kísérleteket csak a megőrzött naplók tartalmazzák.</p>`;
}

async function c360OpenDay(button) {
  const dialog = $('#c360-day-dialog');
  const body = $('#c360-day-data');
  const {c360Day:date} = button.dataset;
  const {id,month} = courier360State;
  const sequence = ++c360DayRequest;
  c360DayOpener = button;
  $('#c360-day-title').textContent = 'Napi műszaktörténet';
  $('#c360-day-date').textContent = c360Date(date,false);
  const freshness = $('#c360-day-freshness');
  freshness.textContent = '';
  body.innerHTML = '<p role="status">Napi adatok betöltése…</p>';
  if (!dialog.open) dialog.show();
  body.scrollTop = 0;
  dialog.querySelector('[data-c360-close-day]').focus();
  try {
    const payload = await api('/api/courier360?' + new URLSearchParams({courier:id,date,month,scope:'day'}));
    if (sequence !== c360DayRequest || !dialog.open || !dialog.isConnected) return;
    if (payload.date !== date || String(payload.courier?.id) !== id) throw Error('A kapott adatok másik futárhoz vagy naphoz tartoznak.');
    const op = payload.operational;
    const shifts = op.shifts.filter(row=>row.date===date);
    const routes = op.dayStatistics || [];
    const updatedAt = [
      op.lastSourceAt, op.attendance?.updated_at,
      ...shifts.map(row=>row.updatedAt),
      ...routes.map(row=>row.source_updated_at),
    ].reduce((latest,value)=>Math.max(latest,Date.parse(value)||0),0);
    freshness.textContent = 'Utolsó adatfrissítés · '+c360Date(updatedAt||null);
    body.innerHTML = `${c360RenderShiftHistory(payload.shiftHistory)}
      <details class="c360-history-extra"><summary>Jelenlét és napi események</summary>
      <section><h3>Jelenlét és túrák</h3>
        ${c360Pair('Jelenlét',esc(op.attendance?.activity_status || 'Nincs rögzítve'))}
        ${c360Pair('Belépés / kilépés',`${c360Time(op.attendance?.checkin_start)} / ${c360Time(op.attendance?.checkin_end)}`)}
        ${routes.length ? c360Table(['Túra','Indulás','Visszaérkezés'],routes.map(row=>[esc(row.route_id),c360Time(row.departed_at),c360Time(row.returned_at)])) : op.route?.id ? c360Pair('Túra',esc(op.route.id)) : ''}
      </section><section><h3>Napi események</h3>${c360Timeline(op.logs)}</section></details>`;
  } catch (error) {
    if (sequence === c360DayRequest && dialog.open && dialog.isConnected) body.innerHTML = `<p role="alert">${esc(error.message)}</p>`;
  }
}

async function c360SwitchCourier(id, form, vehicle = false) {
  if (vehicle && form?.id === 'attendance-c360-search') return openAttendanceCourier(id,'cars');
  if (form?.id !== 'attendance-c360-search') rememberPinnedCourier();
  if (vehicle) courier360State.tab='cars';
  if (form?.id === 'attendance-c360-search') return openAttendanceCourier(id);
  courier360State.id = String(id);
  updatePinnedCourierSelection();
  await loadCourier360();
  if (!$('#courier360-page').hidden && courier360State.id === String(id) && document.activeElement === document.body) {
    $('#c360-search-input').focus();
  }
}

function c360CanSeeTab(key){return !(window.hubSuperCoordinator&&key==='finance')&&(key!=='forecast'||window.hubIsAdmin===true);}
function c360Forecast(){return `<div class="c360-forecast"><header><div><h3>Pénzügyi előrejelzés</h3><p>Kizárólag adminisztrátoroknak · API-szinkronból számolt, nem végleges adat</p></div><button type="button" class="c360-button" data-c360-forecast-refresh>Adatok újraolvasása</button></header><div data-c360-forecast-result role="status">Előrejelzés betöltése…</div></div>`;}
function c360ForecastBreakdown(row){
  if(!row)return {html:'',balanced:false};
  const income=[],expense=[];
  const add=(name,value,direction=1)=>{const entry={name,value:value==null||!Number.isFinite(Number(value))?null:Number(value)*direction};(direction===-1?expense:income).push(entry);};
  const signed=(name,value)=>{if(value==null||!Number.isFinite(Number(value))){income.push({name,value:null});return;}const v=Number(value);(v<0?expense:income).push({name,value:v});};
  add('Alapdíj',row.baseFeeHuf);add('Késedelmi bónusz',row.delayBonusHuf);add('Túramegfelelés',row.complianceBonusHuf);add('Címbónusz',row.extraBonusHuf);add('Lojalitás',row.loyaltyBonusHuf);add('Ügyfélértékelés',row.customerRatingBonusHuf);add('Borravaló',row.tipHuf);add('Körbónusz',row.bonus);
  add('Autóhasználat',row.vehicleUsageFeeHuf,-1);add('Eszközhasználat',row.deviceFeeHuf,-1);add('Fizetési előleg',row.activeAdvanceHuf,-1);add('Körmalusz',row.malus,-1);signed('ATM / KP hatás',row.atmEffectHuf);signed('Egyéb tételek és korrekciók',row.otherEffectHuf);
  const entries=[...income,...expense],incomplete=entries.some(item=>item.value==null);
  const sum=entries.reduce((a,item)=>a+(item.value??0),0),final=row.finalAmountHuf==null?null:Number(row.finalAmountHuf);
  const balanced=!incomplete&&Number.isFinite(final)&&Math.abs(final-sum)<0.51;
  const panel=(name,items,tone)=>`<article class="c360-forecast-group" data-tone="${tone}"><h3><span aria-hidden="true">${tone==='income'?'◈':'▱'}</span> ${name}</h3><div>${items.map(item=>`<div class="c360-forecast-line"><span>${esc(item.name)}</span><strong>${item.value==null?'Nincs adat':(item.value>0?'+':'')+huf(item.value)}</strong></div>`).join('')}</div><footer><span>${name} összesen</span><strong>${incomplete?'Hiányos adat':huf(items.reduce((sum,item)=>sum+item.value,0))}</strong></footer></article>`;
  return {html:`<div class="c360-forecast-groups">${panel('Bevétel',income,'income')}${panel('Kiadás',expense,'expense')}</div>`,balanced,incomplete};
}
function c360ForecastSyncLabel(sync){const labels={success:'Napi pénzügyi szinkron sikeres',running:'Napi pénzügyi szinkron folyamatban',failed:'A legutóbbi napi szinkron sikertelen',stale:'A napi szinkron adata régi',unknown:'A napi szinkron állapota nem ismert'};const state=Object.hasOwn(labels,sync?.state)?sync.state:'unknown';return {state,label:labels[state]};}
let c360ForecastRequest=0;
async function c360LoadForecast(p){
  if(!window.hubIsAdmin)return;
  const target=$('#c360-section-forecast [data-c360-forecast-result]'),request=++c360ForecastRequest,sequence=courier360State.sequence,month=c360OperationalMonth();
  if(!target)return;target.textContent='Előrejelzés betöltése…';
  try{
    const result=await api('/api/courier360-finance-forecast?'+new URLSearchParams({courier:p.courier.id,month}));
    if(!window.hubIsAdmin||sequence!==courier360State.sequence||request!==c360ForecastRequest||!target.isConnected||courier360State.payload!==p)return;
    if(String(result.courier)!==String(p.courier.id)||result.month!==month)throw Error('Eltérő előrejelzési adatok érkeztek.');
    const row=result.row,amount=value=>value==null?'Nem számolható':huf(value);
    const details=row?renderHubExcelFinanceCards(row,month,{esc,huf},false):'<p>Ehhez a hónaphoz nincs számolható API-adat.</p>';
    const breakdown=c360ForecastBreakdown(row),sync=c360ForecastSyncLabel(result.sync);
    const projectedNote=result.projected==null?'A hónap végi becslés a rendelkezésre álló adatokból nem készíthető el.':`${result.elapsedDays} / ${result.daysInMonth} naptári nap alapján; becsült további útalap és bónusz: ${huf(result.projectedChange)}.`;
    const dateLabel=result.elapsedDays&&result.daysInMonth?`${result.elapsedDays} / ${result.daysInMonth} nap`:'Nincs adat';
    const elapsed=result.elapsedDays&&result.daysInMonth?Math.min(100,Math.max(0,result.elapsedDays/result.daysInMonth*100)):0;
    const mismatch=row&&!breakdown.balanced?'<p class="c360-forecast-discrepancy">A forrás hiányos vagy az összesítő és a részletek eltérnek; ellenőrizd a részletes tételeket.</p>':'';
    const unpriced=row?.unpricedRoutes?.length?`<details class="c360-forecast-discrepancy"><summary>Árazatlan túrák · ${row.unpricedRoutes.length} db</summary><ul>${row.unpricedRoutes.map(route=>`<li>${esc(route.day)} · #${esc(route.routeId)} · ${esc(route.vehiclePlate||'Nincs rendszám')} · ${esc(route.pricingRouteType||'Ismeretlen típus')}</li>`).join('')}</ul><p>Ellenőrizd a rendszámhoz és túratípushoz tartozó díjparaméterek érvényességét.</p></details>`:'';
    target.innerHTML=`<div class="c360-forecast-sync" data-state="${sync.state}"><span class="c360-forecast-sync-dot" aria-hidden="true"></span><strong>${sync.label}</strong><span>Utolsó sikeres napi futás: ${result.sync?.lastSuccessAt?c360Date(result.sync.lastSuccessAt):'Nincs igazolt adat'}</span><small>Automatikus napi job</small></div><p class="c360-forecast-meta">${esc(month)} · Forrás: API-szinkron · Futáradat frissítése: ${result.updatedAt?c360Date(result.updatedAt):'Nincs adat'}</p><div class="c360-forecast-summary"><article><span class="c360-forecast-card-icon" aria-hidden="true">◈</span><div><span>Eddig számított összeg</span><strong>${amount(result.actual)}</strong><small>Az eddig rögzített pénzügyi tételek alapján</small></div></article><article><span class="c360-forecast-card-icon" aria-hidden="true">▦</span><div><span>Hónap végére becsült összeg</span><strong>${amount(result.projected)}</strong><small>Nem végleges becslés · ${esc(projectedNote)}</small></div></article></div><div class="c360-forecast-progress"><div><span>✓ &nbsp; Teljesített körök: <strong>${esc(row?.completed??'—')}</strong></span><span>▦ &nbsp; Eltelt idő: <strong>${dateLabel}</strong></span></div><div class="c360-forecast-progress-track" aria-hidden="true"><i style="width:${elapsed}%"></i></div></div>${breakdown.html}${mismatch}${unpriced}<div class="c360-forecast-warning"><strong>A becslés feltételei és hiányzó adatai</strong><ul>${(result.warnings||[]).map(warning=>`<li>${esc(warning)}</li>`).join('')}</ul></div><details class="c360-forecast-details"><summary>Részletes pénzügyi tételek megnyitása</summary>${details}</details>`;
  }catch(error){if(window.hubIsAdmin&&sequence===courier360State.sequence&&request===c360ForecastRequest&&target.isConnected)target.innerHTML=`<p role="alert">${esc(error.message||'Az előrejelzés nem tölthető be.')}</p>`;}
}
const c360TabContent = {live:c360Live,cars:c360Cars,routes:c360Routes,statistics:c360Statistics,finance:c360Finance,forecast:c360Forecast,complaints:c360Complaints,logs:c360Logs};
let c360SectionObserver;
function c360EnsureSection(tab){
  const section=$('#c360-section-'+tab),p=courier360State.payload;
  if(!section||!p||section.dataset.loaded==='true')return;
  section.dataset.loaded='true';
  if(['cars','routes','statistics'].includes(tab))c360LoadMonthlyTab(p,tab);
  if(tab==='forecast')c360LoadForecast(p);
  if(tab==='finance'){c360LoadFinanceDetails(p);c360LoadHubExcelFinance(p);c360LoadFinanceWorkflow(p);c360ObserveFinanceSticky();}
  if(tab==='live')c360LoadCalendar();
}
function c360WatchSections(){
  c360SectionObserver?.disconnect();
  const sections=[...document.querySelectorAll('#courier360-page [data-c360-section]')];
  if(typeof IntersectionObserver==='undefined'){sections.forEach(section=>c360EnsureSection(section.dataset.c360Section));return;}
  c360SectionObserver=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){c360EnsureSection(entry.target.dataset.c360Section);c360SectionObserver?.unobserve(entry.target);}},{rootMargin:'300px 0px'});
  sections.forEach(section=>c360SectionObserver.observe(section));
}
async function c360RefreshComplaints(p){
  if(p.complaintsRefreshing)return;p.complaintsRefreshing=true;
  try{const result=await api('/api/courier360?'+new URLSearchParams({courier:p.courier.id,date:p.date,month:p.periodStart.slice(0,7),operationalMonth:c360OperationalMonth()}));
    const body=$('#c360-section-complaints [data-c360-section-body]');
    if(courier360State.payload===p&&body?.isConnected&&!body.contains(document.activeElement)&&Array.isArray(result.complaints)){p.complaints=result.complaints;body.innerHTML=c360Complaints(p);}
  }catch{}finally{p.complaintsRefreshing=false;}
}

function c360SelectTab(tab) {
  if(!c360CanSeeTab(tab))return;
  if (!Object.hasOwn(c360TabContent,tab) || !courier360State.payload) return;
  $('#c360-day-dialog')?.close();
  c360DayOpener=null;
  courier360State.tab=tab;
  $$('.c360-tabs button').forEach(button=>{
    const active = button.dataset.c360Go === tab;
    button.classList.toggle('active',active);
    button.setAttribute('aria-pressed',String(active));
  });
  c360EnsureSection(tab);
  $('#c360-section-'+tab)?.scrollIntoView({block:'start',behavior:'smooth'});
  if(tab==='live')c360RefreshLive();
  if(tab==='complaints')c360RefreshComplaints(courier360State.payload);
}

function c360SectionNav(p,active){
  const icons={live:'◉',cars:'▱',routes:'♧',statistics:'▥',finance:'◈',forecast:'▥',complaints:'⚠',logs:'▤'};
  return `<nav class="c360-section-nav" aria-label="Futár 360 navigáció"><span class="c360-section-brand"><b aria-hidden="true">⬡</b> JITT Hub Futár 360</span><div class="c360-section-links">${c360Tabs.filter(([key])=>c360CanSeeTab(key)).map(([key,label])=>`<button type="button" class="c360-section-link ${key===active?'active':''}" data-c360-go="${key}" ${key===active?'aria-current="location"':''}><span aria-hidden="true">${icons[key]}</span> ${label}</button>`).join('')}</div><button type="button" class="c360-section-person" data-c360-profile aria-label="Futár adatlapja">● &nbsp; ${esc(p.courier.name)} #${esc(p.courier.id)} &nbsp;⌄</button></nav>`;
}
function renderCourier360(){
  const p=courier360State.payload;if(!p)return;
  const root=$('#courier360-page');
  root.dataset.c360View='live';
  root.innerHTML=`<div class="c360-sticky-heading">${c360Header(false,true)}
    <header class="c360-identity"><div><p class="crumb">FUTÁR 360°</p><h2><button type="button" class="c360-name-button" data-c360-profile aria-haspopup="dialog" title="Futár adatlapja">${esc(p.courier.name)}</button></h2></div>
      <div class="c360-controls"><label>Operatív nap <input type="date" id="c360-date" value="${esc(courier360State.date)}"></label><button type="button" class="c360-button" data-c360-yesterday>Tegnap</button><label>Operatív hónap <input type="month" id="c360-operational-month" value="${esc(c360OperationalMonth())}"></label><label>Elszámolási hónap <input type="month" id="c360-month" value="${esc(courier360State.month)}"></label></div></header>
    <nav class="c360-tabs" aria-label="Futáradatok"><span class="c360-nav-brand"><span aria-hidden="true">⬡</span> JITT Hub Futár 360</span>${c360Tabs.filter(([key])=>c360CanSeeTab(key)).map(([key,label])=>`<button type="button" class="c360-tab ${courier360State.tab===key?'active':''}" aria-pressed="${courier360State.tab===key}" data-c360-go="${key}">${label}</button>`).join('')}</nav></div>
    ${!window.hubSuperCoordinator&&(p.legacyAliases||[]).length?`<div class="notice">Korábbi azonosítóhoz tartozó előzmények: ${(p.legacyAliases||[]).map(alias=>`<button type="button" class="c360-button" data-c360-legacy="${esc(alias.legacy_courier_id)}">#${esc(alias.legacy_courier_id)} előzmények</button>`).join(' ')}</div>`:''}
    <small id="c360-live-checked" aria-live="polite" ${p.date===c360Today() ? '' : 'hidden'}></small>
    ${p.sources.some(s=>!s.available)?'<div class="notice">Egyes források nem érhetők el. A hiányzó adatokat külön jelöljük; részletek a Dokumentumok és napló fülön.</div>':''}
    <div class="c360-notice" id="c360-freshness-note" ${!p.operational.fresh ? '' : 'hidden'}>A régebbi túra- és címadatok az utolsó ismert állapotot mutatják.</div>
    <div class="c360-section-stack">
      <section id="c360-section-live" data-c360-section="live"><div class="c360-view-heading">${c360TabHeading('live')}</div>${c360SectionNav(p,'live')}<div class="c360-dashboard"><div id="c360-live-content">${c360Live(p)}</div><aside class="c360-profile" id="c360-profile-rail" aria-label="Futárprofil és teljesítés">${c360Profile(p)}</aside></div><details class="panel c360-live-performance"><summary>Havi teljesítés és mutatók</summary><div id="c360-performance-data">${c360Performance(c360PerformancePayload(p))}</div><p id="c360-performance-update" class="c360-source" role="status">${esc(c360PerformanceMessage())}</p></details></section>
      ${c360Tabs.filter(([key])=>key!=='live'&&c360CanSeeTab(key)).map(([key])=>`<section id="c360-section-${key}" data-c360-section="${key}"><div class="c360-view-heading">${c360TabHeading(key)}</div>${c360SectionNav(p,key)}<div data-c360-section-body ${key==='finance'?'class="c360-content"':''}>${c360TabContent[key](p)}</div></section>`).join('')}
    </div>
    <dialog id="c360-email-dialog" class="c360-profile-dialog" aria-labelledby="c360-email-title">
      <header><h2 id="c360-email-title">E-mail küldése · ${esc(p.courier.name)}</h2><form method="dialog"><button class="c360-button">Bezárás</button></form></header>
      <form data-c360-email-form><p>Címzett: <strong data-c360-email-recipient>Betöltés…</strong></p><label>Tárgy <input name="subject" maxlength="200" required></label><label>Üzenet <textarea name="body" maxlength="20000" required></textarea></label><p role="status" data-email-result></p><button class="c360-button" type="submit">E-mail sorba állítása</button></form><section><h3>E-mail napló</h3><div data-c360-email-log>Betöltés…</div></section>
    </dialog>
    <dialog id="c360-status-dialog" class="c360-profile-dialog" aria-labelledby="c360-status-title">
      <header><h2 id="c360-status-title">Elszámolási státusz · ${esc(p.courier.name)}</h2><form method="dialog"><button class="c360-button">Bezárás</button></form></header>
      ${p.periodStart==='2026-11-01'?c360NovemberStatusDialog(p):`<form data-c360-status-form><p>${esc(courier360State.month)} · #${esc(p.courier.id)}</p>
        <label>Új állapot <select name="target">${[['settlement_wait','Elszámolás elfogadására vár'],['tig_wait','Teljesítés-összesítő elkészítésére vár'],['tig_accept','Teljesítés-összesítő áttekintésre vár'],['invoice_upload','Számlafeltöltésre vár'],['invoice_check','Számlaellenőrzésre vár'],['payment_wait','Kifizetésre vár']].filter(([key])=>!p.payment?.efo||!['invoice_upload','invoice_check'].includes(key)).map(([value,label])=>`<option value="${value}">${label}</option>`).join('')}</select></label>
        <label>Módosítás indoka <textarea name="note" required maxlength="2000"></textarea></label>
        <p>A státuszváltás az adott havi folyamatot állítja át, és lezárja annak nyitott elszámolási reklamációit. A havi PWA-láthatóságot nem módosítja.</p>
        <p role="status" data-c360-status-result></p><button class="c360-button" type="submit">Státusz mentése</button>
      </form>`}
    </dialog>
    <dialog id="c360-finance-dialog" class="c360-profile-dialog c360-day-dialog c360-finance-dialog" aria-labelledby="c360-finance-title">
      <header><h2 id="c360-finance-title"></h2><form method="dialog"><button class="c360-button" autofocus>Bezárás</button></form></header>
      <div id="c360-finance-detail"></div>
    </dialog>
    <dialog id="c360-performance-dialog" class="c360-profile-dialog c360-day-dialog" aria-labelledby="c360-performance-title">
      <header><h2 id="c360-performance-title"></h2><form method="dialog"><button class="c360-button" autofocus>Bezárás</button></form></header>
      <div id="c360-performance-detail"></div>
    </dialog>
    <dialog id="c360-day-dialog" class="c360-profile-dialog c360-day-dialog" aria-labelledby="c360-day-title">
      <header><span class="c360-history-title-icon" aria-hidden="true">▦</span><div class="c360-history-title"><h2 id="c360-day-title"></h2><p>${esc(p.courier.name)} · #${esc(p.courier.id)} · <span id="c360-day-date"></span></p><p id="c360-day-freshness" class="c360-source"></p></div>
        <button type="button" class="c360-button" data-c360-close-day>× &nbsp; Bezárás</button></header>
      <div id="c360-day-data" role="region" aria-label="Napi részletek" tabindex="0"></div>
    </dialog>
    <dialog id="c360-advance-dialog" class="c360-profile-dialog c360-day-dialog c360-finance-dialog" aria-labelledby="c360-advance-title">
      <header><h2 id="c360-advance-title">Fizetési előleg · ${esc(p.courier.name)}</h2><form method="dialog"><button class="c360-button" autofocus>Bezárás</button></form></header>
      <p role="status" data-advance-status></p><div data-advance-body></div>
    </dialog>
    <dialog id="c360-profile-dialog" class="c360-profile-dialog" aria-labelledby="c360-profile-dialog-title">
      <header><h2 id="c360-profile-dialog-title">Futár adatlapja</h2><form method="dialog"><button class="c360-button" autofocus>Bezárás</button></form></header>
      <div id="c360-profile-data"></div>
    </dialog>`;
  c360WatchSections();
  c360EnsureSection(courier360State.tab);
  c360LoadPortrait(root);
  c360ObserveFinanceSticky();
  if(courier360State.tab!=='live')requestAnimationFrame(()=>$('#c360-section-'+courier360State.tab)?.scrollIntoView({block:'start'}));
}
let c360PerformanceRefreshPending=null;
let c360PerformanceRefreshData=null;
function c360PerformanceMessage() {
  return c360PerformanceRefreshData?.sequence===courier360State.sequence ? c360PerformanceRefreshData.message : '';
}
function c360PerformancePayload(p) {
  const refresh=c360PerformanceRefreshData;
  if (!refresh || refresh.sequence!==courier360State.sequence) return p;
  return {...p,...refresh.values};
}
async function c360RefreshPerformance() {
  const {id,date,month,sequence,payload}=courier360State;
  const operationalMonth=c360OperationalMonth();
  const root=$('#c360-performance-data');
  if (!root || !payload || document.hidden || $('#courier360-page').hidden || c360PerformanceRefreshPending===sequence) return;
  c360PerformanceRefreshPending=sequence;
  try {
    const result=await api('/api/courier360?'+new URLSearchParams({courier:id,date,month,operationalMonth,scope:'performance'}));
    if (sequence!==courier360State.sequence) return;
    if (result.courierId!==id || result.performancePeriodStart!==operationalMonth+'-01') throw Error('Eltérő futár vagy hónap.');
    const previous=c360PerformancePayload(payload);
    const sameMonth=previous.performancePeriodStart===result.performancePeriodStart;
    c360PerformanceRefreshData={sequence,message:result.monthlyPerformance===null || result.performanceAdjustments===null || (!window.hubSuperCoordinator && result.hourlyRate===null)
      ? 'Részleges frissítés. A korábbi elérhető adatok látszanak.' : '',values:{
      performancePeriodStart:result.performancePeriodStart,
      monthlyPerformance:result.monthlyPerformance??(sameMonth?previous.monthlyPerformance:null),
      performanceAdjustments:result.performanceAdjustments??(sameMonth?previous.performanceAdjustments:null),
      hourlyRate:result.hourlyRate??(sameMonth?previous.hourlyRate:null),
    }};
    const target=$('#c360-performance-data');
    const html=c360Performance(c360PerformancePayload(payload));
    if (target && target.innerHTML!==html) target.innerHTML=html;
    $('#c360-performance-update').textContent=c360PerformanceMessage();
  } catch {
    if (sequence===courier360State.sequence) {
      const values=c360PerformancePayload(payload);
      c360PerformanceRefreshData={sequence,values:{performancePeriodStart:values.performancePeriodStart,monthlyPerformance:values.monthlyPerformance,performanceAdjustments:values.performanceAdjustments,hourlyRate:values.hourlyRate},
        message:'A frissítés sikertelen. A korábbi adatok látszanak.'};
      $('#c360-performance-update').textContent=c360PerformanceMessage();
    }
  } finally {
    if (c360PerformanceRefreshPending===sequence) c360PerformanceRefreshPending=null;
  }
}

async function openCourier360(id,{date,month,tab,backLabel='Vissza a futárlistához'}={}){
  rememberPinnedCourier();
  const isNew=courier360State.id!==String(id);
  if($('#courier360-page').hidden)courier360State.previousScroll=window.scrollY;
  courier360State.id=String(id);if(isNew){courier360State.tab='live';courier360State.date=c360DefaultDayForMonth(c360OperationalMonth())}
  if(date){
    courier360State.date=date;
    courier360State.operationalMonth=date.slice(0,7);
  }
  courier360State.month=month||'';
  courier360State.calendarMonth=courier360State.date.slice(0,7);
  if(tab)courier360State.tab=tab;
  courier360State.backLabel=backLabel;
  $('#courier360-page').hidden=false;$('#app').classList.add('courier360-open');window.scrollTo(0,0);
  updatePinnedCourierSelection();
  if (!c360LiveTimer) c360LiveTimer=setInterval(()=>{c360RefreshLive();c360RefreshPerformance();if(courier360State.payload)c360LoadHubExcelFinance(courier360State.payload)},30000);
  await loadCourier360();
}
async function loadCourier360({search=''}={}){
  const sequence=++courier360State.sequence;
  c360CalendarShifts=null;
  $('#courier360-page').innerHTML=`${c360Header(true)}<div class="empty" role="status">Futáradatok betöltése…</div>`;
  try{
    const {id,date,month}=courier360State;
    const p=await api('/api/courier360?'+new URLSearchParams({courier:id,date,month,operationalMonth:c360OperationalMonth()}));
    if(sequence!==courier360State.sequence)return;
    courier360State.month=p.periodStart.slice(0,7);
    courier360State.payload=p;renderCourier360();c360RefreshLive();c360RefreshPerformance();
    if(search){
      const input=$('#c360-search-input');
      input.value=search;
      c360RenderSearch(input);
    }
  }catch(error){if(sequence!==courier360State.sequence)return;$('#courier360-page').innerHTML=`${c360Header()}<div class="notice" role="alert">${esc(error.message)}</div>`}
}
function closeCourier360(){c360SectionObserver?.disconnect();rememberPinnedCourier();courier360State.sequence++;clearInterval(c360LiveTimer);c360LiveTimer=null;c360CalendarShifts=null;c360DayOpener=null;$('#c360-route-dialog')?.close();$('#c360-performance-dialog')?.close();$('#c360-day-dialog')?.close();$('#c360-profile-dialog')?.close();$('#c360-advance-dialog')?.close();$('#courier360-page').hidden=true;$('#app').classList.remove('courier360-open');updatePinnedCourierSelection();window.scrollTo(0,courier360State.previousScroll)}
document.addEventListener('click',event=>{
  const historyToggle=event.target.closest('[data-c360-toggle-history-day]');
  if(historyToggle){const list=historyToggle.closest('.c360-history-day').querySelector('ol');const open=historyToggle.getAttribute('aria-expanded')==='true';list.hidden=open;historyToggle.setAttribute('aria-expanded',String(!open));historyToggle.querySelector('.c360-history-chevron').textContent=open?'▸':'▾';historyToggle.querySelector('.c360-history-toggle-label').textContent=open?'Kinyitás':'Összecsukás';return;}
  if(event.target.closest('[data-c360-pin]')){pinCurrentCourier();return}
  if(event.target.closest('[data-c360-excel-finance-refresh]')){const p=courier360State.payload;if(p){p.hubExcelFinanceFetchedAt=0;c360LoadHubExcelFinance(p);}return;}
  const pinned=event.target.closest('[data-c360-open-pinned]');
  if(pinned){
    const id=pinned.dataset.c360OpenPinned, courier=c360PinnedCouriers.get(id);
    if(courier?.complaintId){openStatusDialog(id,'Reklamáció',courier.complaintId,courier.month);return;}
    if(courier && ($('#courier360-page').hidden || courier360State.id!==id)) {
      openCourier360(id,{...courier,backLabel:'Vissza az előző nézethez'});
    }
    return;
  }
  const removePinned=event.target.closest('[data-c360-remove-pinned]');
  if(removePinned){
    const id=removePinned.dataset.c360RemovePinned;
    const ids=[...c360PinnedCouriers.keys()];
    const next=ids[ids.indexOf(id)+1] ?? ids[ids.indexOf(id)-1];
    c360PinnedCouriers.delete(id);
    if(!$('#courier360-page').hidden && courier360State.id===id)closeCourier360();
    renderPinnedCouriers();
    const focus=next ? $(`[data-c360-remove-pinned="${CSS.escape(next)}"]`) : $('[data-c360-pin], .nav button.active');
    focus?.focus({preventScroll:true});
    return;
  }
  const open=event.target.closest('[data-open-courier]');if(open){openCourier360(open.dataset.openCourier);return}
  if(event.target.closest('[data-c360-close]')){closeCourier360();return}
  if(event.target.closest('[data-c360-yesterday]')){
    const yesterday=new Date(c360Today()+'T12:00:00Z');
    yesterday.setUTCDate(yesterday.getUTCDate()-1);
    const input=$('#c360-date');
    input.value=yesterday.toISOString().slice(0,10);
    input.dispatchEvent(new Event('change',{bubbles:true}));
    return;
  }
  if(event.target.closest('[data-c360-refresh]')){c360VehicleDayCache.clear();loadCourier360();return}
  if(event.target.closest('[data-c360-profile]')){openCourierProfile();return}
  if(event.target.closest('[data-c360-advance]')){c360OpenAdvance();return}
  const inlineRoute=event.target.closest('[data-c360-inline-route]');if(inlineRoute){c360ShowInlineRoute(inlineRoute);return}
  const route=event.target.closest('[data-c360-monthly-route]');
  if(route){c360OpenRoute(route.dataset.c360MonthlyRoute,route.dataset.routeDate);return}
  const financeItem=event.target.closest('[data-c360-finance-item]');
  if(financeItem){c360OpenFinanceItem(financeItem.dataset.c360FinanceItem);return}
  const financeEdit=event.target.closest('[data-c360-finance-edit]');
  if(financeEdit){
    const form=$('#c360-finance-correction');
    const row=courier360State.payload?.financeDetails?.corrections?.find(item=>item.id===financeEdit.dataset.c360FinanceEdit);
    if(form&&row){
      form.dataset.id=row.id;form.dataset.expected=row.updated_at;form.dataset.oldAmount=row.amount_huf;
      delete form.dataset.operation;
      form.elements.type.value=row.adjustment_type;form.elements.type.disabled=true;
      form.elements.amount.value=row.amount_huf;form.elements.note.value=row.note||'';
      form.querySelector('button[type="submit"]').disabled=false;
      c360FinancePreview(form);form.elements.amount.focus();
    }
    return;
  }
  const performance=event.target.closest('[data-c360-performance]');if(performance){c360OpenPerformance(performance.dataset.c360Performance);return}
  if(event.target.closest('[data-c360-close-day]')){c360CloseDay();return}
  const filter = event.target.closest('[data-c360-live-filter]');
  if (filter) {
    const input = filter.closest('[data-c360-search-area]').querySelector('.c360-search input');
    const active = filter.getAttribute('aria-pressed') === 'true';
    input.value = active && input.form.id === 'attendance-c360-search' ? '' : filter.dataset.c360LiveFilter;
    if (document.activeElement === input) c360RenderSearch(input);
    else input.focus();
    return;
  }
  const routeProfile=event.target.closest('[data-c360-route-profile]');
  if(routeProfile){
    $('#c360-route-dialog').close();
    openCourier360(routeProfile.dataset.c360RouteProfile,{date:routeProfile.dataset.routeDate,tab:'live',backLabel:'Vissza a mai jelenléthez'});
    return;
  }
  const adjustment=event.target.closest('[data-c360-adjustment]');
  if(adjustment){
    c360DismissSearch(adjustment.closest('form'));
    c360OpenAdjustment(adjustment.dataset.c360Adjustment);
    return;
  }
  const example=event.target.closest('[data-c360-example]');
  if(example){
    const form=example.closest('form');
    example.closest('details').open=false;
    const input=form.querySelector('input');
    input.value=example.dataset.c360Example;
    if(document.activeElement===input)c360RenderSearch(input);
    else input.focus();
    return;
  }
  const datedProfile=event.target.closest('[data-c360-dated-profile]');
  if(datedProfile){
    c360DismissSearch(datedProfile.closest('form'));
    openCourier360(datedProfile.dataset.c360DatedProfile,{date:datedProfile.dataset.routeDate,tab:'live',backLabel:'Vissza a mai jelenléthez'});
    return;
  }
  const foundRoute=event.target.closest('[data-c360-search-route]');
  if(foundRoute){
    c360DismissSearch(foundRoute.closest('form'));
    c360OpenRoute(foundRoute.dataset.c360SearchRoute,foundRoute.dataset.routeDate,foundRoute.dataset.routeCourier,foundRoute.dataset);
    return;
  }
  const legacy=event.target.closest('[data-c360-legacy]');
  if(legacy){openCourier360(legacy.dataset.c360Legacy,{month:courier360State.month,tab:'finance',backLabel:'Vissza az elsődleges futárhoz'});return;}
  const selected = event.target.closest('[data-c360-switch]');
  if (selected) {
    const form = selected.closest('.c360-search');
    c360DismissSearch(form);
    c360SwitchCourier(selected.dataset.c360Switch,form,selected.hasAttribute('data-c360-vehicle-result'));
    return;
  }
  c360DismissOtherSearches(event.target);
  const day=event.target.closest('[data-c360-day]');
  if(day){c360OpenDay(day);return}
  const monthStep=event.target.closest('[data-c360-month-step]');
  if (monthStep) {
    const step=Number(monthStep.dataset.c360MonthStep);
    const cursor=new Date(courier360State.calendarMonth+'-01T12:00:00Z');
    cursor.setUTCMonth(cursor.getUTCMonth()+step);
    courier360State.calendarMonth=step ? cursor.toISOString().slice(0,7) : c360Today().slice(0,7);
    $('.c360-calendar').outerHTML=c360Calendar(courier360State.date);
    c360LoadCalendar();
    $(`[data-c360-month-step="${step}"]`)?.focus();
    return;
  }
  if(event.target.closest('[data-c360-forecast-refresh]')){c360LoadForecast(courier360State.payload);return;}
  const tab=event.target.closest('[data-c360-go]');if(tab)c360SelectTab(tab.dataset.c360Go);
});
document.addEventListener('input', event => {
  if (event.target.matches('.c360-search input')) c360RenderSearch(event.target);
});
document.addEventListener('focusin', event => {
  c360DismissOtherSearches(event.target);
  if (event.target.matches('.c360-search input')) c360RenderSearch(event.target);
});
document.addEventListener('submit', event => {
  const form = event.target;
  if (!form.matches('.c360-search')) return;
  event.preventDefault();
  const input = form.querySelector('input');
  if (c360ActiveQuery(input.value)) { c360RenderSearch(input); return; }
  if(c360RouteQuery(input.value)||c360AdjustmentQuery(input.value)||c360DatedCourierQuery(input.value)){
    const result=form.querySelector('.c360-search-results:not([hidden]) button');
    if(result)result.click();
    else c360RenderSearch(input);
    return;
  }
  const id = c360HubId(input.value)||input.value.trim().replace(/^#/, '');
  const visible = form.querySelectorAll('.c360-search-results:not([hidden]) [data-c360-switch]');
  if (visible.length === 1) { visible[0].click(); return; }
  const matches = c360SearchMatches(input.value,form);
  if (/^\d{1,12}$/.test(id) || matches.length === 1) {
    c360DismissSearch(form);
    c360SwitchCourier(/^\d{1,12}$/.test(id) ? id : matches[0].courierId,form);
  } else c360RenderSearch(input);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('#c360-day-dialog')?.open) {
    event.preventDefault();
    c360CloseDay();
    return;
  }
  const form = event.target.closest('.c360-search');
  if (!form) return;
  const input = form.querySelector('input');
  if (event.key === 'Escape') {
    event.preventDefault();
    input.focus();
    c360DismissSearch(form);
  } else if (event.key === 'ArrowDown' && event.target === input) {
    const first = form.querySelector('.c360-search-results:not([hidden]) button');
    if (first) { event.preventDefault(); first.focus(); }
  }
});
document.addEventListener('change',event=>{
  const {id,value}=event.target;
  if(!value)return;
  if(id==='c360-month'){
    courier360State.month=value;
    loadCourier360();
  }else if(id==='c360-date'||event.target.matches('[data-c360-route-day]')){
    courier360State.date=value;
    courier360State.operationalMonth=value.slice(0,7);
    courier360State.calendarMonth=courier360State.operationalMonth;
    loadCourier360();
  }else if(id==='c360-operational-month'){
    const search=$('#c360-search-input')?.value.trim();
    courier360State.operationalMonth=value;
    courier360State.calendarMonth=value;
    if(courier360State.date.slice(0,7)!==value)courier360State.date=c360DefaultDayForMonth(value);
    loadCourier360({search});
  }
});
document.addEventListener('visibilitychange',()=>{if(!document.hidden){c360RefreshLive();c360RefreshPerformance()}});

document.addEventListener('click',event=>{
  if(event.target.closest('[data-c360-email-open]')){
    const dialog=$('#c360-email-dialog'),form=dialog.querySelector('[data-c360-email-form]'),log=dialog.querySelector('[data-c360-email-log]');
    form.reset();form.dataset.batch=crypto.randomUUID();form.querySelector('button').disabled=false;form.querySelector('[data-email-result]').textContent='';log.textContent='Betöltés…';dialog.showModal();
    api('/api/hub-courier-email?courier='+encodeURIComponent(courier360State.payload.courier.id)).then(result=>{
      dialog.querySelector('[data-c360-email-recipient]').textContent=result.recipient||'Nincs e-mail-cím';
      const labels={pending:'Küldésre vár',sending:'Küldés folyamatban',sent:'Szolgáltatónak átadva',uncertain:'Küldés nem igazolt',skipped:'Kihagyva'};
      log.innerHTML=(result.rows||[]).map(row=>`<p>${esc(c360Date(row.created_at))} · ${esc(row.template_key)} · <strong>${esc(labels[row.state]||row.state)}</strong></p>`).join('')||'<p>Még nincs naplózott Hub-levél.</p>';
    }).catch(()=>{log.textContent='Az e-mail napló nem tölthető be.';});return;
  }
  if(event.target.closest('[data-c360-settlement-status]'))$('#c360-status-dialog')?.showModal();
});
document.addEventListener('submit',async event=>{
  if(!event.target.matches('[data-c360-email-form]'))return;
  event.preventDefault();const form=event.target,p=courier360State.payload;if(!p||!form.reportValidity())return;
  if(!confirm('A megadott e-mailt a futárnak küldjük. Folytatod?'))return;
  const button=form.querySelector('button'),status=form.querySelector('[data-email-result]');button.disabled=true;status.textContent='Sorba állítás…';
  try{const result=await api('/api/hub-courier-email',{method:'POST',body:JSON.stringify({courierId:String(p.courier.id),subject:form.elements.subject.value,body:form.elements.body.value,batch:form.dataset.batch})});status.textContent=result.queued?'Az e-mail sorba állítva.':'Ez a kérés már sorba került.';}
  catch(error){status.textContent=error.message;button.disabled=false;}
});
document.addEventListener('submit',async event=>{
  if(!event.target.matches('[data-c360-november-reset]'))return;
  event.preventDefault();const form=event.target,p=courier360State.payload;
  if(!p||!form.reportValidity())return;
  const button=form.querySelector('button'),status=form.querySelector('[data-reset-result]');button.disabled=true;status.textContent='Visszaállítás folyamatban…';
  try{await api('/api/courier360-finance-workflow',{method:'POST',body:JSON.stringify({action:'reset_summary',courierId:String(p.courier.id),month:p.periodStart.slice(0,7),snapshotId:p.financeSnapshot?.id,note:form.elements.note.value})});$('#c360-status-dialog')?.close();await loadCourier360();}
  catch(error){status.textContent=error.message;button.disabled=false;}
});
document.addEventListener('submit',async event=>{
  if(!event.target.matches('[data-c360-november-review]'))return;
  event.preventDefault();const form=event.target,p=courier360State.payload,button=event.submitter;
  if(!p||!button||!form.reportValidity())return;
  const status=form.querySelector('[data-review-result]');
  for(const item of form.querySelectorAll('button'))item.disabled=true;
  status.textContent='Döntés mentése folyamatban…';
  try{
    await api('/api/courier360-finance-workflow',{method:'POST',body:JSON.stringify({action:button.value,courierId:String(p.courier.id),month:p.periodStart.slice(0,7),snapshotId:p.financeSnapshot?.id,documentId:p.payment?.transfer?.document?.id,note:form.elements.note.value})});
    $('#c360-status-dialog')?.close();await loadCourier360();
  }catch(error){status.textContent=error.message;for(const item of form.querySelectorAll('button'))item.disabled=false;}
});
document.addEventListener('click',async event=>{
  const button=event.target.closest('[data-c360-invoice-recheck]');
  if(!button)return;
  const p=courier360State.payload,status=document.querySelector('[data-invoice-recheck-result]');
  if(!p||!status)return;
  button.disabled=true;status.textContent='Számla ellenőrzése…';
  try{
    const result=await api('/api/courier360-finance-workflow',{method:'POST',body:JSON.stringify({action:'inspect_invoice',courierId:String(p.courier.id),month:p.periodStart.slice(0,7),snapshotId:p.financeSnapshot?.id,documentId:p.payment?.transfer?.document?.id})});
    const checks=result.validation?.checks||[];
    status.textContent=result.validation?.ok?'Az ellenőrzés sikeres.':checks.filter(item=>item.status==='error').map(item=>`${item.title}: ${item.detail||''}`).join('\n')||'Az ellenőrzés hibát talált.';
    status.style.whiteSpace='pre-wrap';
  }catch(error){status.textContent=error.message;}finally{button.disabled=false;}
});
document.addEventListener('submit',async event=>{
  if(!event.target.matches('[data-c360-status-form]'))return;
  event.preventDefault();const form=event.target,p=courier360State.payload;
  if(!p||!form.reportValidity())return;
  const button=form.querySelector('[type="submit"]'),status=form.querySelector('[data-c360-status-result]');button.disabled=true;
  try{await api('/api/courier360-settlement-status',{method:'POST',body:JSON.stringify({courierId:String(p.courier.id),month:courier360State.month,target:form.elements.target.value,note:form.elements.note.value})});
    $('#c360-status-dialog').close();await loadCourier360();
  }catch(error){status.textContent=error.message;}finally{button.disabled=false;}
});

let c360FinanceStickyObserver;
function c360ObserveFinanceSticky(){
  c360FinanceStickyObserver?.disconnect();
  const root=document.querySelector('#courier360-page');if(!root)return;
  const header=root.querySelector('.c360-sticky-heading'),summary=root.querySelector('.c360-finance-summary');
  const workbenchHeader=root.querySelector('[data-c360-hub-excel-finance] > .daily-inline-finance-head');
  const measure=()=>{
    root.style.setProperty('--c360-workbench-heading-height',`${workbenchHeader?.getBoundingClientRect().height||0}px`);
    root.style.setProperty('--c360-heading-height',`${header?.getBoundingClientRect().height||0}px`);
    root.style.setProperty('--c360-summary-height',`${summary?.getBoundingClientRect().height||0}px`);
  };
  measure();if(typeof ResizeObserver==='undefined')return;
  c360FinanceStickyObserver=new ResizeObserver(measure);[header,summary,workbenchHeader].filter(Boolean).forEach(node=>c360FinanceStickyObserver.observe(node));
}
