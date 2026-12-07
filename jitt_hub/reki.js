let rekiPayload = null;
let rekiMonth = '';
let rekiRequest = 0;
let rekiView = 'quality';
const rekiText = value => String(value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const rekiTopics = {lateShift:'Műszakkésés', noShow:'No-show', uncleanedTimeWindowLate:'Címkésés', cleanedTimeWindowLate:'Címkésés', inTransitDelay:'Menet közben', inTransitBagMissing:'Táskahiány'};
const rekiForwarded = row => Boolean(row.forwarded_at) || row.status === 'forwarded';
const rekiOpen = row => !rekiForwarded(row) && ['open','new','in_review'].includes(row.status);
const rekiRoutes = row => [...new Set((row.affected_items || []).map(item=>String(item.routeId || item.route_id || '')).filter(Boolean))];
const rekiStates = {unrecorded:'Önálló jelzés', open:'Nyitott', forwarded:'Továbbított', closed:'Lezárt', unknown:'Ismeretlen állapot'};
const rekiSignalTopics = {delay:'Túra közbeni késés', bag_missing:'Táskahiány', problem:'Túra közbeni probléma'};
const rekiStandalone = row => row.id?.startsWith('signal:');
const rekiOperations = row => rekiStandalone(row) || /^inTransit/.test(row.topic) ||
  row.affected_items?.some(item=>['route','shift'].includes(item.signalKind));
function rekiState(row){
  if(rekiStandalone(row))return 'unrecorded';
  if(['closed','resolved','rejected'].includes(row.status))return 'closed';
  if(rekiForwarded(row))return 'forwarded';
  return rekiOpen(row)?'open':'unknown';
}
function rekiTopic(row){
  if(rekiStandalone(row)&&row.kind==='route')return rekiSignalTopics[row.alert_type]||'Menet közbeni jelzés';
  if(row.affected_items?.some(item=>item.signalKind==='route'))return 'Menet közben';
  return rekiTopics[row.topic]||row.topic||'Reklamáció';
}
function rekiDuration(start,end){
  const minutes=Math.round((Date.parse(end)-Date.parse(start))/60000);
  return Number.isFinite(minutes)&&minutes>=0?`${Math.floor(minutes/60)} óra ${minutes%60} perc`:'—';
}
function clearReki(){
  rekiRequest++;
  rekiMonth='';
  rekiPayload=null;
  rekiView='quality';
  $('#reki-filter').value='all';
  $('#reki-search').value='';
  $('#courier360-reki-month').value='';
  $$('[data-reki-view]').forEach(button=>{
    button.setAttribute('aria-pressed',String(button.dataset.rekiView===rekiView));
    button.querySelector('[data-reki-count]').textContent='—';
  });
  $('#reki-list').replaceChildren();
  if($('#reki-dialog').open)$('#reki-dialog').close();
}
function openRekiView(overview){
  $('#courier360-reki-period').hidden=!overview;
  const month=$('#courier360-reki-month');
  if(overview&&!month.value)month.value=c360Today().slice(0,7);
  return loadReki();
}
async function loadReki(){
  const month=$('#courier360-reki-period').hidden ? $('#month').value : $('#courier360-reki-month').value;
  if(!month)return;
  const sequence=++rekiRequest;
  if(rekiMonth!==month){rekiPayload=null;$('#reki-list').replaceChildren();}
  $('#reki-count').textContent='Reklamációk betöltése…';
  $('#reki-refresh').disabled=true;
  try{
    const payload=await api('/api/courier-reki?month='+encodeURIComponent(month));
    if(sequence!==rekiRequest)return;
    rekiMonth=month;
    rekiPayload=payload;
    renderReki();
  }catch(error){
    if(sequence===rekiRequest)$('#reki-count').textContent=error.message;
  }finally{
    if(sequence===rekiRequest)$('#reki-refresh').disabled=false;
  }
}
function renderReki(){
  if(!rekiPayload)return;
  const {cases,excel,couriers}=rekiPayload;
  const rows=[...cases,...excel.map(row=>({...row,id:'excel:'+row.id,topic:'uncleanedTimeWindowLate',status:'forwarded',forwarded_at:row.submitted_at,affected_items:[{routeId:row.route_id,date:row.work_date}]}))];
  rows.push(...rekiPayload.signals.map(row=>({...row,id:'signal:'+row.kind+':'+row.id,
    topic:row.kind==='shift'?'lateShift':row.alert_type==='bag_missing'?'inTransitBagMissing':'inTransitDelay',
    message:row.message||row.shift_name,affected_items:[{routeId:row.route_id,date:row.work_date}]})));
  const operations=rows.filter(rekiOperations);
  const available=rekiView==='operations'?operations:rows.filter(row=>!rekiOperations(row));
  const counts={quality:rows.length-operations.length,operations:operations.length};
  $$('[data-reki-view]').forEach(button=>{
    button.querySelector('[data-reki-count]').textContent=nf.format(counts[button.dataset.rekiView]);
  });
  const standaloneOption=$('#reki-filter').querySelector('[value="unrecorded"]');
  standaloneOption.hidden=rekiView!=='operations';
  if(standaloneOption.hidden&&standaloneOption.selected)$('#reki-filter').value='all';
  const filter=$('#reki-filter').value,query=rekiText($('#reki-search').value.trim());
  const hubId=c360HubId(query);
  const names=new Map(couriers.map(row=>[String(row.courier_id),row.courier_name]));
  const groups=new Map();
  for(const row of available){
    const id=String(row.courier_id);
    const name=names.get(id)||row.courier_name||'Futár';
    const matchesCourier=hubId?id===hubId:rekiText(name+' #'+id).includes(query)||id.includes(query);
    if(!matchesCourier&&(hubId||!rekiRoutes(row).some(route=>rekiText(route).includes(query))))continue;
    const state=rekiState(row);
    if(filter!=='all' && (filter==='forwarded'?!rekiForwarded(row):filter!==state))continue;
    if(!groups.has(id))groups.set(id,{name,id,rows:[],pending:0});
    const group=groups.get(id);
    group.rows.push(row);
    group.pending+=Number(state==='open'||state==='unrecorded');
  }
  const result=[...groups.values()].sort((a,b)=>b.pending-a.pending||a.name.localeCompare(b.name,'hu')||a.id.localeCompare(b.id));
  const list=$('#reki-list');
  const open=new Set([...list.querySelectorAll('details[open]')].map(card=>card.dataset.rekiCourier));
  const visibleCount=result.reduce((total,group)=>total+group.rows.length,0);
  $('#reki-count').textContent=`${nf.format(result.length)} futár · ${nf.format(visibleCount)} találat`;
  list.innerHTML=result.map(group=>`
    <details class="compare-card reki-courier" data-reki-courier="${esc(group.id)}" ${open.has(group.id)?'open':''}>
      <summary><strong>${esc(group.name)}</strong> · #${esc(group.id)}<span class="reki-courier-summary">${nf.format(group.rows.length)} tétel</span></summary>
      <ul class="reki-rows">${group.rows.sort((a,b)=>String(b.created_at||b.forwarded_at).localeCompare(String(a.created_at||a.forwarded_at))).map(rekiListItem).join('')}</ul>
    </details>`).join('')||'<div class="empty">Nincs találat a kiválasztott hónapban ezekkel a szűrőkkel.</div>';
  const byId=new Map(available.map(row=>[String(row.id),row]));
  $('#reki-list').onclick=event=>{
    const button=event.target.closest('[data-reki-case]');
    if(button)openRekiCase(byId.get(button.dataset.rekiCase));
  };
}
function rekiListItem(row){
  const state=rekiState(row);
  const routes=rekiRoutes(row);
  const date=row.created_at||row.forwarded_at;
  return `<li class="reki-row">
    <button type="button" class="c360-button" data-reki-case="${esc(row.id)}" aria-haspopup="dialog">${esc(rekiTopic(row))}</button>
    <div><span class="reki-state" data-state="${state}">${rekiStates[state]}</span>
      <p class="reki-row-meta">${routes.length?'Route ID '+esc(routes.join(', '))+' · ':''}${date?c360Date(date):'Nincs rögzített időpont'}</p></div>
  </li>`;
}
function openRekiCase(row){
  const dialog=$('#reki-dialog');
  $('#reki-title').textContent=`${row.courier_name||'Futár'} · #${row.courier_id}`;
  const query=new URLSearchParams({'hub-quality':rekiForwarded(row)?'forwarded':'open'});
  if(String(row.id).startsWith('signal:'))query.set('quality-search',rekiRoutes(row)[0]||row.courier_id);
  else query.set('quality-case',row.id);
  $('#reki-case').innerHTML=`<h3>${esc(rekiTopic(row))}</h3>
    <p>${rekiRoutes(row).length?'Route ID '+esc(rekiRoutes(row).join(', ')):''}</p>
    ${row.message?`<p>${esc(row.message)}</p>`:''}
    <p>${rekiStates[rekiState(row)]}</p>
    <dl><dt>Beküldve</dt><dd>${c360Date(row.created_at)}</dd><dt>Továbbítva</dt><dd>${c360Date(row.forwarded_at)}</dd><dt>Válasz érkezett</dt><dd>${c360Date(row.responded_at)}</dd><dt>Beküldéstől továbbításig</dt><dd>${rekiDuration(row.created_at,row.forwarded_at)}</dd><dt>Továbbítástól válaszig</dt><dd>${rekiDuration(row.forwarded_at,row.responded_at)}</dd></dl>
    ${row.admin_response?`<p>${esc(row.admin_response)}</p>`:''}
    ${String(row.id).startsWith('excel:')?`<p>Excelből továbbítva · ${esc(row.source_filename||'')}${row.source_row?' · '+esc(row.source_row)+'. sor':''}</p>`:`<a class="c360-button" href="https://futar.jitt.hu/?${esc(query.toString())}" target="_blank" rel="noopener">Reklamáció kezelése a PWA-ban ↗</a>`}`;
  dialog.showModal();
}
document.addEventListener('DOMContentLoaded',()=>{
  const buttons=$$('[data-reki-view]');
  buttons.forEach(button=>button.onclick=()=>{
    rekiView=button.dataset.rekiView;
    buttons.forEach(item=>item.setAttribute('aria-pressed',String(item===button)));
    renderReki();
  });
  $('#reki-refresh').onclick=loadReki;
  $('#courier360-reki-month').onchange=loadReki;
  $('#reki-filter').onchange=renderReki;
  $('#reki-search').oninput=renderReki;
});
