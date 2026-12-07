const scheduleDate = value => new Date(value + 'T12:00:00Z');
const scheduleToday = () => new Intl.DateTimeFormat('en-CA', {timeZone:'Europe/Budapest', year:'numeric', month:'2-digit', day:'2-digit'}).format(new Date());
const scheduleDayLabel = new Intl.DateTimeFormat('hu-HU', {dateStyle:'full',timeZone:'UTC'});
const scheduleMonthLabel = new Intl.DateTimeFormat('hu-HU', {year:'numeric',month:'long',timeZone:'UTC'});
const scheduleWeekdays = ['H','K','Sze','Cs','P','Szo','V'];
const scheduleState = {day:null, warehouse:'BUD2', query:'', match:'all', selectedId:null, result:null, loading:false, error:'', sequence:0};

function scheduleShiftDay(value, by) {
  const date = scheduleDate(value);
  date.setUTCDate(date.getUTCDate() + by);
  return date.toISOString().slice(0,10);
}

function scheduleMonday(value) {
  return scheduleShiftDay(value, -((scheduleDate(value).getUTCDay() + 6) % 7));
}

function scheduleVisibleShifts(day) {
  const rows = scheduleState.result?.days?.[day] || [];
  const hubId = c360HubId(scheduleState.query);
  const term = rekiText(scheduleState.query).replace(/^#/, '');
  if (!term) return rows;
  const time = /^\d{1,2}[:.]\d{2}$/.test(term) ? term.replace('.',':').padStart(5,'0') : term;
  return rows.flatMap(row => {
    if (!hubId && (row.time.startsWith(time) || row.time.replace(/^0/,'').startsWith(time))) return [row];
    const people = row.people.filter(person => hubId ? String(person.id)===hubId :
      String(person.id || '').includes(term) || rekiText(person.giritonId).includes(term) || rekiText(person.name).includes(term));
    return people.length ? [{...row, visiblePeople:people}] : [];
  });
}

function scheduleGap(row) {
  if (row.uncertain) return {kind:'unknown', label:'Ellenőrizendő'};
  const hub = row.people.some(person => !person.hub);
  const muszakpro = row.people.some(person => !person.muszakpro);
  if (hub && muszakpro) return {kind:'diff', code:'different-roster', label:'Eltérő névsor'};
  if (hub) return {kind:'diff', code:'missing-hub', label:'Hiányzik a Hubban'};
  if (muszakpro) return {kind:'diff', code:'missing-muszakpro', label:'Hiányzik a MűszakProban'};
  return row.people.length ? {kind:'ok', label:'Egyezik'} : {kind:'empty', label:'Nincs foglalás'};
}

function scheduleMatchingShifts(rows) {
  const {match} = scheduleState;
  return match === 'all' ? rows : rows.filter(row => {
    const {kind, code} = scheduleGap(row);
    return match === kind || match === code;
  });
}

function scheduleWeekLabel(first,last) {
  const month = value => scheduleMonthLabel.format(scheduleDate(value));
  const day = value => scheduleDate(value).getUTCDate();
  return first.slice(0,7) === last.slice(0,7) ? `${month(first)} ${day(first)}–${day(last)}.` :
    `${month(first)} ${day(first)}. – ${month(last)} ${day(last)}.`;
}

function scheduleRoster(selected) {
  const roster = $('#schedule-roster');
  roster.hidden = !selected;
  const body = $('#schedule-roster-table tbody');
  if (!selected) { body.replaceChildren(); return; }
  const people = selected.visiblePeople || selected.people;
  $('#schedule-roster-title').textContent = `${selected.time || '—'} · Beosztott futárok`;
  const note = $('#schedule-roster-note');
  note.hidden = Boolean(people.length) && !selected.uncertain;
  note.textContent = selected.uncertain ? 'A két forrásból elérhető névsor ellenőrzendő.' : 'Ehhez a műszakhoz nincs rögzített futár.';
  const status = value => value ? '<strong class="shift-ok">Felvezetve</strong>' :
    selected.uncertain ? '<small>Ellenőrizendő</small>' : '<small>Nincs felvezetve</small>';
  body.innerHTML = people.map((person,index) => `<tr><td>
    <button type="button" class="schedule-person" data-person="${index}" aria-haspopup="dialog">${esc(person.name || 'Ismeretlen futár')}</button>
    ${person.id ? `<small>#${esc(person.id)}</small>` : person.giritonId ? `<small>Giriton · ${esc(person.giritonId)}</small>` : ''}</td><td>${status(person.hub)}${person.id&&person.hub!==person.muszakpro
      ? `<br><button type="button" class="schedule-person" data-person="${index}" aria-haspopup="dialog">Foglalási napló ↗</button>` : ''}</td><td>${status(person.muszakpro)}</td></tr>`).join('');
}

function scheduleFreeTone(capacity) {
  if (!(capacity?.required_slots>0) || capacity.free_slots==null || capacity.free_slots==='') return '';
  const count=Number(capacity.free_slots);
  return count===0?'full':count>=5?'high':count>=3?'medium':count>=1?'low':'';
}

function renderScheduleDaySummary(summary, rows, day) {
  const target=$('#schedule-day-summary');
  target.hidden=!summary;
  if(!summary){target.replaceChildren();return;}
  const visible=new Set(rows.map(row=>String(row.id)));
  const differences=(scheduleState.result?.days?.[day]||[]).filter(row=>scheduleGap(row).kind==='diff');
  const chip=(item,label)=>{
    const text=esc(item.time+' · '+label);
    return visible.has(String(item.id))
      ? `<button type="button" class="schedule-shift-select" data-shift="${esc(item.id)}">${text}</button>`
      : `<span>${text}</span>`;
  };
  target.innerHTML=`<h3>${esc(scheduleDayLabel.format(scheduleDate(day)))}</h3>
    <div><h4>Szabad kezdések a Hubban</h4><div class="schedule-summary-items">
      ${summary.free.map(item=>chip(item,nf.format(item.slots)+' hely')).join('')||'<span>Nincs szabad kezdés.</span>'}
    </div></div>
    <div><h4>MűszakPro-foglalások ellenőrzése</h4>
    ${summary.giritonUpdatedAt?`<p class="schedule-summary">Giriton mentése · ${esc(c360Date(summary.giritonUpdatedAt))}</p>`:'<p class="schedule-summary">A naphoz nincs elérhető Giriton-mentés.</p>'}
    <div class="schedule-summary-items">
      ${summary.missing.map(item=>chip(item,[
        item.courierId?(item.name||'#'+item.courierId):[item.name||'Azonosítatlan futár',item.email].filter(Boolean).join(' · '),
        item.status==='missing'?'MűszakProban megvan, Hub/Giriton pár nem látható':'Ellenőrizendő',
      ].join(' · '))).join('')||
        (summary.giritonAvailable?'<span>Nincs hiányzó foglalás.</span>':'')}
    </div></div>
    <div><h4>Express műszakok · Giriton</h4><div class="schedule-summary-items">
      ${(summary.express||[]).map(shift=>`<span>${esc([
        [shift.time,shift.end].filter(Boolean).join('–'),
        shift.booked!=null&&shift.maximum!=null?`${shift.booked}/${shift.maximum} foglalt`:'',
        shift.couriers.join(', '),
      ].filter(Boolean).join(' · '))}</span>`).join('')||'<span>Nincs mentett Express műszak.</span>'}
    </div></div>
    ${differences.length?`<div class="schedule-day-differences"><h4>Hub–MűszakPro eltérések · ${differences.length}</h4>
      <div class="schedule-summary-items">${differences.map(row=>{
        const people=row.people.filter(person=>Boolean(person.hub)!==Boolean(person.muszakpro))
          .map(person=>`${person.name|| (person.id?'#'+person.id:'Azonosítatlan futár')} (${person.hub?'csak Hub':'csak MűszakPro'})`);
        return chip(row,[scheduleGap(row).label,...people].join(' · '));
      }).join('')}</div></div>`:''}`;
}

function renderSchedule() {
  const {day, warehouse, result, loading, error} = scheduleState;
  if (!day) return;
  const first = scheduleMonday(day);
  renderScheduleCourierCalendar();
  $('#schedule-month').value = day.slice(0,7);
  const capacity=result?.capacity?.[day];
  $('#schedule-capacity').textContent = capacity?.required_slots>0
    ? `Töltöttség ${nf.format(capacity.coverage_percent)}% · ${nf.format(capacity.booked_slots)} / ${nf.format(capacity.required_slots)} hely · ${nf.format(capacity.free_slots)} szabad`
    : result ? 'A naphoz nincs közzétett kapacitásadat.' : '';
  $('#schedule-week-title').textContent = scheduleWeekLabel(first,scheduleShiftDay(first,6));
  $$('[data-warehouse]').forEach(button => button.setAttribute('aria-pressed',String(button.dataset.warehouse === warehouse)));
  const source = result ? [result.sheetAvailable ? 'RobotShift · '+warehouse : 'Hub és MűszakPro adatbázis',
    result.logDirect ? 'MűszakPro LOG' : result.logAvailable === false ? 'A MűszakPro naplója nem elérhető' :
      result.logUpdatedAt ? 'MűszakPro napló mentve '+c360Date(result.logUpdatedAt) : ''].filter(Boolean).join(' · ') : '';
  $('#schedule-source-status').textContent = loading ? (result ? 'Források ellenőrzése…' : 'Beosztás betöltése…') : error || source;
  $('.schedule-days').innerHTML = Array.from({length:7},(_,index)=>{
    const date = scheduleShiftDay(first,index);
    const rows = scheduleVisibleShifts(date);
    const allRows = result?.days?.[date] || [];
    const diff = allRows.filter(row=>scheduleGap(row).kind === 'diff').length;
    const check = rows.filter(row=>scheduleGap(row).kind === 'unknown').length;
    const capacity=result?.capacity?.[date];
    const hint = diff ? diff+' eltérés' : check ? 'Ellenőrizendő' : '';
    return `<button class="schedule-day" type="button" data-date="${date}" data-free="${scheduleFreeTone(capacity)}" aria-pressed="${date === day}"
      aria-label="${scheduleDayLabel.format(scheduleDate(date))}, ${rows.length} műszak, ${diff} eltérés, ${check} ellenőrizendő">
      <span class="schedule-day-small">${scheduleWeekdays[index]}</span>${diff ? '<span class="schedule-day-diff" aria-hidden="true">!</span>' : ''}<b>${scheduleDate(date).getUTCDate()}</b>
      <span class="schedule-day-small schedule-day-shifts">${result ? rows.length+' műszak' : '—'}</span>
      ${capacity?.required_slots>0 ? `<span class="schedule-day-small">${nf.format(capacity.free_slots)} szabad hely</span>` : ''}
      <span class="schedule-day-alert"><span>${hint}</span><sup aria-hidden="true">${hint ? '●' : ''}</sup></span></button>`;
  }).join('');
  const searchable = scheduleVisibleShifts(day);
  const rows = scheduleMatchingShifts(searchable);
  renderScheduleDaySummary(result?.daySummary?.[day],rows,day);
  const selected = rows.find(row=>String(row.id) === String(scheduleState.selectedId)) || rows.find(row=>row.people.length) || rows[0];
  scheduleState.selectedId = selected?.id || null;
  $('#schedule-day-title').textContent = scheduleDayLabel.format(scheduleDate(day))+' · '+warehouse;
  const editDay = $('#schedule-day-edit');
  editDay.dataset.draftDate = day;
  editDay.dataset.draftWarehouse = warehouse;
  editDay.disabled = false;
  const count = scheduleState.match === 'all' ? rows.length : `${rows.length} / ${searchable.length}`;
  $('#schedule-day-totals').textContent = result ? `${count} műszak · ${rows.filter(row=>scheduleGap(row).kind === 'diff').length} eltérés` : '';
  $('#schedule-shifts').hidden = !rows.length;
  $('.schedule-empty').hidden = Boolean(rows.length) || loading || Boolean(error) || !result;
  $('.schedule-empty').textContent = scheduleState.query || scheduleState.match !== 'all'
    ? 'Erre a napra nincs találat a megadott szűréssel.' : 'Erre a napra nincs műszak.';
  $('#schedule-shifts tbody').innerHTML = rows.map(row => {
    const gap = scheduleGap(row);
    const hubCount = row.people.filter(person=>person.hub).length;
    const msCount = row.people.filter(person=>person.muszakpro).length;
    return `<tr><td><button type="button" class="schedule-shift-select" data-shift="${esc(row.id)}"
      aria-pressed="${row.id === scheduleState.selectedId}">${esc(row.time || '—')}</button><small>${esc(row.name)}</small></td>
      <td>${hubCount} futár</td><td>${msCount} futár</td><td><strong class="shift-${gap.kind}">${gap.label}</strong></td></tr>`;
  }).join('');
  scheduleRoster(selected);
}

const scheduleCache=new Map();
let scheduleCalendarRequest=null;
let scheduleCalendarRefresh=false;

function renderScheduleCourierCalendar() {
  const target=$('#schedule-courier-calendar');
  const query=c360HubId(scheduleState.query)||scheduleState.query.replace(/^#/,'').trim();
  const month=scheduleState.day?.slice(0,7);
  if(!month||query.length<2||/^\d{1,2}[:.]\d{0,2}$/.test(query)){
    clearTimeout(scheduleCalendarRequest?.timer);
    scheduleCalendarRequest=null;
    target.hidden=true;
    target.replaceChildren();
    return;
  }
  const params=new URLSearchParams({month,q:query}).toString();
  if(scheduleCalendarRequest?.params===params)return;
  clearTimeout(scheduleCalendarRequest?.timer);
  const request={params};
  scheduleCalendarRequest=request;
  target.hidden=false;
  target.innerHTML='<p role="status">Futárműszakok betöltése…</p>';
  request.timer=setTimeout(async()=>{
    try {
      const refresh=scheduleCalendarRefresh;
      scheduleCalendarRefresh=false;
      const {entries}=await api('/api/schedule-courier-month?'+params+(refresh?'&refresh=1':''));
      if(scheduleCalendarRequest!==request)return;
      const start=month+'-01',first=scheduleMonday(start);
      const next=scheduleDate(start);next.setUTCMonth(next.getUTCMonth()+1);
      const last=scheduleShiftDay(next.toISOString().slice(0,10),-1);
      const byDay=new Map();
      for(const row of entries){
        if(!byDay.has(row.date))byDay.set(row.date,[]);
        byDay.get(row.date).push(row);
      }
      const dates=[];
      for(let date=first;date<=scheduleShiftDay(scheduleMonday(last),6);date=scheduleShiftDay(date,1))dates.push(date);
      target.innerHTML=`<h3>${esc(scheduleMonthLabel.format(scheduleDate(start)))} · ${esc(query)}</h3>
        <p class="schedule-summary">${entries.length?nf.format(entries.length)+' műszak · BUD1 és BUD2':'Nincs műszaktalálat ebben a hónapban.'}</p>
        ${entries.length?`<div class="schedule-courier-grid">
          ${scheduleWeekdays.map(label=>`<div class="schedule-courier-weekday">${label}</div>`).join('')}
          ${dates.map(date=>{
            if(!date.startsWith(month))return '<div class="schedule-courier-outside" aria-hidden="true"></div>';
            const rows=(byDay.get(date)||[]).sort((a,b)=>a.time.localeCompare(b.time)||a.warehouse.localeCompare(b.warehouse));
            const dateLabel=scheduleDayLabel.format(scheduleDate(date));
            return `<section class="schedule-courier-date" aria-label="${esc(dateLabel)}"><b>${scheduleDate(date).getUTCDate()}</b>
              ${rows.map(row=>`<button type="button" class="schedule-courier-entry" data-calendar-day="${esc(date)}" data-calendar-warehouse="${esc(row.warehouse)}">
                <strong>${esc(row.time)} · ${esc(row.warehouse)}</strong>
                <span>${esc(row.name||'#'+row.courierId)}</span>
                <small>${row.hub&&row.muszakpro?'Hub + MűszakPro':row.hub?'Hub':'MűszakPro'}</small>
              </button>`).join('')}</section>`;
          }).join('')}
        </div>`:''}`;
    }catch(error){
      if(scheduleCalendarRequest===request)target.textContent=error.message;
    }
  },220);
}

let scheduleMonthBriefRequest=null;
let scheduleBriefMonth=null;
let scheduleBriefRefreshTimer;
let scheduleBriefWarehouses=null;
let scheduleBriefHubLiveAt;
const scheduleBriefSelectedFilters=new Set();
const scheduleBriefFilters=[
  {id:'all',label:'Összes',free:true,match:()=>true},
  {id:'free',label:'Szabad kezdések',free:true},
  {id:'hub',label:'Csak Hub',match:row=>row.source==='Hub'},
  {id:'muszakpro',label:'Csak MűszakPro',match:row=>row.source==='MűszakPro'&&!row.standbyOnly},
  {id:'standby',label:'Tartalékos',match:row=>row.standby},
  {id:'no-hub-shift',label:'Hub-műszak nélkül',match:row=>Array.isArray(row.hubShifts)&&row.hubShifts.length===0},
  {id:'check',label:'Ellenőrizendő',match:row=>row.uncertain},
];

function queueScheduleMonthRefresh() {
  clearTimeout(scheduleBriefRefreshTimer);
  scheduleBriefRefreshTimer=setTimeout(async()=>{
    const dialog=$('#schedule-month-brief');
    if(!dialog.open)return;
    if(!scheduleMonthBriefRequest&&document.visibilityState==='visible'&&!document.querySelector('#app > dialog[open]:not(#schedule-month-brief)')){
      await openScheduleMonthBrief(scheduleBriefMonth,false,true).catch(()=>{});
    }
    if(dialog.open)queueScheduleMonthRefresh();
  },60000);
}

function renderScheduleMonthBrief(scrollTop=0){
  const content=$('#schedule-month-brief-content');
  const warehouses=scheduleBriefWarehouses;
  const warehouseNames=['BUD1','BUD2'];
  const daysByWarehouse=warehouseNames.map(name=>new Map(warehouses[name].map(day=>[day.date,day])));
  const today=scheduleToday();
  const futureDays=warehouseNames.flatMap(name=>warehouses[name].filter(day=>day.date>today));
  const filters=$('#schedule-month-brief-filters');
  const focused=filters.contains(document.activeElement)?document.activeElement.dataset.briefFilter:null;
  const showAll=scheduleBriefSelectedFilters.size===0;
  const selectedFilters=scheduleBriefFilters.filter(({id})=>scheduleBriefSelectedFilters.has(id));
  const showFree=showAll||selectedFilters.some(filter=>filter.free);
  const matchesRow=row=>showAll||selectedFilters.some(filter=>filter.match?.(row));
  filters.hidden=false;
  filters.innerHTML=scheduleBriefFilters.map(({id,label,free,match})=>{
    const count=futureDays.reduce((sum,day)=>sum+(free?day.free.length:0)+(match?day.differences.filter(match).length:0),0);
    return `<button type="button" class="c360-button schedule-brief-filter" data-brief-filter="${id}" data-kind="${id}"
      aria-pressed="${id==='all'?showAll:scheduleBriefSelectedFilters.has(id)}" aria-controls="schedule-month-brief-content">
      <span>${label}</span><strong>${nf.format(count)}</strong></button>`;
  }).join('');
  if(focused)filters.querySelector(`[data-brief-filter="${focused}"]`)?.focus({preventScroll:true});
  const dates=[...new Set(futureDays.filter(day=>showAll||(showFree&&day.free.length)||
    day.differences.some(matchesRow)).map(day=>day.date))].sort();
  const renderDay=(day,date,warehouse,offered)=>{
    const free=showFree?day?.free||[]:[];
    const rows=day?.differences.filter(matchesRow)||[];
    if(!free.length&&!rows.length)return `<p class="schedule-brief-empty">${showAll?
      'Nincs szabad kezdés vagy eltérés.':'Nincs találat ebben a raktárban.'}</p>`;
    return `
    ${free.length?`<h4>Szabad kezdések</h4><ul class="schedule-brief-slots">${free.map(row=>
      `<li><b>${esc(row.time)}</b> <span>${nf.format(row.slots)} hely</span></li>`).join('')}</ul>`:''}
    ${rows.length?`<h4>Hub–MűszakPro eltérések</h4><ul class="schedule-brief-differences">${rows.map(row=>
      renderScheduleDifference(row,date,warehouse,offered,day.free.some(slot=>slot.time===row.time&&Number(slot.slots)>0))
    ).join('')}</ul>`:''}
  `;
  };
  content.innerHTML=
    (dates.length?`<div class="schedule-brief-columns schedule-brief-head">${warehouseNames.map(name=>`<strong>${name}</strong>`).join('')}</div>
    ${dates.map(date=>{
      const offered=new Set();
      return `<div class="schedule-brief-columns schedule-brief-day">
      <h3>${esc(scheduleDayLabel.format(scheduleDate(date)))}</h3>
      ${daysByWarehouse.map((days,index)=>{
        const warehouse=warehouseNames[index], label=scheduleDayLabel.format(scheduleDate(date));
        return `<section class="schedule-brief-warehouse" aria-label="${warehouse}">
          <div class="schedule-brief-warehouse-tools"><p>${warehouse}</p>
            <button type="button" class="c360-button" data-draft-date="${esc(date)}" data-draft-warehouse="${warehouse}"
              aria-label="${esc(label)} · ${warehouse} szerkesztése" aria-haspopup="dialog">Szerkesztés</button>
          </div>${renderDay(days.get(date),date,warehouse,offered)}</section>`;
      }).join('')}
    </div>`;
    }).join('')}`:`<p>${showAll?'A kiválasztott hónap hátralévő részére nincs beosztás.':'Nincs találat a kijelölt szűrők alapján.'}</p>`);
  content.scrollTop=scrollTop;
  renderScheduleBookingAttempts();
}

async function refreshScheduleMonthHub(month,isCurrent,status) {
  const path='/api/schedule-month-brief/hub-refresh?'+new URLSearchParams({month});
  const result=await api(path,{method:'POST',body:'{}',cache:'no-store'});
  if(!isCurrent())return null;
  const requestId=result.hubRefresh?.requestId;
  if(!requestId)return result;
  const deadline=Date.now()+32*60000;
  const statusPath=path+'&'+new URLSearchParams({requestId});
  status.textContent='Nincs használható mentett Hub-munkamenet. A Hub-szinkron ütemezve.';
  while(isCurrent()&&Date.now()<deadline){
    await new Promise(resolve=>setTimeout(resolve,15000));
    if(!isCurrent())return null;
    const {hubRefresh}=await api(statusPath,{cache:'no-store'});
    if(!isCurrent())return null;
    if(hubRefresh.status==='completed'){
      if(hubRefresh.conclusion!=='success')throw Error('A Hub-szinkron sikertelenül fejeződött be.');
      return api('/api/schedule-month-brief?'+new URLSearchParams({month,refresh:'1'}),{cache:'no-store'});
    }
    if(isCurrent())status.textContent=hubRefresh.status==='in_progress'?
      'A Hub-szinkron folyamatban van.':'A Hub-szinkron indításra vár.';
  }
  if(isCurrent())throw Error('A Hub-szinkron még nem fejeződött be.');
  return null;
}

async function openScheduleMonthBrief(month, modal=false, force=false, liveRefresh=false) {
  const dialog=$('#schedule-month-brief'),content=$('#schedule-month-brief-content');
  const refresh=$('#schedule-month-brief-refresh'),sources=$('#schedule-month-brief-sources');
  const refreshStatus=$('#schedule-month-brief-refresh-status');
  const sameMonth=dialog.open && scheduleBriefMonth===month;
  if(sameMonth&&!force)return;
  if(scheduleBriefMonth!==month)scheduleBriefSelectedFilters.clear();
  scheduleBriefMonth=month;
  const request={};
  scheduleMonthBriefRequest=request;
  const isCurrent=()=>scheduleMonthBriefRequest===request&&dialog.open;
  const title='Havi beosztás · '+scheduleMonthLabel.format(scheduleDate(month+'-01'));
  $('#schedule-month-brief-title').textContent=title;
  $('#schedule-month-dock-title').textContent=title;
  if(!sameMonth){
    scheduleBriefWarehouses=null;
    scheduleBriefHubLiveAt=null;
    $('#schedule-month-brief-filters').hidden=true;
    sources.textContent='';
    content.textContent='';
  }
  refresh.disabled=true;
  refreshStatus.textContent=sameMonth?'Frissítés folyamatban…':'A havi beosztás betöltése…';
  $('#schedule-month-dock').hidden=false;
  if(!sameMonth){
    openWorkPanel(dialog,modal);
    queueScheduleMonthRefresh();
  }
  if(!sameMonth)loadScheduleBookingAttempts();
  try{
    const params=new URLSearchParams({month});
    if(force)params.set('refresh','1');
    const result=liveRefresh?await refreshScheduleMonthHub(month,isCurrent,refreshStatus):
      await api('/api/schedule-month-brief?'+params,{cache:'no-store'});
    if(!result||!isCurrent())return;
    const {warehouses,generatedAt,boxLogAvailable,standbyAvailable,sourceUpdatedAt,hubLiveAt}=result;
    if(!liveRefresh&&scheduleBriefHubLiveAt&&(Date.parse(sourceUpdatedAt?.hubCapacity)||0)<Date.parse(scheduleBriefHubLiveAt)){
      refreshStatus.textContent='';
      return;
    }
    scheduleBriefHubLiveAt=hubLiveAt;
    scheduleBriefWarehouses=warehouses;
    renderScheduleMonthBrief(sameMonth?content.scrollTop:0);
    sources.textContent=[
      ['Összesítve',generatedAt],
      ['Hub-foglalások',sourceUpdatedAt?.hubBookings],
      ['Hub szabad helyek',sourceUpdatedAt?.hubCapacity],
      ['MűszakPro foglalások',sourceUpdatedAt?.muszakproBookings],
      ['MűszakPro BOX',sourceUpdatedAt?.muszakproBox],
    ].filter(([,at])=>at).map(([label,at])=>label+' '+c360Date(at)).join(' · ');
    refreshStatus.textContent=[
      hubLiveAt?'A Hub-foglalások és a szabad helyek közvetlenül a Hubból frissültek.':'',
      boxLogAvailable===false?'A MűszakPro BOX-adatai most nem ellenőrizhetők teljes körűen.':'',
      standbyAvailable===false?'A MűszakPro-tartalékosok listája most nem tölthető be.':'',
    ].filter(Boolean).join(' ');
  }catch(error){
    if(scheduleMonthBriefRequest===request&&dialog.open){
      refreshStatus.textContent=sameMonth?`A frissítés nem sikerült. ${liveRefresh&&error.message?error.message+' ':''}A korábbi összesítő maradt a képernyőn.`:
        (error.message||'A havi beosztás nem tölthető be.');
      if(sameMonth)throw error;
    }
  }finally{
    if(scheduleMonthBriefRequest===request){
      scheduleMonthBriefRequest=null;
      refresh.disabled=false;
    }
  }
}

function openScheduleView() {
  if (!scheduleBriefMonth) openSelectedScheduleMonthBrief(true);
  return openSchedule();
}

function openSelectedScheduleMonthBrief(modal=false) {
  return openScheduleMonthBrief((scheduleState.day || scheduleToday()).slice(0,7),modal);
}

async function openSchedule(force=false) {
  if(force){
    scheduleCalendarRefresh=true;
    clearTimeout(scheduleCalendarRequest?.timer);
    scheduleCalendarRequest=null;
  }
  scheduleState.day ||= scheduleToday();
  const week = scheduleMonday(scheduleState.day);
  const sequence = ++scheduleState.sequence;
  const params=new URLSearchParams({week,warehouse:scheduleState.warehouse});
  const url='/api/schedule-week?'+params;
  const cached=scheduleCache.get(url);
  scheduleState.error = '';
  scheduleState.result = cached?.result || null;
  scheduleState.loading = force || !cached || Date.now()-cached.at>=60000;
  renderSchedule();
  if(!scheduleState.loading)return;
  if(!cached){
    api(url+'&view=quick').then(result=>{
      if(sequence!==scheduleState.sequence || !scheduleState.loading)return;
      scheduleState.result=result;
      renderSchedule();
    }).catch(()=>{});
  }
  try {
    const result = await api(url);
    if (sequence !== scheduleState.sequence) return;
    if(scheduleCache.size>=20)scheduleCache.delete(scheduleCache.keys().next().value);
    scheduleCache.set(url,{result,at:Date.now()});
    scheduleState.result = result;
    scheduleSelectFirstMatch();
  } catch (error) {
    if (sequence === scheduleState.sequence) scheduleState.error = error.message;
  } finally {
    if (sequence === scheduleState.sequence) {
      scheduleState.loading = false;
      renderSchedule();
    }
  }
}

function clearSchedule() {
  scheduleMonthBriefRequest=null;
  scheduleBriefMonth=null;
  scheduleBriefWarehouses=null;
  scheduleBriefSelectedFilters.clear();
  $('#schedule-month-brief-filters').hidden=true;
  $('#schedule-month-brief-refresh').disabled=false;
  $('#schedule-month-brief-sources').textContent='';
  $('#schedule-month-brief-refresh-status').textContent='';
  clearTimeout(scheduleBriefRefreshTimer);
  clearScheduleBooking();
  $('#schedule-day-draft')?.close();
  clearWorkDock();
  $('#schedule-month-dock').hidden=true;
  scheduleCalendarRefresh=false;
  clearTimeout(scheduleCalendarRequest?.timer);
  scheduleCalendarRequest=null;
  scheduleCache.clear();
  scheduleState.sequence++;
  Object.assign(scheduleState,{day:null,result:null,selectedId:null,query:'',match:'all',error:'',loading:false});
  const root = $('#schedule-board');
  if (!root) return;
  $('#schedule-day-edit').disabled = true;
  const dialog = $('#schedule-booking-log');
  if (dialog.open) dialog.close();
  ['#schedule-shifts tbody','#schedule-roster-table tbody','#schedule-log-title','#schedule-log-context',
    '#schedule-log-hub-time','#schedule-log-actor','#schedule-log-booked-at'].forEach(selector=>$(selector).replaceChildren());
  $('#schedule-search').value = '';
  $('#schedule-match-filter').value = 'all';
}

function scheduleSelectFirstMatch() {
  const {day,query} = scheduleState;
  const hasMatch = date => scheduleMatchingShifts(scheduleVisibleShifts(date)).length > 0;
  if (!query || hasMatch(day)) return;
  const first = scheduleMonday(day);
  const match = Array.from({length:7},(_,index)=>scheduleShiftDay(first,index)).find(hasMatch);
  if (match) scheduleState.day = match;
}

function renderScheduleDifference(row,date,warehouse,offered,free){
  const fromMuszakpro=row.source==='MűszakPro';
  const bookable=fromMuszakpro&&!row.standbyOnly;
  const available=bookable&&free;
  const canBook=bookable&&/^[1-9]\d{0,11}$/.test(row.courierId)&&!offered.has(row.courierId);
  if(canBook)offered.add(row.courierId);
  return `<li><time>${esc(row.time)}</time>
    <button type="button" class="schedule-brief-courier" data-schedule-brief-courier="${esc(row.courierId)}"
      data-name="${esc(row.name)}" data-date="${esc(date)}" data-warehouse="${esc(warehouse)}" data-time="${esc(row.time)}"
      data-source="${esc(row.source)}" data-box="${Boolean(row.boxOnly)}" data-available="${available}" data-standby-only="${Boolean(row.standbyOnly)}"
      aria-haspopup="dialog">${esc(row.name)}</button>
    ${bookable?scheduleAvailabilityMark(available):''}
    ${!row.standbyOnly?`<span class="schedule-brief-source" data-source="${esc(row.source)}">Csak ${esc(row.source)}</span>`:''}
    ${row.standby?'<span class="schedule-brief-standby">MűszakPro · Tartalékos</span>':''}
    ${row.boxOnly?'<span class="schedule-brief-source" data-source="MűszakPro">BOX</span>':''}
    ${row.uncertain?'<span class="schedule-brief-check">Ellenőrizendő</span>':''}
    ${canBook?`<button type="button" class="c360-button" data-courier-day-booking data-booking-date="${esc(date)}"
      data-booking-courier="${esc(row.courierId)}" data-booking-name="${esc(row.name)}"
      aria-label="${esc(row.name)} napi foglalása" aria-haspopup="dialog">Napi foglalás</button>`:''}
    ${available?scheduleQuickCartButton(date,warehouse,row.time,row.courierId,row.name):''}
    ${fromMuszakpro&&Array.isArray(row.hubShifts)?`<div class="schedule-brief-hub-shifts">${row.hubShifts.length
      ? `<span>Aznap a Hubban</span>${row.hubShifts.map(shift=>`<span class="schedule-brief-hub-shift">${esc(shift.warehouse)} · ${esc(shift.time)}</span>`).join('')}`
      : '<span class="schedule-brief-hub-clear"><span aria-hidden="true">✓</span> Nincs aznapi Hub-műszak</span>'}
    </div>`:''}</li>`;
}

let scheduleAttemptSequence=0;

function openScheduleLog(index) {
  const row = scheduleVisibleShifts(scheduleState.day).find(row=>row.id === scheduleState.selectedId);
  const person = (row?.visiblePeople || row?.people)?.[index];
  if (!person) return;
  showScheduleShiftLog({person,date:scheduleState.day,warehouse:scheduleState.warehouse,time:row.time,
    uncertain:row.uncertain,logAvailable:scheduleState.result.logAvailable});
}

async function showScheduleShiftLog({person,date,warehouse,time,uncertain,logAvailable,brief=false,box=false,available,standbyOnly=false}){
  const set = (field,value) => { $('#schedule-log-'+field).textContent = value; };
  const timestamp = value => value && value.includes('T') ? c360Date(value) : value || 'Nincs rögzítve';
  set('title',person.name || 'Ismeretlen futár');
  set('context',[person.id ? '#'+person.id : '',warehouse,
    scheduleDayLabel.format(scheduleDate(date)),time].filter(Boolean).join(' · '));
  set('hub-field',brief?'Beosztás ezen a kezdésen':person.firstSeenAt?'Először látható a Hubban':'Felvezetés ideje');
  set('hub-time',person.hub ? (brief?'Felvezetve':timestamp(person.assignedAt || person.firstSeenAt)) :
    uncertain?'Ellenőrizendő':'Nincs felvezetve');
  $('#schedule-log-hub-note').hidden = !person.firstSeenAt;
  const capacity=$('#schedule-log-capacity');
  capacity.hidden=!brief||!person.muszakpro||standbyOnly;
  capacity.textContent=available?'Ehhez a kezdéshez van szabad hely a Hubban.':'Ehhez a kezdéshez nincs szabad hely a Hubban.';
  $('#schedule-log-muszakpro-section').hidden=brief&&!person.muszakpro;
  $('#schedule-log-muszakpro-details').hidden=brief;
  const source=$('#schedule-log-muszakpro-source');
  source.hidden=!brief;
  source.textContent=standbyOnly?'Aktív tartalékos műszakkérelem a MűszakPro-ban.':box?
    'BOX-foglalás. A rendszeres automatika kihagyja, célzott napi foglalással lehet megpróbálni.':'A műszak szerepel a MűszakPro-ban.';
  set('actor',person.log?.actor || 'Nincs rögzítve');
  set('booked-at',person.log?.at ? timestamp(person.log.at) : logAvailable === false ?
    'A napló nem elérhető' : person.muszakpro ? 'Nincs egyező naplóbejegyzés' : uncertain ? 'Ellenőrizendő' : 'Nincs foglalás');
  const dialog=$('#schedule-booking-log');
  const section=$('#schedule-attempts'),body=$('#schedule-attempts-data');
  const sequence=++scheduleAttemptSequence;
  section.hidden=person.hub===person.muszakpro||(!person.id&&!brief);
  body.textContent=section.hidden?'':person.id?'Foglalási napló betöltése…':'Az eltéréshez nincs azonosított Courier ID, ezért a napló nem kereshető.';
  if(!dialog.open)dialog.showModal();
  if(section.hidden||!person.id)return;
  try{
    const params=new URLSearchParams({date,warehouse,courier:person.id,time});
    const {attempts,relatedAttempts=[],partial}=await api('/api/schedule-booking-attempts?'+params);
    if(sequence!==scheduleAttemptSequence||!dialog.open)return;
    body.innerHTML=(attempts.length?c360Table(['Rendszer','Próbálkozás ideje','Eredmény'],attempts.map(attempt=>[
      esc(attempt.source),timestamp(attempt.at),esc(attempt.message),
    ])):'<p>Ehhez a kezdéshez nincs naplózott foglalási próbálkozás.</p>')+
      (brief&&relatedAttempts.length?`<h4>A futár más kezdései ugyanitt</h4>${c360Table(['Kezdés','Rendszer','Legutóbbi eredmény'],relatedAttempts.map(attempt=>[
        esc(attempt.time),esc(attempt.source),esc(attempt.message),
      ]))}`:'')+
      (partial?'<p>A napló egyik forrása átmenetileg nem elérhető.</p>':'');
  }catch(error){
    if(sequence===scheduleAttemptSequence&&dialog.open)body.textContent=error.message;
  }
}

document.addEventListener('DOMContentLoaded',()=>{
  $('#schedule-month-brief-filters').addEventListener('click',event=>{
    const button=event.target.closest('[data-brief-filter]');
    if(!button||!scheduleBriefWarehouses)return;
    const id=button.dataset.briefFilter;
    if(id==='all'){
      if(!scheduleBriefSelectedFilters.size)return;
      scheduleBriefSelectedFilters.clear();
    }else if(!scheduleBriefSelectedFilters.delete(id)){
      scheduleBriefSelectedFilters.add(id);
    }
    renderScheduleMonthBrief();
  });
  document.addEventListener('click',event=>{
    const button=event.target.closest('[data-schedule-brief-courier]');
    if(!button)return;
    const {scheduleBriefCourier:id,name,date,warehouse,time,source,box,available,standbyOnly}=button.dataset;
    showScheduleShiftLog({person:{id,name,hub:source==='Hub',muszakpro:source==='MűszakPro'},
      date,warehouse,time,brief:true,box:box==='true',available:available==='true',standbyOnly:standbyOnly==='true'});
  });
  $('#schedule-month-open').addEventListener('click',()=>openSelectedScheduleMonthBrief());
  $('#schedule-month-brief-refresh').addEventListener('click',()=>{
    if(scheduleBriefMonth)openScheduleMonthBrief(scheduleBriefMonth,false,true,true).catch(()=>{});
  });
  $('#schedule-month').addEventListener('change',event=>{
    const month=event.target.value;
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return;
    const today=scheduleToday();
    scheduleState.day=today.startsWith(month)?today:month+'-01';
    openSchedule();
  });
  $('#schedule-search').addEventListener('input',event=>{
    scheduleState.query = event.target.value.trim();
    scheduleSelectFirstMatch();
    renderSchedule();
  });
  $('#schedule-match-filter').addEventListener('change',event=>{
    scheduleState.match = event.target.value;
    renderSchedule();
  });
  $('#schedule-board').addEventListener('click',event=>{
    const button = event.target.closest('button');
    if (!button) return;
    const {warehouse,date,move,shift,person} = button.dataset;
    if(button.dataset.calendarDay){
      scheduleState.day=button.dataset.calendarDay;
      scheduleState.warehouse=button.dataset.calendarWarehouse;
      scheduleState.selectedId=null;
      openSchedule();
      return;
    }
    if (button.hasAttribute('data-schedule-refresh')) { openSchedule(true); return; }
    if (person != null) { openScheduleLog(Number(person)); return; }
    if (warehouse) { scheduleState.warehouse = warehouse; openSchedule(); return; }
    if (move) { scheduleState.day = scheduleShiftDay(scheduleState.day,Number(move)); openSchedule(); return; }
    if (button.hasAttribute('data-today')) { scheduleState.day = scheduleToday(); openSchedule(); return; }
    if (date) scheduleState.day = date;
    else if (shift) scheduleState.selectedId = shift;
    else return;
    renderSchedule();
    if (date) $('.schedule-day[aria-pressed="true"]')?.focus();
    if (shift) $('.schedule-shift-select[aria-pressed="true"]')?.focus();
  });
});
