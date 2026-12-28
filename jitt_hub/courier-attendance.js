const attendanceBoard = $('[data-view="attendance"]');
$('#attendance-courier-search').innerHTML = c360SearchControls('attendance-c360-search');
const attendanceSearch = $('#attendance-c360-search-input');
const attendanceWarehouse = $('#attendance-warehouse');
const attendanceRows = $('#attendance-rows');
const attendanceRefresh = $('#attendance-refresh');
const attendanceStatus = $('#attendance-status');
const attendanceDetail = $('#attendance-detail');
const attendanceClock = new Intl.DateTimeFormat('hu-HU',{timeZone:'Europe/Budapest',hour:'2-digit',minute:'2-digit'});
const attendanceFilters = {all:'Összes',arrived:'Belépett',queue:'Várakozik',loading:'Rakodik',route:'Túrán',upcoming:'Várható',missing:'Nincs belépés',unknown:'Nincs friss adat'};
let attendanceData=null, attendanceLive=null, attendanceRequest=null, attendanceTimer=null, attendanceFilter='all', attendanceSelected='', attendanceDetailRequest=0;

function attendanceMerged() {
  const rows=new Map((attendanceData?.couriers||[]).map(row=>[String(row.courierId||'name:'+row.courierName),{...row,live:null}]));
  for(const live of attendanceLive?.couriers||[]){
    const id=String(live.courierId||'');if(!id)continue;
    if(rows.has(id)) rows.get(id).live=live;
    else rows.set(id,{courierId:id,courierName:live.courierName,shifts:[],checkin:'',status:'unknown',live});
  }
  return [...rows.values()];
}
function attendanceState(row) {
  const live=row.live;
  if(live&&!live.stale){
    if(live.status==='Rakodik')return ['loading','Rakodik'];
    if(live.status==='Sorban vár'||live.status==='Túrára vár')return ['queue',live.status];
    if(live.status==='Túrán'||live.routeActive)return ['route','Túrán'];
    if(live.departureAssignment)return ['assigned','Túra kiosztva'];
    if(live.status&&live.status!=='Nincs aktív jelzés')return ['other',live.status];
  }
  if(live?.departureAssignment)return ['assigned','Túra kiosztva'];
  if(row.status==='upcoming')return ['upcoming','Várható'];
  if(row.status==='due'||row.status==='overdue')return ['missing','Nincs belépés'];
  return ['unknown','Nincs friss adat'];
}
function attendanceMatch(row,filter){
  if(filter==='all')return true;
  if(filter==='arrived')return Boolean(row.checkin);
  if(filter==='queue'&&row.live?.waitingForRoute)return true;
  return attendanceState(row)[0]===filter;
}
function attendanceFiltered() {
  const hubId=c360HubId(attendanceSearch.value);
  const query=(c360AdjustmentQuery(attendanceSearch.value)||c360DatedCourierQuery(attendanceSearch.value))?'':c360SearchText(attendanceSearch.value).replace(/^#/,'');
  const liveFilter=c360ActiveQuery(query);
  const liveIds=liveFilter?new Set(c360SearchState(attendanceSearch.form).liveRows.map(row=>String(row.courierId))):null;
  const warehouse=attendanceWarehouse.value;
  return attendanceMerged().filter(row=>(!warehouse||row.shifts.some(s=>s.warehouse===warehouse)||row.live?.warehouse===warehouse||row.live?.waitingWarehouse===warehouse)&&
    (liveIds?liveIds.has(String(row.courierId)):hubId?String(row.courierId)===hubId:
      c360SearchText([row.courierName,row.courierId,...row.shifts.map(s=>s.start)].join(' ')).includes(query)));
}
function renderAttendance() {
  if(typeof renderWarehouseMap==='function')renderWarehouseMap();
  attendanceDetail.remove();
  const couriers=attendanceFiltered();
  for(const button of attendanceBoard.querySelectorAll('[data-attendance-filter]')){
    const filter=button.dataset.attendanceFilter,count=couriers.filter(row=>attendanceMatch(row,filter)).length;
    button.setAttribute('aria-pressed',String(filter===attendanceFilter));
    const strong=button.querySelector('strong');
    if(strong)strong.textContent=attendanceData?String(count):'—';
    else button.textContent=attendanceFilters[filter]+(attendanceData?' ('+count+')':'');
  }
  if(!attendanceData){attendanceRows.innerHTML='';return;}
  const rows=couriers.filter(row=>attendanceMatch(row,attendanceFilter));
  if(attendanceSelected&&!rows.some(row=>String(row.courierId)===attendanceSelected)){
    attendanceSelected='';attendanceDetailRequest++;attendanceDetail.hidden=true;
  }
  attendanceRows.innerHTML=rows.map(row=>{
    const id=String(row.courierId||''),live=row.live,[state,label]=attendanceState(row);
    const warehouses=[...new Set([...row.shifts.map(s=>s.warehouse),live?.warehouse].filter(Boolean))].join(' · ');
    const times=row.shifts.map(s=>esc(s.start)).join(' · ')||'—';
    const queue=live&&!live.stale&&live.queueAt?c360Time(live.queueAt):'—';
    const updated=live?.at?c360Time(live.at):'—';
    const name=esc(row.courierName||('Futár #'+id));
    return '<tr class="attendance-operational-row" data-selected="'+(id&&id===attendanceSelected)+'"><td>'+
      (id?'<button type="button" class="attendance-row-toggle" data-attendance-expand="'+esc(id)+'" aria-expanded="'+(id===attendanceSelected)+'" aria-label="'+name+' részletei">›</button>':'')+
      '<span class="attendance-person"><strong>'+name+'</strong>'+(id?'<small>#'+esc(id)+'</small>':'')+'</span></td>'+
      '<td>'+esc(warehouses||'—')+'</td><td>'+times+'</td><td>'+esc(row.checkin||'—')+'</td><td>'+esc(queue)+'</td>'+
      '<td><span class="attendance-operational-badge" data-state="'+state+'">'+esc(label)+'</span>'+(live?.waitingForRoute&&!['Túrára vár','Sorban vár'].includes(live.status)?'<small>Indulási tábla: túrára vár · eltérő jelzés</small>':'')+'</td><td>'+esc(live?.routeId?'#'+live.routeId:'—')+'</td><td>'+esc(updated)+'</td></tr>';
  }).join('')||'<tr><td colspan="8" class="attendance-empty">Nincs futár ebben a nézetben.</td></tr>';
  if(attendanceSelected){
    const selected=[...attendanceRows.querySelectorAll('[data-attendance-expand]')].find(button=>button.dataset.attendanceExpand===attendanceSelected)?.closest('tr');
    if(selected){const detailRow=document.createElement('tr');detailRow.className='attendance-inline-detail-row';const cell=document.createElement('td');cell.colSpan=8;cell.appendChild(attendanceDetail);detailRow.appendChild(cell);selected.after(detailRow);}
  }
}
async function loadAttendance() {
  if(attendanceRequest)return;
  const controller=attendanceRequest=new AbortController();attendanceRefresh.disabled=true;
  if(!attendanceData)attendanceStatus.textContent='A mai adatok betöltése…';
  try{
    const [day,live]=await Promise.allSettled([api('/api/courier-attendance',{signal:controller.signal,cache:'no-store'}),api('/api/courier360-active?scope=all',{signal:controller.signal,cache:'no-store'})]);
    if(attendanceRequest!==controller)return;
    if(day.status!=='fulfilled')throw Error('A jelenléti adatok nem érhetők el.');
    attendanceData=day.value;attendanceLive=live.status==='fulfilled'?live.value:null;
    $('#attendance-date').textContent=new Intl.DateTimeFormat('hu-HU',{timeZone:'UTC',dateStyle:'full'}).format(new Date(attendanceData.date+'T00:00:00Z'));
    const sync=attendanceData.syncedAt?attendanceClock.format(new Date(attendanceData.syncedAt)):'nincs adat';
    const latest=(attendanceLive?.couriers||[]).filter(r=>r.at&&!r.stale&&String(r.source||'').startsWith('Kifli Hub')).map(r=>Date.parse(r.at)).filter(Number.isFinite).sort((a,b)=>b-a)[0];
    attendanceStatus.textContent='Giriton: '+sync+(attendanceData.attendanceFresh?'':' · elavult')+' · Hub: '+(latest?attendanceClock.format(new Date(latest)):'nincs friss adat')+(attendanceData.partial||attendanceLive?.partial?' · egyes források hiányosak':'')+(live.status==='rejected'?' · Hub nem elérhető':'');
    if(c360ActiveQuery(attendanceSearch.value))c360RenderSearch(attendanceSearch,{expand:false});else renderAttendance();
    if(attendanceSelected)loadAttendanceDetail(attendanceSelected);
  }catch{if(attendanceRequest===controller){attendanceLive=null;renderAttendance();attendanceStatus.textContent='A jelenléti frissítés sikertelen. Próbáld újra.';}}
  finally{if(attendanceRequest===controller){attendanceRequest=null;attendanceRefresh.disabled=false;}}
}
async function loadAttendanceDetail(id){
  const row=attendanceMerged().find(item=>String(item.courierId)===id);if(!row)return;
  const request=++attendanceDetailRequest,date=attendanceData.date;
  attendanceDetail.hidden=false;
  const details=row.live?.departureAssignment?.loadingDetails||(!row.live?.stale?row.live?.loadingDetails:null);
  const packing=details?.items?.length?details.items.map(item=>esc(item.label)+': '+esc(item.value)).join('<br>'):'Nincs adat';
  const figures=[...(details?.counts||[]),...(details?.times||[])].map(item=>esc(item.label)+': '+esc(item.value)).join(' · ');
  attendanceDetail.innerHTML='<div class="attendance-detail-person"><strong>'+esc(row.courierName)+'</strong><small>#'+esc(id)+'</small><p>Rámpaszakasz: <strong>'+esc(details?.ramp||'Nincs adat')+'</strong></p><p>Rakodnivaló:<br><strong>'+packing+'</strong></p>'+(figures?'<p>'+figures+'</p>':'')+'<button type="button" class="c360-button" data-attendance-courier="'+esc(id)+'">Futár 360 megnyitása ↗</button></div><div><h3>Eseményidővonal · mai nap</h3><div data-attendance-timeline role="status">Események betöltése…</div></div><button type="button" class="attendance-detail-close" data-attendance-close aria-label="Részletek bezárása">×</button>';
  try{
    const result=await api('/api/courier360?'+new URLSearchParams({courier:id,date,month:date.slice(0,7),scope:'timeline'}));
    if(request!==attendanceDetailRequest||attendanceSelected!==id||result.date!==date||String(result.courier?.id)!==id)return;
    attendanceDetail.querySelector('[data-attendance-timeline]').innerHTML=c360DailyRoutes({date,operational:result.operational,sources:result.sources});
  }catch{if(request===attendanceDetailRequest&&attendanceSelected===id)attendanceDetail.querySelector('[data-attendance-timeline]').textContent='Az események most nem érhetők el.';}
}
function openAttendance(){loadAttendance();attendanceTimer ||= setInterval(()=>{if(!document.hidden&&!$('#app').classList.contains('courier360-open'))loadAttendance()},30000);}
function closeAttendance(){clearInterval(attendanceTimer);attendanceTimer=null;attendanceRequest?.abort();attendanceRequest=null;attendanceData=null;attendanceLive=null;attendanceSelected='';attendanceDetailRequest++;attendanceDetail.hidden=true;const searchState=c360SearchState(attendanceSearch.form);searchState.sequence++;searchState.liveRows=[];c360DismissSearch(attendanceSearch.form);attendanceRefresh.disabled=false;renderAttendance();}
function attendanceSearchOptions(){return attendanceMerged().map(row=>({...row,searchTerms:row.shifts.map(s=>s.start).join(' ')}));}
function openAttendanceCourier(id,tab='live'){return openCourier360(id,{date:tab==='cars'?c360DefaultDayForMonth(c360OperationalMonth()):attendanceData?.date||c360Today(),tab,backLabel:'Vissza a mai jelenléthez'});}
attendanceSearch.form.addEventListener('c360-search-change',renderAttendance);
attendanceWarehouse.addEventListener('change',renderAttendance);
attendanceRefresh.addEventListener('click',loadAttendance);
attendanceBoard.addEventListener('click',event=>{
  const route=event.target.closest('[data-c360-monthly-route]');
  if(route&&attendanceSelected){event.stopPropagation();const row=attendanceMerged().find(item=>String(item.courierId)===attendanceSelected);c360OpenRoute(route.dataset.c360MonthlyRoute,route.dataset.routeDate,attendanceSelected,{routeName:row?.courierName});return;}
  const filter=event.target.closest('[data-attendance-filter]');if(filter){if(c360ActiveQuery(attendanceSearch.value))attendanceSearch.value='';attendanceFilter=filter.dataset.attendanceFilter;renderAttendance();return;}
  const toggle=event.target.closest('[data-attendance-expand]');if(toggle){const id=toggle.dataset.attendanceExpand;attendanceSelected=attendanceSelected===id?'':id;attendanceDetailRequest++;attendanceDetail.hidden=!attendanceSelected;renderAttendance();if(attendanceSelected)loadAttendanceDetail(id);return;}
  if(event.target.closest('[data-attendance-close]')){attendanceSelected='';attendanceDetailRequest++;attendanceDetail.hidden=true;renderAttendance();return;}
  const courier=event.target.closest('[data-attendance-courier]');if(courier)openAttendanceCourier(courier.dataset.attendanceCourier);
});
