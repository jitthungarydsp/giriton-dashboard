const dailyTaskGroups = {
  roster: {title: 'Futárnévsor'},
  statuses: {title:'Futár státuszok',empty:'Nincs elszámolási státusz a kiválasztott hónaphoz.'},
  quality: {title: 'Szöveges futárreklamációk', empty: 'Nincs átnézésre váró szöveges futárreklamáció.'},
  settlement: {title: 'Elszámolási reklamációk', empty: 'Nincs nyitott elszámolási reklamáció.'},
  shifts: {title: 'Hub–MűszakPro eltérések', empty: 'A mai MűszakPro-foglalásoknál nincs jelzett eltérés.', note: 'Az összevetés a mai MűszakPro-foglalásokból indul ki.'},
  absences: {title: 'Nem jelentek meg', empty: 'A jelenléti adatokban nincs rögzített hiányzás.'},
  payments: {title: 'Kifizetésre várnak', empty: 'Nincs kifizetésre váró elszámolás.'},
  advances: {title: 'Fizetési előlegek', empty: 'Nincs megjeleníthető fizetésielőleg-igény.', note:'A kifizetett és lezárt igények a futár részletes előlegadataiban láthatók.'},
};
const dailyRosterColumns = [
  ['name', 'Futár'], ['workflows', 'Elszámolás'], ['settlement', 'Elszámolási reklamáció'],
  ['quality', 'Futárreklamáció'], ['advances', 'Fizetési előleg'],
];
const dailyTaskStatuses = {new: 'Új', open: 'Nyitott', in_review: 'Vizsgálat alatt', in_progress: 'Folyamatban'};
const advanceStatuses = {plan:'Aktív törlesztési terv',requested:'Előlegigény elbírálásra vár',approved:'Jóváhagyott igény',paid:'Folyósítva',closed:'Kifizetve és lezárva',rejected:'Elutasítva',done:'Lezárt törlesztési terv',cancelled:'Törölt törlesztési terv'};
let dailyTasksPayload = null;
let dailyTaskGroup = 'roster';
let dailyTasksSequence = 0;
let dailySettlementMonthOverride = '';
let dailyStatusFilter = '';
let dailyPreparedOnly = false;
let dailyRosterSort = {column: 'name', direction: 'ascending'};
const dailyRosterExpanded = new Set();

function openDailyTasksView() {
  closeWorkPanel($('#daily-task-float'));
  loadDailyTasks();
}

function openDailyTasksPanel() {
  const panel = $('#daily-task-float');
  $('#daily-task-float-body').append($('#daily-task-content'));
  openWorkPanel(panel);
  loadDailyTasks();
}

function clearDailyTasks() {
  dailyTasksSequence++;
  dailyTasksPayload = null;
  dailySettlementMonthOverride = '';
  dailyTaskGroup = 'roster';
  dailyRosterSort = {column: 'name', direction: 'ascending'};
  dailyRosterExpanded.clear();
  const list = $('#daily-task-rows');
  list.replaceChildren();
  list.setAttribute('aria-busy', 'false');
  $('#daily-task-roster').replaceChildren();
  $('#daily-task-refresh').disabled = false;
  $('#daily-task-search').value = '';
  dailyStatusFilter = '';
  dailyPreparedOnly = false;
  const preparedFilter=document.querySelector('#daily-prepared-only');
  if(preparedFilter)preparedFilter.checked=false;
  $('#daily-task-operational-month').value = '';
  $('#daily-task-settlement-month').value = '';
  $('#daily-task-status').textContent = '';
  $('#daily-task-note').hidden = true;
  $('#daily-task-cart-open').hidden = true;
  $$('[data-daily-group] .daily-task-count').forEach(count => { count.textContent = '—'; });
}

async function loadDailyTasks() {
  const operational = $('#daily-task-operational-month');
  const settlement = $('#daily-task-settlement-month');
  if (!operational.value) operational.value = c360Today().slice(0,7);
  if (!operational.reportValidity() || !settlement.reportValidity()) return;
  const sequence = ++dailyTasksSequence;
  const status = $('#daily-task-status');
  const button = $('#daily-task-refresh');
  button.disabled = true;
  status.textContent = 'Feladatok betöltése…';
  $('#daily-task-rows').setAttribute('aria-busy', 'true');
  $('#daily-task-roster').setAttribute('aria-busy', 'true');
  try {
    const params = new URLSearchParams({operationalMonth:operational.value});
    if (dailySettlementMonthOverride) params.set('settlementMonth',dailySettlementMonthOverride);
    const payload = await api('/api/daily-tasks?'+params);
    if (sequence !== dailyTasksSequence) return;
    dailyTasksPayload = payload;
    settlement.value = payload.settlementMonth || '';
    loadHubPwaSettings(settlement.value);
    const date = new Date(payload.date + 'T12:00:00Z');
    const label = date.toLocaleDateString('hu-HU', {timeZone: 'Europe/Budapest', weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'});
    const time = new Date(payload.generatedAt).toLocaleTimeString('hu-HU', {timeZone: 'Europe/Budapest', hour: '2-digit', minute: '2-digit'});
    status.textContent = `${label} · Frissítve ${time}${payload.settlementMonth === null ? ' · Válassz elszámolási hónapot.' : ''}`;
    renderDailyTasks();
  } catch {
    if (sequence !== dailyTasksSequence) return;
    dailyTasksPayload = null;
    status.textContent = 'A napi lista nem tölthető be. Próbáld újra a Frissítés gombbal.';
    renderDailyTasks();
  } finally {
    if (sequence === dailyTasksSequence) {
      button.disabled = false;
      $('#daily-task-rows').setAttribute('aria-busy', 'false');
      $('#daily-task-roster').setAttribute('aria-busy', 'false');
    }
  }
}

function dailyTaskRow(row, index, group = dailyTaskGroup) {
  const id = String(row.courier_id ?? '');
  const hasCourier = /^\d{1,12}$/.test(id);
  const identity = `<strong>${esc(row.courier_name || 'Ismeretlen futár')}</strong>${id ? ` <span class="muted">#${esc(id)}</span>` : ''}`;
  const actionButton = (label, dialog = false) => hasCourier
    ? `<button type="button" class="c360-button" data-daily-row="${index}" data-daily-row-group="${esc(group)}"${dialog ? ' aria-haspopup="dialog"' : ''}>${label}</button>`
    : '';
  if (group === 'shifts') {
    const startTime = time => time ? esc(time.slice(0, 5)) : '—';
    const date = dailyTasksPayload.date;
    const time = String(row.muszakpro_shift_start_time ?? '').slice(0, 5);
    const name = row.courier_name || 'Ismeretlen futár';
    return `<li class="daily-task-row"><div>${identity}<p>${esc(row.comparison_reason)}</p>
      <p>${scheduleAvailabilityMark(row.hubPlaceAvailable)} ${row.warehouse_code ? esc(row.warehouse_code) + ' · ' : ''}MűszakPro ${startTime(row.muszakpro_shift_start_time)} · Hub ${startTime(row.hub_booking_shift_start_time)}</p></div>
      <div class="daily-task-actions">${actionButton('Műszakok megnyitása')}
      ${hasCourier?`<button type="button" class="c360-button" data-courier-day-booking data-booking-date="${esc(date)}" data-booking-courier="${esc(id)}"
        data-booking-name="${esc(name)}" aria-haspopup="dialog">Napi foglalás</button>`:''}
      ${row.hubPlaceAvailable===true?scheduleQuickCartButton(date,row.warehouse_code,time,id,name):''}</div></li>`;
  }
  if (group === 'absences') {
    const marks = row.attendance.map(shift => [shift.warehouse, shift.start, shift.shift].filter(Boolean).join(' · '));
    const hub = Object.entries(row.hub).map(([warehouse, count]) => `${warehouse} · ${nf.format(count)} műszak`);
    return `<li class="daily-task-row"><div>${identity}
      ${marks.length ? `<p>Rögzített hiányzás – ${esc(marks.join(', '))}</p>` : ''}
      ${hub.length ? `<p>Hub által jelzett no-show – ${esc(hub.join(', '))}</p>` : ''}</div>
      ${actionButton('Műszakok megnyitása')}</li>`;
  }
  if (group === 'workflows') {
    return `<li class="daily-task-row"><div><strong>${esc(monthLabel(row.period_start.slice(0, 7)))}</strong><p>${esc(row.dashboard_status_label)}</p></div>
      ${actionButton('Elszámolás megnyitása', true)}</li>`;
  }
  if (group === 'payments') {
    return `<li class="daily-task-row"><div>${identity}<p>${esc(monthLabel(row.period_start.slice(0, 7)))}${row.warehouse ? ' · ' + esc(row.warehouse) : ''}</p></div>
      <div class="daily-task-actions"><strong>${huf(row.payable_huf)}</strong>${actionButton('Kifizetés részletei', true)}</div></li>`;
  }
  if (group === 'advances') {
    const next = row.nextPeriod ? ` · Következő nyitott részlet ${esc(monthLabel(row.nextPeriod.slice(0, 7)))}` : '';
    const remaining = row.remaining != null ? `<p>Hátralévő törlesztés ${huf(row.remaining)}${next}</p>` : '';
    return `<li class="daily-task-row${row.status==='approved'?' daily-advance-approved':''}"><div>${identity}<p>${esc(advanceStatuses[row.status]||row.status||'Ismeretlen állapot')} · Kezdés ${c360Date(row.start_date, false)}</p>${remaining}</div>
      <div class="daily-task-actions"><strong>${huf(row.requested_amount_huf)}</strong>${actionButton('Előleg kezelése', true)}</div></li>`;
  }

  const isQuality = group === 'quality';
  const label = isQuality ? rekiTopic(row) : complaintActionLabel(row.document_type);
  const period = row.document_month ? ` · ${esc(monthLabel(row.document_month.slice(0, 7)))}` : '';
  const created = row.created_at ? ` · Beérkezett ${c360Date(row.created_at)}` : '';
  const action = isQuality
    ? actionButton('Reklamáció megnyitása', true)
    : hasCourier && row.document_month
      ? actionButton('Reklamáció megnyitása', true)
      : '';
  const affected = isQuality ? (row.affected_items || []).map(item => [item.date,
    item.routeId ? `Túra #${item.routeId}` : item.label].filter(Boolean).join(' · ')).filter(Boolean) : [];
  const pinned=group==='settlement'&&hasCourier&&row.id&&row.document_month;
  const pinButton=pinned?`<button type="button" class="c360-button" data-daily-pin-row="${index}" data-daily-pin-courier="${esc(id)}" aria-pressed="${c360PinnedCouriers.has(id)}">${c360PinnedCouriers.has(id)?'Kitűzve alul':'Kitűzés alulra'}</button>`:'';
  return `<li class="daily-task-row"><div>${identity}<p>${esc(label)}${period}${created}</p>
    ${affected.length ? `<p>${esc([...new Set(affected)].join(', '))}</p>` : ''}
    ${isQuality && row.message ? `<p class="reki-message">${esc(row.message)}</p>` : ''}</div>
    <div class="daily-task-actions"><span class="tag">${esc(isQuality && rekiStandalone(row) ? 'Szöveges jelzés' : dailyTaskStatuses[row.status] || row.status)}</span>${pinButton}${action}</div></li>`;
}

function renderDailyRoster(root, query, hubId) {
  if (!dailyTasksPayload) { root.replaceChildren(); return; }
  const columns = dailyRosterColumns.slice(1);
  const couriers = new Map();
  const addCourier = row => {
    const id = String(row.courier_id ?? '');
    if (!/^\d{1,12}$/.test(id)) return null;
    if (!couriers.has(id)) couriers.set(id, {id, name: row.courier_name || `Futár #${id}`, groups: {}});
    return couriers.get(id);
  };
  for (const row of dailyTasksPayload.roster?.rows || []) addCourier(row);
  for (const [group] of columns) {
    (dailyTasksPayload[group]?.rows || []).forEach((row, index) => {
      const courier = addCourier(row);
      if (courier && (group!=='advances'||['plan','requested','approved','paid'].includes(row.status)||Number(row.remaining)>0)) (courier.groups[group] ||= []).push({row,index});
    });
  }
  const available = group => Array.isArray(dailyTasksPayload[group]?.rows);
  const nameOrder = (a,b) => a.name.localeCompare(b.name, 'hu', {numeric:true}) || Number(a.id) - Number(b.id);
  const {column,direction} = dailyRosterSort;
  const order = direction === 'ascending' ? 1 : -1;
  const rows = [...couriers.values()].filter(courier => hubId ? courier.id === hubId : rekiText(`${courier.name} ${courier.id}`).includes(query));
  rows.sort((a,b) => column === 'name' ? order * nameOrder(a,b) :
    order * (Number(Boolean(a.groups[column]?.length)) - Number(Boolean(b.groups[column]?.length))) || nameOrder(a,b));
  const header = dailyRosterColumns.map(([key,label]) => {
    const selected = key === column;
    const arrow = selected ? (direction === 'ascending' ? '↑' : '↓') : '↕';
    return `<th scope="col"${selected ? ` aria-sort="${direction}"` : ''}><button class="c360-button" type="button" data-daily-sort="${key}">${label} <span aria-hidden="true">${arrow}</span></button></th>`;
  }).join('');
  const warning = dailyTasksPayload.roster?.error ? '<p class="muted">A teljes futárnévsor nem érhető el.</p>' : '';
  root.innerHTML = `${warning}<div class="daily-roster-scroll"><table class="daily-roster-table" aria-label="Futárok nyitott ügyei"><thead><tr>${header}</tr></thead><tbody>${rows.map(courier => {
    const expanded = dailyRosterExpanded.has(courier.id);
    const detailId = `daily-roster-courier-${courier.id}`;
    const dots = columns.map(([group,label]) => {
      const status = !available(group) ? ['unknown','Az állapot nem ellenőrizhető'] : courier.groups[group]?.length ? ['open','Van nyitott ügy'] : ['clear','Nincs nyitott ügy'];
      return `<td><span class="daily-roster-light" data-status="${status[0]}" role="img" title="${label} · ${status[1]}" aria-label="${label} · ${status[1]}"></span></td>`;
    }).join('');
    const details = expanded ? columns.map(([group,label]) => {
      const tasks = courier.groups[group];
      if (!tasks?.length) return available(group) ? '' : `<section><h4>${label}</h4><p>Az állapot nem ellenőrizhető.</p></section>`;
      return `<section><h4>${label}</h4><ul class="daily-task-rows">${tasks.map(({row,index}) => dailyTaskRow(row,index,group)).join('')}</ul></section>`;
    }).join('') || '<p>Nincs nyitott ügy.</p>' : '';
    return `<tr><th scope="row"><button type="button" class="c360-button daily-roster-name" data-daily-roster-toggle="${courier.id}" aria-controls="${detailId}" aria-expanded="${expanded}">${esc(courier.name)} <span class="muted">#${courier.id}</span></button></th>${dots}</tr>
      <tr id="${detailId}" class="daily-roster-detail"${expanded ? '' : ' hidden'}><td colspan="5">${details}</td></tr>`;
  }).join('') || '<tr><td colspan="5">Nincs találat.</td></tr>'}</tbody></table></div>`;
}

function dailyVisibleRows(group,rows) {
  return (rows||[]).map((row,index)=>({row,index})).filter(({row})=>group!=='advances'||!['paid','closed','done'].includes(row.status));
}

function renderDailyTasks() {
  $$('[data-daily-group]').forEach(button => {
    const group = button.dataset.dailyGroup;
    const rows = dailyTasksPayload?.[group]?.rows;
    button.setAttribute('aria-pressed', String(group === dailyTaskGroup));
    const count = button.querySelector('.daily-task-count');
    if (count) count.textContent = rows ? nf.format(dailyVisibleRows(group,rows).length) : '—';
  });
  const group = dailyTaskGroups[dailyTaskGroup];
  $('#daily-status-filters').hidden=dailyTaskGroup!=='statuses';
  $('#daily-task-search').placeholder=dailyTaskGroup==='statuses'?'Futárnév vagy Courier ID':'Futárnév vagy Courier ID';
  $('#daily-task-cart-open').hidden = dailyTaskGroup !== 'shifts';
  $('#daily-task-heading').textContent = group.title;
  $('#daily-advance-new').hidden=dailyTaskGroup!=='advances';
  const list = $('#daily-task-rows');
  const roster = $('#daily-task-roster');
  roster.hidden = !['roster','statuses'].includes(dailyTaskGroup);
  list.hidden = !roster.hidden;
  const section = dailyTasksPayload?.[dailyTaskGroup];
  const note = $('#daily-task-note');
  note.textContent = section?.note || group.note || '';
  note.hidden = !note.textContent;
  const query = rekiText($('#daily-task-search').value.trim());
  const hubId=c360HubId(query);
  if (dailyTaskGroup === 'roster') { renderDailyRoster(roster,query,hubId); return; }
  if (dailyTaskGroup === 'statuses') { renderDailyCourierStatuses(roster,query,hubId); return; }
  if (!section) {
    list.replaceChildren();
    return;
  }
  const visible=dailyVisibleRows(dailyTaskGroup,section.rows);
  const rows = visible.map(({row,index}) => {
    const matches=hubId?String(row.courier_id)===hubId:rekiText(`${row.courier_name ?? ''} ${row.courier_id ?? ''}`).includes(query);
    return matches?dailyTaskRow(row,index):'';
  }).join('');
  const message = section.error || (visible.length ? 'Nincs találat a keresésre.' : section.empty || group.empty);
  list.innerHTML = rows || `<li class="empty">${esc(message)}</li>`;
  if(dailyTaskGroup==='shifts')renderScheduleBookingAttempts();
}

document.addEventListener('DOMContentLoaded', () => {
  const panel = $('#daily-task-float');
  panel.addEventListener('work-panel-closed', () => {
    $('[data-view="daily"]').append($('#daily-task-content'));
  });
  $('#daily-task-refresh').onclick = loadDailyTasks;
  const changeMonth = () => {
    dailyTasksPayload = null;
    renderDailyTasks();
    loadDailyTasks();
  };
  $('#daily-task-operational-month').onchange = changeMonth;
  $('#daily-task-settlement-month').onchange = event => {
    dailySettlementMonthOverride = event.target.value;
    changeMonth();
  };
  $('#daily-task-latest-settlement').onclick = () => {
    dailySettlementMonthOverride = '';
    $('#daily-task-settlement-month').value = '';
    changeMonth();
  };
  $('#daily-task-search').oninput = renderDailyTasks;
  $('#daily-advance-new').onclick=()=>{const dialog=$('#daily-advance-choose'),select=$('#daily-advance-choose-form select');const people=[...(dailyTasksPayload?.roster?.rows||[])].filter(row=>/^\d{1,12}$/.test(String(row.courier_id||''))).sort((a,b)=>String(a.courier_name||'').localeCompare(String(b.courier_name||''),'hu'));select.innerHTML='<option value="">Válassz futárt</option>'+people.map(row=>`<option value="${esc(row.courier_id)}">${esc(row.courier_name||'Futár')} #${esc(row.courier_id)}</option>`).join('');dialog.showModal();};
  $('#daily-advance-choose-form').onsubmit=event=>{event.preventDefault();const select=event.currentTarget.elements.courier;if(!select.value)return;const person=(dailyTasksPayload?.roster?.rows||[]).find(row=>String(row.courier_id)===select.value);$('#daily-advance-choose').close();c360OpenAdvance({id:select.value,name:person?.courier_name});};
  $$('[data-daily-group]').forEach(button => {
    button.onclick = () => {
      dailyTaskGroup = button.dataset.dailyGroup;
      renderDailyTasks();
    };
  });
  $('#daily-task-content').addEventListener('click', event => {
    const pin=event.target.closest('[data-daily-pin-row]');
    if(pin){const row=dailyTasksPayload?.settlement?.rows?.[Number(pin.dataset.dailyPinRow)];if(row)pinSettlementComplaint(row);return;}
    const sort = event.target.closest('[data-daily-sort]');
    const toggle = event.target.closest('[data-daily-roster-toggle]');
    if (sort || toggle) {
      if (sort) {
        const column = sort.dataset.dailySort;
        dailyRosterSort = {column, direction: column === dailyRosterSort.column && dailyRosterSort.direction === 'ascending' ? 'descending' : 'ascending'};
      } else {
        const id = toggle.dataset.dailyRosterToggle;
        if (dailyRosterExpanded.has(id)) dailyRosterExpanded.delete(id);
        else dailyRosterExpanded.add(id);
      }
      const scroll = $('.daily-roster-scroll')?.scrollLeft || 0;
      renderDailyTasks();
      $('.daily-roster-scroll').scrollLeft = scroll;
      const selector = sort ? `[data-daily-sort="${sort.dataset.dailySort}"]` : `[data-daily-roster-toggle="${toggle.dataset.dailyRosterToggle}"]`;
      $(selector)?.focus({preventScroll:true});
      return;
    }
    const button = event.target.closest('[data-daily-row]');
    if (!button) return;
    const group = button.dataset.dailyRowGroup;
    const row = dailyTasksPayload?.[group]?.rows?.[Number(button.dataset.dailyRow)];
    if (!row) return;
    if (group === 'quality') {
      openRekiCase(row, loadDailyTasks);
    } else if (group === 'settlement') {
      openStatusDialog(row.courier_id, 'Reklamáció', row.id, row.document_month.slice(0, 7));
    } else if (group === 'workflows') {
      closeWorkPanel(panel);
      openCourier360(row.courier_id,{month:row.period_start.slice(0,7),tab:'finance',backLabel:'Vissza a napi feladatokhoz'});
    } else if (group === 'advances') {
      c360OpenAdvance({id:String(row.courier_id),name:row.courier_name,startMonth:(row.start_date||'').slice(0,7)});
    } else if (group === 'payments') {
      openStatusDialog(row.courier_id, 'Kifizetésre vár', null, row.period_start.slice(0, 7));
    } else {
      const date = dailyTasksPayload.date;
      const advance = group === 'advances';
      const month = (advance ? row.periodStart || row.start_date : date).slice(0, 7);
      const backLabel = panel.open && $('[data-view="daily"]').hidden ? 'Vissza az előző nézethez' : 'Vissza a napi feladatokhoz';
      closeWorkPanel(panel);
      openCourier360(row.courier_id, {date, month, tab: advance ? 'finance' : 'shifts', backLabel});
    }
  });
  $('#courier-status-dialog').addEventListener('close', () => {
    if (!$('#app').hidden && (panel.open || !$('[data-view="daily"]').hidden)) loadDailyTasks();
  });
});

let hubPwaSettingsSequence=0;
async function loadHubPwaSettings(month){
  const sequence=++hubPwaSettingsSequence,panel=document.querySelector('[data-hub-pwa-settings]');
  if(!panel)return;
  const save=panel.querySelector('[data-hub-pwa-save]'),status=panel.querySelector('[data-hub-pwa-status]');
  save.disabled=true;panel.querySelector('[data-hub-pwa-bulk]').disabled=true;panel.dataset.month=month||'';
  panel.querySelector('[data-hub-pwa-phase]').value='hidden';
  if(!month){status.textContent='Válassz elszámolási hónapot.';return;}
  status.textContent='PWA-beállítás betöltése…';
  try{const result=await api('/api/pwa-finance-source?'+new URLSearchParams({month}));
    if(sequence!==hubPwaSettingsSequence)return;
    panel.querySelector('[data-hub-pwa-source]').value=result.source;
    panel.querySelector('[data-hub-pwa-phase]').value=result.phase;
    status.textContent=result.phase==='hidden'?'Rejtett a futárok elől.':'A kiválasztott fázis érvényes a futárokra.';
    save.disabled=false;panel.querySelector('[data-hub-pwa-bulk]').disabled=false;
  }catch(error){if(sequence===hubPwaSettingsSequence)status.textContent=error.message;}
}
document.querySelector('[data-hub-pwa-save]')?.addEventListener('click',async event=>{
  const panel=event.target.closest('[data-hub-pwa-settings]'),status=panel.querySelector('[data-hub-pwa-status]');
  event.target.disabled=true;
  try{const result=await api('/api/pwa-finance-source',{method:'POST',body:JSON.stringify({month:panel.dataset.month,
    source:panel.querySelector('[data-hub-pwa-source]').value,phase:panel.querySelector('[data-hub-pwa-phase]').value})});
    status.textContent=panel.querySelector('[data-hub-pwa-phase]').value==='hidden'?'Rejtett állapot mentve.':`Snapshotok publikálva; megjelenítési fázis beállítva.${result.publication?.skippedOverrides?' Egyedi beállítás miatt kimaradt: '+result.publication.skippedOverrides+' futár.':''}`;
  }catch(error){status.textContent=error.message;}finally{event.target.disabled=false;}
});


document.querySelector('[data-hub-pwa-bulk]')?.addEventListener('click',async event=>{
  const button=event.currentTarget,panel=button.closest('[data-hub-pwa-settings]');
  const status=panel.querySelector('[data-hub-pwa-bulk-status]');
  const month=panel.dataset.month,source=panel.querySelector('[data-hub-pwa-source]').value;
  const payload=dailyTasksPayload;
  if(!month||payload?.settlementMonth!==month||!Array.isArray(payload.roster?.rows)||payload.roster.error||!Array.isArray(payload.statuses?.rows)||payload.statuses.error){status.textContent='A teljes futárlista nem érhető el. Frissítsd az oldalt, és próbáld újra.';return;}
  if(!['excel','api'].includes(source)){status.textContent='A snapshot mentéséhez válassz Hub Excel vagy Hub API forrást.';return;}
  const couriers=new Map();
  const inactiveIds=new Set(payload.roster.rows.filter(row=>row.hub_profile_active===false).map(row=>String(row.courier_id)));
  for(const row of [...payload.roster.rows,...payload.statuses.rows]){
    const id=String(row.courier_id??'');if(/^\d+$/.test(id)&&!inactiveIds.has(id)&&!couriers.has(id))couriers.set(id,row.courier_name||id);
  }
  button.disabled=true;status.textContent='Túrával rendelkező futárok ellenőrzése…';
  try{
    const eligible=await api('/api/hub-finance-couriers?'+new URLSearchParams({month,source}));
    if(!Array.isArray(eligible.couriers))throw Error('A futárlista nem teljes.');
    const ids=new Set(eligible.couriers.map(String));
    for(const id of couriers.keys())if(!ids.has(id))couriers.delete(id);
    for(const id of ids)if(/^\d+$/.test(id)&&!inactiveIds.has(id)&&!couriers.has(id))couriers.set(id,id);
  }catch(error){status.textContent=error.message;button.disabled=false;return;}
  button.disabled=false;
  if(!couriers.size){status.textContent='Nincs feldolgozható futár a listában.';return;}
  if(!window.confirm(`${month}: ${couriers.size} futár pénzügyi snapshotját készíted el a kiválasztott forrásból. A futárok megjelenítési beállítása nem változik. Folytatod?`))return;
  const controls=[button,panel.querySelector('[data-hub-pwa-save]'),panel.querySelector('[data-hub-pwa-source]'),panel.querySelector('[data-hub-pwa-phase]'),document.querySelector('#daily-task-settlement-month'),document.querySelector('#daily-task-operational-month'),document.querySelector('#daily-task-refresh')].filter(Boolean);
  controls.forEach(control=>control.disabled=true);
  let done=0,saved=0,unchanged=0;const failures=[];
  try{
    for(const [courier,name] of couriers){
      status.textContent=`Snapshotok mentése: ${done}/${couriers.size} · ${name} #${courier}`;
      try{
        const result=await api('/api/hub-finance-prepare',{method:'POST',body:JSON.stringify({month,courier,source})});
        saved+=Number(result.saved||0);unchanged+=Number(result.unchanged||0);
      }catch(error){failures.push(`${name} #${courier}: ${error.message}`);}
      done++;
    }
    await loadDailyTasks();
    status.textContent=`Kész: ${saved} új snapshot, ${unchanged} változatlan, ${failures.length} sikertelen (${done} futár).${failures.length?' Sikertelenek: '+failures.join(' · '):''}`;
  }finally{controls.forEach(control=>control.disabled=false);}
});

function dailyHoldLoading(message){
  const overlay=document.createElement('div');overlay.className='daily-hold-loading';overlay.setAttribute('role','status');overlay.setAttribute('aria-live','polite');
  const panel=document.createElement('div');panel.className='daily-hold-loading-panel';
  const spinner=document.createElement('span');spinner.className='daily-hold-spinner';spinner.setAttribute('aria-hidden','true');
  const text=document.createElement('strong');text.textContent=message;
  panel.append(spinner,text);overlay.append(panel);document.body.append(overlay);return overlay;
}
const dailyWorkflowGateLabels={summary:'Teljesítés-összesítő',invoice_manage:'Számlakezelés',invoice_upload:'Számlafeltöltés'};
const dailyWorkflowGateActions={summary:'manual_gate_summary',invoice_manage:'manual_gate_invoice_manage',invoice_upload:'manual_gate_invoice_upload'};
function dailyWorkflowGate(row){
  if(!row||row.status!=='done')return {locked:false,unlockAt:null};
  try{const note=JSON.parse(row.status_note||'{}'),until=note?.unlockAt||null;if(until&&!Number.isFinite(Date.parse(until)))return {locked:true,unlockAt:null};if(until&&Date.parse(until)<=Date.now())return {locked:false,unlockAt:null};return {locked:true,unlockAt:until};}
  catch{return {locked:true,unlockAt:null};}
}
function dailyBudapestInput(value){
  if(!value)return '';
  return new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Budapest',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value)).replace(' ','T');
}
function dailyBudapestToUtc(value){
  const m=/^(20\d{2})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);if(!m)throw Error('Érvényes dátum és idő szükséges.');
  const target=Date.UTC(+m[1],+m[2]-1,+m[3],+m[4],+m[5]);let guess=target;
  for(let i=0;i<3;i++){const local=dailyBudapestInput(new Date(guess).toISOString()),parts=/^(\d+)-(\d+)-(\d+)T(\d+):(\d+)$/.exec(local);if(!parts)throw Error('Az időpont nem értelmezhető.');const delta=target-Date.UTC(+parts[1],+parts[2]-1,+parts[3],+parts[4],+parts[5]);guess+=delta;if(!delta)break;}
  if(dailyBudapestInput(new Date(guess).toISOString())!==value)throw Error('Ez az időpont Budapesten nem létezik; válassz másikat.');
  if([guess-3600000,guess+3600000].some(candidate=>dailyBudapestInput(new Date(candidate).toISOString())===value))throw Error('Ez az időpont az óraátállítás miatt kétszer fordul elő; válassz egyértelmű időpontot.');
  return new Date(guess).toISOString();
}
let dailyGateRefreshTimer;
function renderDailyWorkflowTimeline(payload){
  const root=document.querySelector('#daily-workflow-timeline');if(!root)return;
  const rows=payload.workflowGates?.rows,known=Array.isArray(rows);
  clearTimeout(dailyGateRefreshTimer);
  const times=(rows||[]).map(dailyWorkflowGate).filter(gate=>gate.locked&&gate.unlockAt).map(gate=>Date.parse(gate.unlockAt)).filter(Number.isFinite);
  if(times.length)dailyGateRefreshTimer=setTimeout(()=>{if(dailyTasksPayload===payload)renderDailyWorkflowTimeline(payload);},Math.max(1000,Math.min(2147483647,Math.min(...times)-Date.now()+500)));
  root.innerHTML=`<h3>Elszámolási folyamat · ${esc(payload.settlementMonth||'')}</h3><p>A lakatok a kiválasztott hónap összes futárára érvényesek, az előrébb tartókra is.</p><div class="daily-gate-steps"><strong>0</strong>${Object.entries(dailyWorkflowGateLabels).map(([stage,label])=>{const state=dailyWorkflowGate(known?rows.find(row=>row.action_key===dailyWorkflowGateActions[stage]):null);const text=!known?'Nem elérhető':state.locked?'Zárolva':'Nyitva';return `<button type="button" class="c360-button daily-gate-button" data-daily-workflow-gate="${stage}" ${known?'':'disabled'} title="${text}" aria-label="${esc(label)}: ${text}">${!known?'?':state.locked?'🔒':'🟢🔓'}</button><strong>${esc(label)}</strong>`;}).join('')}</div>${known?'':'<p role="alert">Az idővonal lakatállapota nem tölthető be.</p>'}`;
}
function dailyOpenWorkflowGate(stage){
  const month=dailyTasksPayload?.settlementMonth,rows=dailyTasksPayload?.workflowGates?.rows,label=dailyWorkflowGateLabels[stage];
  if(!month||!label||!Array.isArray(rows))return;
  const state=dailyWorkflowGate(rows.find(row=>row.action_key===dailyWorkflowGateActions[stage]));
  const dialog=document.createElement('dialog');dialog.className='c360-profile-dialog daily-gate-dialog';
  dialog.innerHTML=`<header><h2>${esc(label)} · folyamatlakat</h2><button type="button" class="c360-button" data-gate-close>Bezárás</button></header><p>${esc(month)} · A beállítás a hónap minden futárára vonatkozik, azokra is, akik már előrébb tartanak.</p><form><p>Jelenlegi állapot: <strong>${state.locked?'Zárolva':'Nyitva'}</strong>${state.unlockAt?' · feloldás: '+esc(dailyBudapestInput(state.unlockAt).replace('T',' ')):''}</p><label>Automatikus feloldás (budapesti idő szerint, opcionális)<input type="datetime-local" name="unlockAt" value="${esc(state.unlockAt?dailyBudapestInput(state.unlockAt):'')}"></label><p>Ha nem adsz meg időpontot, kézi feloldásig marad zárolva.</p><p role="status" data-gate-result></p><button class="c360-button" type="submit" name="action" value="lock">${state.locked?'Zárolás és időpont mentése':'Zárolás'}</button> ${state.locked?'<button class="c360-button" type="submit" name="action" value="unlock">Feloldás</button>':''}</form>`;
  document.body.append(dialog);dialog.querySelector('[data-gate-close]').onclick=()=>dialog.close();dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.showModal();
  dialog.querySelector('form').onsubmit=async event=>{event.preventDefault();const button=event.submitter,locked=button?.value==='lock',status=dialog.querySelector('[data-gate-result]'),controls=[...dialog.querySelectorAll('button,input')];
    let unlockAt=null;try{const input=dialog.querySelector('[name=unlockAt]').value;if(locked&&input)unlockAt=dailyBudapestToUtc(input);}catch(error){status.textContent=error.message;return;}
    controls.forEach(item=>item.disabled=true);status.textContent='Mentés folyamatban…';
    try{await api('/api/month-workflow-gate',{method:'POST',body:JSON.stringify({month,stage,locked,unlockAt})});dialog.close();const loading=dailyHoldLoading('A folyamatlakatok frissítése…');try{await loadDailyTasks();}finally{loading.remove();}}
    catch(error){status.textContent=error.message;controls.forEach(item=>item.disabled=false);}
  };
}
function renderDailyCourierStatuses(root,query,hubId){
  if(!dailyTasksPayload){root.replaceChildren();return;}
  const section=dailyTasksPayload.statuses;
  if(!section?.rows){const timeline=document.querySelector('#daily-workflow-timeline');if(timeline)timeline.innerHTML='<p role="alert">Az idővonal nem tölthető be.</p>';root.innerHTML=`<p>${esc(section?.error||'A státuszadatok nem tölthetők be.')}</p>`;return;}
  renderDailyWorkflowTimeline(dailyTasksPayload);
  const statuses=new Map(section.rows.map(row=>[String(row.courier_id),row]));
  const taxChecks=new Map((dailyTasksPayload.taxChecks?.rows||[]).map(item=>[String(item.courier_id),item]));
  const companyInvoices=new Set((dailyTasksPayload.companyInvoices?.rows||[]).map(item=>String(item.courier_id)));
  const taxLamp=row=>{
    const taxKnown=Object.prototype.hasOwnProperty.call(row,'tax_number');
    const rawTax=String(row.tax_number||'').trim(),tax=rawTax.replace(/\D/g,''),check=taxChecks.get(String(row.courier_id));
    let color='#8c95a2',label=!taxKnown?'Az adószám adata nem érhető el':!rawTax?'Nincs megadva adószám':!Array.isArray(dailyTasksPayload.taxChecks?.rows)?'Az adószám-ellenőrzés adatai nem érhetők el':'Nincs friss adószám-ellenőrzés';
    const age=check?.checked_at?Date.now()-Date.parse(check.checked_at):NaN;
    if(taxKnown&&rawTax&&check&&String(check.tax_number||'').trim()===rawTax&&Number.isFinite(age)&&age>=0&&age<48*3600000){
      if(check.status==='valid'){color='#62bb82';label='Érvényes adószám';}
      else if(check.status==='invalid'){color='#e26c6c';label='Érvénytelen adószám';}
      else label='Az adószám-ellenőrzés nem sikerült';
    }
    if(check?.checked_at)label+=' · ellenőrizve: '+c360Date(check.checked_at);
    return `<span data-daily-tax-lamp="${esc(row.courier_id)}" role="img" aria-label="${esc(label)}" title="${esc(label)}" style="display:inline-block;width:12px;height:12px;border-radius:50%;background:${color};margin-left:10px"></span>`;
  };
  const holdRows=dailyTasksPayload.workflowHolds?.rows;
  const holds=new Set((holdRows||[]).map(row=>String(row.courier_id)));
  const preparedRows=dailyTasksPayload.preparedSnapshots?.rows;
  const draftRows=dailyTasksPayload.financeDrafts?.rows;
  const drafts=new Set((draftRows||[]).map(row=>String(row.courier_id)));
  if(dailyPreparedOnly&&!Array.isArray(preparedRows)){root.innerHTML='<p>A mentett snapshotok listája nem tölthető be.</p>';return;}
  const prepared=new Map();
  for(const item of preparedRows||[])if(!prepared.has(String(item.courier_id)))prepared.set(String(item.courier_id),item);
  const inactiveIds=new Set((dailyTasksPayload.roster?.rows||[]).filter(row=>row.hub_profile_active===false).map(row=>String(row.courier_id)));
  const couriers=new Map((dailyTasksPayload.roster?.rows||[]).filter(row=>row.hub_profile_active!==false).map(row=>[String(row.courier_id),row]));
  for(const row of section.rows)if(!inactiveIds.has(String(row.courier_id))&&!couriers.has(String(row.courier_id)))couriers.set(String(row.courier_id),row);
  const label=row=>statuses.get(String(row.courier_id))?.dashboard_status_label||'Nincs rögzített elszámolás';
  const matching=[...couriers.values()].filter(row=>(!dailyPreparedOnly||prepared.has(String(row.courier_id)))&&(hubId?String(row.courier_id)===hubId:rekiText(`${row.courier_name||''} ${row.courier_id}`).includes(query)));
  const counts=new Map([...new Set([...couriers.values()].map(label))].sort((a,b)=>a.localeCompare(b,'hu')).map(label=>[label,0]));
  for(const row of matching)counts.set(label(row),counts.get(label(row))+1);
  if(dailyStatusFilter&&!counts.has(dailyStatusFilter))dailyStatusFilter='';
  const options=[['',matching.length],...counts];
  const select=document.querySelector('#daily-status-select'),buttons=document.querySelector('#daily-status-counts');
  if(select){select.innerHTML=options.map(([value,count])=>`<option value="${esc(value)}" ${value===dailyStatusFilter?'selected':''}>${esc(value||'Összes státusz')} · ${count}</option>`).join('');}
  if(buttons){
    buttons.holdGroups=new Map(options.map(([value])=>[value,matching.filter(row=>!value||label(row)===value).map(row=>String(row.courier_id))]));
    buttons.innerHTML=options.map(([value,count])=>{const ids=buttons.holdGroups.get(value),held=ids.filter(id=>holds.has(id)).length,known=Array.isArray(holdRows),allLocked=held===ids.length&&ids.length>0;
      const state=!known?'A lakatok nem tölthetők be':held===0?'Mindenki nyitva':allLocked?'Mindenki zárolva':`${held} zárolva, ${ids.length-held} nyitva`;
      return `<span class="daily-status-group"><button type="button" class="c360-button" data-daily-status-filter="${esc(value)}" aria-pressed="${value===dailyStatusFilter}">${esc(value||'Összes futár')} · ${count}</button><button type="button" class="c360-button daily-group-hold" data-daily-group-hold="${esc(value)}" data-locked="${allLocked}" ${known&&count?'':'disabled'} title="${esc(state)} · ${allLocked?'csoport feloldása':'csoport zárolása'}" aria-label="${esc(value||'Összes futár')} · ${esc(state)} · ${allLocked?'csoport feloldása':'csoport zárolása'}">${!known?'?':held===0?'🟢🔓':allLocked?'🔒':'🟡🔒'}</button></span>`;
    }).join('');
  }
  const rows=matching.filter(row=>!dailyStatusFilter||label(row)===dailyStatusFilter)
    .sort((a,b)=>String(a.courier_name||'').localeCompare(String(b.courier_name||''),'hu',{numeric:true}));
  const mailable=['Elszámolásra vár','Elszámolás elfogadásra vár','Elszámolás elfogadására vár','Teljesítés-összesítő elfogadására vár','Teljesítés-összesítőre vár','Teljesítés-összesítő áttekintésre vár','Számlafeltöltésre vár','Számlaellenőrzésre vár','Reklamáció','Bejelentések','Kifizetésre vár','Kifizetve','Új fizetés előleg','Kifizetésre vár (Fizetés előleg)','Kifizetve (Fizetés előleg)'].includes(dailyStatusFilter);
  const emailButton=mailable&&rows.length?`<p><button type="button" class="c360-button" data-daily-status-email>Státuszlevél küldése · ${rows.length} futár</button> <span role="status" data-daily-email-result></span></p>`:'';
  root.innerHTML=emailButton+(dailyTasksPayload.companyInvoices?.error?'<p role="alert">A céges számlák feltöltési jelzése nem érhető el.</p>':'')+(!Array.isArray(draftRows)?'<p role="alert">A folyamatban lévő pénzügyi szerkesztések nem tölthetők be.</p>':'')+(rows.length?`<div class="daily-roster-scroll"><table class="daily-roster-table" aria-label="Futárok aktuális elszámolási státusza"><thead><tr><th>Futár</th><th>Aktuális státusz</th><th>Pénzügyi snapshot</th><th>Részletek</th><th>Frissítve</th><th></th></tr></thead><tbody>${rows.map(row=>{
    const status=statuses.get(String(row.courier_id));
    const snapshot=prepared.get(String(row.courier_id));
    const snapshotLabel=!Array.isArray(preparedRows)?'Nem tölthető be':snapshot?'Elmentve · '+c360Date(snapshot.created_at):'Nincs mentett snapshot';
    const locked=holds.has(String(row.courier_id)),holdKnown=Array.isArray(holdRows);
    const statusLabel=status?.dashboard_status_label||'Nincs rögzített elszámolás';
    const statusContent=(statusLabel==='Reklamáció'||/számla\s*ellenőrzésre vár/i.test(statusLabel)||/^(kifizetésre vár|kifizetve)$/i.test(statusLabel))?`<button type="button" class="c360-button" data-status-courier="${esc(row.courier_id)}" data-status-label="${esc(statusLabel)}" data-status-month="${esc(dailyTasksPayload.settlementMonth||'')}" aria-haspopup="dialog">${esc(statusLabel)}</button>`:`<strong>${esc(statusLabel)}</strong>`;
    return `<tr class="${drafts.has(String(row.courier_id))?'daily-finance-in-progress':''} ${companyInvoices.has(String(row.courier_id))?'daily-company-invoice-uploaded':''}"><th><button type="button" class="c360-button" data-daily-finance-toggle="${esc(row.courier_id)}" aria-expanded="false">${esc(row.courier_name||'Ismeretlen futár')} #${esc(row.courier_id)}</button>${drafts.has(String(row.courier_id))?' <span class="daily-finance-in-progress-label">Pénzügyi szerkesztés folyamatban</span>':''}${companyInvoices.has(String(row.courier_id))?' <span class="daily-company-invoice-label">Céges számla feltöltve</span>':''}</th><td>${statusContent} <button type="button" class="c360-button" data-daily-workflow-hold="${esc(row.courier_id)}" data-locked="${locked}" ${holdKnown?'':'disabled'} style="color:${locked?'#d97d7d':'#62bb82'}" aria-label="${holdKnown?(locked?'Folyamat zárolva; kattints a feloldáshoz':'Folyamat nyitva; kattints a zároláshoz'):'A lakat állapota nem érhető el'}" title="${holdKnown?(locked?'Zárolva – kattints a feloldáshoz':'Nyitva – kattints a zároláshoz'):'A lakat állapota nem érhető el'}">${holdKnown?(locked?'🔒':'🔓'):'?'}</button></td><td>${esc(snapshotLabel)}</td><td>${esc(status?.dashboard_status_detail||'—')}</td><td>${status?.updated_at?c360Date(status.updated_at):'—'}</td><td><button type="button" class="c360-button" data-daily-status-courier="${esc(row.courier_id)}">Elszámolás megnyitása</button><button type="button" class="c360-button daily-publish-button" data-daily-publish="${esc(row.courier_id)}" data-courier-name="${esc(row.courier_name||row.courier_id)}">Mentés és Publikálás</button>${taxLamp(row)}</td></tr><tr class="daily-inline-finance-row" data-daily-finance-row="${esc(row.courier_id)}" hidden><td colspan="6"><div class="daily-inline-finance" data-daily-finance-preview="${esc(row.courier_id)}"></div></td></tr>`;
  }).join('')}</tbody></table></div>`:`<p>${esc(query?'Nincs találat a keresésre.':'Nincs futár a kiválasztott hónaphoz.')}</p>`);
}
document.addEventListener('click',async event=>{
  const gate=event.target.closest('[data-daily-workflow-gate]');if(gate){dailyOpenWorkflowGate(gate.dataset.dailyWorkflowGate);return;}
  const group=event.target.closest('[data-daily-group-hold]');
  if(group){
    const buttons=document.querySelector('#daily-status-counts'),ids=buttons?.holdGroups?.get(group.dataset.dailyGroupHold),month=dailyTasksPayload?.settlementMonth;
    if(!ids?.length||!month||!Array.isArray(dailyTasksPayload.workflowHolds?.rows))return;
    const locked=group.dataset.locked!=='true',held=new Set(dailyTasksPayload.workflowHolds.rows.map(row=>String(row.courier_id))),targets=ids.filter(id=>held.has(id)!==locked);
    if(!targets.length)return;
    if(!confirm(`${locked?'Zárolod':'Feloldod'} ${targets.length} futár folyamatát (${group.dataset.dailyGroupHold||'összes futár'}, ${month})?`))return;
    const loading=dailyHoldLoading(`${targets.length} futár folyamatának ${locked?'zárolása':'feloldása'} folyamatban…`);
    try{await api('/api/courier-workflow-hold',{method:'POST',body:JSON.stringify({couriers:targets,month,locked})});await loadDailyTasks();}
    catch(error){alert('A csoportos módosítás nem igazolható: '+error.message);await loadDailyTasks();}finally{loading.remove();}
    return;
  }
  const hold=event.target.closest('[data-daily-workflow-hold]');
  if(hold){const month=dailyTasksPayload?.settlementMonth;if(!month)return;const locked=hold.dataset.locked!=='true';hold.disabled=true;const loading=dailyHoldLoading(`A futár folyamatának ${locked?'zárolása':'feloldása'} folyamatban…`);try{await api('/api/courier-workflow-hold',{method:'POST',body:JSON.stringify({courier:hold.dataset.dailyWorkflowHold,month,locked})});await loadDailyTasks();}catch(error){hold.disabled=false;alert('A módosítás nem igazolható: '+error.message);await loadDailyTasks();}finally{loading.remove();}return;}
  const button=event.target.closest('[data-daily-status-email]');if(!button)return;
  const status=dailyStatusFilter,month=dailyTasksPayload?.settlementMonth;
  const ids=[...document.querySelectorAll('#daily-task-roster [data-daily-status-courier]')].map(b=>b.dataset.dailyStatusCourier);
  if(!month||!ids.length||!confirm(`Státuszlevél sorba állítása?\nStátusz: ${status}\nÉrintett futárok: ${ids.length}\nA hiányzó címeket kihagyjuk.`))return;
  const output=button.parentElement.querySelector('[data-daily-email-result]');button.disabled=true;output.textContent='Sorba állítás…';
  try{const result=await api('/api/hub-status-email',{method:'POST',body:JSON.stringify({month,status,courierIds:ids,batch:button.dataset.batch||(button.dataset.batch=crypto.randomUUID())})});output.textContent=`Sorba állítva: ${result.queued} · hiányzó cím: ${result.missing}.`; }
  catch(error){output.textContent=error.message;}finally{if(!output.textContent.startsWith('Sorba állítva:'))button.disabled=false;}
});
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-daily-status-courier]');if(!button)return;
  const month=dailyTasksPayload?.settlementMonth;if(!month)return;
  closeWorkPanel($('#daily-task-float'));
  openCourier360(button.dataset.dailyStatusCourier,{month,tab:'finance',backLabel:'Vissza a futár státuszokhoz'});
});

document.addEventListener('change',event=>{
  if(event.target.id==='daily-prepared-only'){dailyPreparedOnly=event.target.checked;renderDailyTasks();}
  if(event.target.id==='daily-status-select'){dailyStatusFilter=event.target.value;renderDailyTasks();}
});
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-daily-status-filter]');if(!button)return;
  dailyStatusFilter=button.dataset.dailyStatusFilter;renderDailyTasks();
  document.querySelectorAll('[data-daily-status-filter]').forEach(item=>{if(item.dataset.dailyStatusFilter===dailyStatusFilter)item.focus({preventScroll:true});});
});

document.addEventListener('hub-company-invoice-uploaded', event => {
  const {courier, month} = event.detail || {};
  if (!courier || month !== dailyTasksPayload?.settlementMonth || !Array.isArray(dailyTasksPayload.companyInvoices?.rows)) return;
  const rows = dailyTasksPayload.companyInvoices.rows;
  if (!rows.some(row => String(row.courier_id) === String(courier))) rows.push({courier_id: String(courier)});
  for (const button of document.querySelectorAll('[data-daily-finance-toggle]')) {
    if (button.dataset.dailyFinanceToggle !== String(courier)) continue;
    const row = button.closest('tr');
    row?.classList.add('daily-company-invoice-uploaded');
    if (row && !row.querySelector('.daily-company-invoice-label')) {
      const label = document.createElement('span');
      label.className = 'daily-company-invoice-label';
      label.textContent = 'Céges számla feltöltve';
      button.parentElement.append(label);
    }
  }
});

document.addEventListener('hub-tax-check-updated', event=>{
  const {courier,taxNumber,status,checkedAt}=event.detail||{};
  if(!dailyTasksPayload||!courier)return;
  const roster=(dailyTasksPayload.roster?.rows||[]).find(row=>String(row.courier_id)===String(courier));
  const old=String(roster?.tax_number||'').trim();if(roster)roster.tax_number=taxNumber;
  const rows=dailyTasksPayload.taxChecks?.rows;
  if(!Array.isArray(rows))return;
  const existing=rows.findIndex(row=>String(row.courier_id)===String(courier));
  if(status&&checkedAt){const check={courier_id:courier,tax_number:taxNumber,status,checked_at:checkedAt};if(existing<0)rows.push(check);else rows[existing]=check;}
  else if(old===taxNumber)return;
  else if(existing>=0)rows.splice(existing,1);
  for(const lamp of document.querySelectorAll('[data-daily-tax-lamp]')){
    if(lamp.dataset.dailyTaxLamp!==String(courier))continue;
    const label=status==='valid'?'Érvényes adószám':status==='invalid'?'Érvénytelen adószám':taxNumber?'Nincs friss adószám-ellenőrzés':'Nincs megadva adószám';
    lamp.style.background=status==='valid'?'#62bb82':status==='invalid'?'#e26c6c':'#8c95a2';lamp.title=label;lamp.setAttribute('aria-label',label);
  }
});
