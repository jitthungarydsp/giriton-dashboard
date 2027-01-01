let rekiPayload = null;
let rekiMonth = '';
let rekiRequest = 0;
let rekiView = 'all';
const rekiText = value => String(value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const rekiTopics = {lateShift:'Műszakkésés', noShow:'No-show', uncleanedTimeWindowLate:'Címkésés', cleanedTimeWindowLate:'Címkésés', inTransitDelay:'Menet közben', inTransitBagMissing:'Táskahiány', routeNote:'Túramegjegyzés'};
const rekiDelivery = row => (Array.isArray(row.delivery) ? row.delivery[0] : row.delivery)?.state;
const rekiForwarded = row => Boolean(row.forwarded_at) || row.status === 'forwarded' || rekiDelivery(row) === 'sent';
const rekiOpen = row => !rekiForwarded(row) && ['open','new','in_review'].includes(row.status);
const rekiDecision = row => row.status === 'closed' ? ({'Elfogadott':'accepted','Elutasított':'rejected'}[/^Döntés: (Elfogadott|Elutasított)\n/.exec(row.admin_response || '')?.[1]] || '') : '';
const rekiRoutes = row => [...new Set((row.affected_items || []).map(item=>String(item.routeId || item.route_id || '')).filter(Boolean))];
const rekiStates = {unrecorded:'Továbbítandó · jelzés', open:'Továbbítandó', review:'Ellenőrzendő', pending:'Küldés folyamatban', forwarded:'Továbbított', closed:'Lezárt', unknown:'Ellenőrzendő'};
const rekiSignalTopics = {delay:'Túra közbeni késés', bag_missing:'Táskahiány', problem:'Túra közbeni probléma'};
// Google Forms prefill entry IDs. The PWA uses the same mapping in quality_form_test.js.
const rekiFormCategories = {
  'Túra alatti késés': ['Túra alatti késés / Route delay', 1629541155, 139333198, 1757898114],
  'Futárbüntetés': ['Futár büntetés / Courier penalty', 229683135, 2026925449, 727698089],
  'Pénztárca/tankolás': ['Pénztárca, tankolás / Wallet, refuel', 1148502456, 1198182622, 688354749],
  'Elszámolás': ['Elszámolás / Invoice', 1609979400, 275666129, 949548968],
  'Jármű': ['Jármű / Vehicle', null, null, 179972591],
  'Műszak': ['Műszak / Shift', 871178890, 1494998302, 2121626944],
};
const rekiStandalone = row => row.id?.startsWith('signal:');
const rekiOperations = row => rekiStandalone(row) || /^inTransit/.test(row.topic) ||
  row.affected_items?.some(item=>['route','shift'].includes(item.signalKind));
function rekiState(row){
  if(rekiStandalone(row))return 'unrecorded';
  if(['closed','resolved','rejected'].includes(row.status))return 'closed';
  if(rekiForwarded(row))return 'forwarded';
  if(['failed','uncertain','prepared'].includes(rekiDelivery(row)))return 'review';
  if(row.possiblePriorSubmission)return 'review';
  if(['queued','processing'].includes(rekiDelivery(row)))return 'pending';
  return rekiOpen(row)?'open':'unknown';
}
function rekiTopic(row){
  if(row.signalTopic)return rekiTopics[row.signalTopic]||row.signalTopic;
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
  rekiView='all';
  $('#reki-filter').value='all';
  $('#reki-search').value='';
  $('#reki-source').value='all';
  $('#courier360-reki-month').value='';
  $$('[data-reki-state-filter]').forEach(button=>{button.setAttribute('aria-pressed',String(button.dataset.rekiStateFilter==='all'));button.querySelector('strong').textContent='—';});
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
function rekiBucket(row){
  const state=rekiState(row);
  return ['open','unrecorded'].includes(state)?'action':['review','unknown'].includes(state)?'review':state;
}
function rekiDataRows(payload){
  const cases=payload.cases||[],excel=payload.excel||[];
  const keys=new Set(excel.map(row=>`${row.courier_id}|${row.route_id}|${row.work_date}`));
  const caseRows=cases.map(row=>({...row,possiblePriorSubmission:!rekiForwarded(row)&&(row.affected_items||[]).some(item=>
    item.date&&(item.routeId||item.route_id)&&keys.has(`${row.courier_id}|${item.routeId||item.route_id}|${item.date}`))}));
  const excelRows=excel.map(row=>({...row,id:'excel:'+row.id,topic:'uncleanedTimeWindowLate',status:'forwarded',forwarded_at:row.submitted_at,affected_items:[{routeId:row.route_id,date:row.work_date}]}));
  const signals=(payload.signals||[]).map(row=>({...row,id:'signal:'+row.kind+':'+row.id,
    topic:row.kind==='note'?'routeNote':row.kind==='shift'?'lateShift':row.alert_type==='bag_missing'?'inTransitBagMissing':'inTransitDelay',
    message:row.message||row.shift_name,affected_items:[{routeId:row.route_id,date:row.work_date||String(row.created_at||'').slice(0,10)}]}));
  return [...caseRows,...excelRows,...signals];
}
function renderReki(){
  if(!rekiPayload)return;
  const rows=rekiDataRows(rekiPayload),source=$('#reki-source').value;
  const available=rows.filter(row=>source==='all'||(source==='operations')===Boolean(rekiOperations(row)));
  const counts={all:available.length,action:0,review:0,pending:0,forwarded:0,closed:0};
  for(const row of available){const bucket=rekiBucket(row);if(Object.hasOwn(counts,bucket))counts[bucket]++;}
  $('.reki-explanation').textContent=`Küldés folyamatban: ${nf.format(counts.pending)} · Lezárt: ${nf.format(counts.closed)}. A számok bejegyzéseket mutatnak; egy ügy több forrásban is szerepelhet. Az ellenőrzendő eseteket nézd meg, mielőtt újra továbbítanád.`;
  const filter=$('#reki-filter').value,query=rekiText($('#reki-search').value.trim()),hubId=c360HubId(query);
  $$('[data-reki-state-filter]').forEach(button=>{button.querySelector('strong').textContent=nf.format(counts[button.dataset.rekiStateFilter]);button.setAttribute('aria-pressed',String(button.dataset.rekiStateFilter===filter));});
  const names=new Map((rekiPayload.couriers||[]).map(row=>[String(row.courier_id),row.courier_name]));
  const visible=available.filter(row=>{
    const id=String(row.courier_id||''),name=names.get(id)||row.courier_name||'Futár';
    if(hubId?id!==hubId:!rekiText(name+' #'+id).includes(query)&&!rekiRoutes(row).some(route=>rekiText(route).includes(query)))return false;
    return filter==='all'||rekiBucket(row)===filter;
  }).sort((a,b)=>{const rank={action:0,review:1,pending:2,forwarded:3,closed:4};return (rank[rekiBucket(a)]??5)-(rank[rekiBucket(b)]??5)||String(b.created_at||b.forwarded_at||'').localeCompare(String(a.created_at||a.forwarded_at||''));});
  const people=new Set(visible.map(row=>String(row.courier_id)));
  $('#reki-count').textContent=`${nf.format(people.size)} futár · ${nf.format(visible.length)} tétel`;
  const byId=new Map(visible.map(row=>[String(row.id),{...row,courier_name:names.get(String(row.courier_id))||row.courier_name||'Futár'}]));
  $('#reki-list').innerHTML=visible.length?`<div class="reki-table-wrap"><table class="reki-table"><thead><tr><th>Futár</th><th>Típus / forrás</th><th>Nap / túra</th><th>Állapot</th><th>Művelet</th></tr></thead><tbody>${visible.map(row=>{
    const id=String(row.courier_id||''),name=names.get(id)||row.courier_name||'Futár',state=rekiState(row),routes=rekiRoutes(row);
    const dates=[...new Set((row.affected_items||[]).map(item=>item.date).filter(Boolean))];
    const info=row.possiblePriorSubmission?'Korábbi beküldés található erre a futárra, túrára és napra.':state==='review'&&rekiDelivery(row)==='uncertain'?'A beküldés eredménye nem igazolt.':state==='review'&&rekiDelivery(row)==='failed'?'A küldési napló ellenőrzést igényel.':'';
    const action=rekiBucket(row)==='action'&&!!row.message?.trim()&&!String(row.id).startsWith('excel:');
    return `<tr><td><strong>${esc(name)}</strong><small>#${esc(id)}</small></td><td>${esc(rekiTopic(row))}</td><td>${esc(dates.join(', ')||'—')}<small>${routes.length?'Túra #'+esc(routes.join(', #')):''}</small></td><td><span class="reki-state" data-state="${esc(state)}">${esc(rekiDecision(row)==='accepted'?'Elfogadott':rekiDecision(row)==='rejected'?'Elutasított':rekiStates[state])}</span>${info?`<small>${esc(info)}</small>`:''}</td><td><div class="reki-row-actions"><button type="button" class="c360-button" data-reki-case="${esc(row.id)}">Részletek</button>${action?`<button type="button" class="c360-button reki-form-button" data-reki-form="${esc(row.id)}">Űrlap</button>`:''}</div></td></tr>`;
  }).join('')}</tbody></table></div>`:'<div class="empty">Nincs találat a kiválasztott hónapban ezekkel a szűrőkkel.</div>';
  $('#reki-list').onclick=event=>{
    const button=event.target.closest('[data-reki-case],[data-reki-form]');if(!button)return;
    const row=byId.get(button.dataset.rekiCase||button.dataset.rekiForm);if(row)openRekiCase(row,loadReki,!!button.dataset.rekiForm);
  };
}
function openRekiCase(row, refresh = loadReki, openForm = false){
  const dialog=$('#reki-dialog');renderRekiCase(row, refresh);
  if(!dialog.open)dialog.showModal();
  if(openForm)$('#reki-case').querySelector('[data-reki-google]')?.click();
}

function openRekiCreate(context, refresh=loadReki){
  const {event,topic,courier,month}=context,dialog=$('#reki-dialog'),root=$('#reki-case');
  const courierId=String(courier?.id||''),requestId=crypto.randomUUID();
  if(!/^\d{1,12}$/.test(courierId)||!/^\d{4}-\d{2}$/.test(month)||String(event.date||'').slice(0,7)!==month)return;
  const defaultCategory=['lateShift','noShow'].includes(topic)?'Műszak':'Túra alatti késés';
  $('#reki-title').textContent=`${courier.name||'Futár'} · #${courierId}`;
  root.innerHTML=`<h3>Reklamáció felvétele · ${esc(rekiTopics[topic]||'Minőségi esemény')}</h3>
    <p>${esc(event.date)}${event.routeId?' · Route ID '+esc(event.routeId):''} · ${esc(event.label||'')} ${esc(event.note||'')}</p>
    <p>A reklamáció a kiválasztott futár nevében készül; a rögzítő nevét naplózzuk.</p>
    <form class="reki-management" data-reki-create>
      <label>Kategória<select name="category">${Object.keys(rekiFormCategories).map(category=>`<option value="${esc(category)}" ${category===defaultCategory?'selected':''}>${esc(category)}</option>`).join('')}</select></label>
      <label>Reklamáció indoka<textarea name="message" minlength="5" maxlength="5000" rows="4" required></textarea></label>
      <button type="submit" class="c360-button">Reklamáció rögzítése</button>
      <p data-reki-create-status role="status" aria-live="polite"></p>
    </form>`;
  const form=root.querySelector('[data-reki-create]'),status=form.querySelector('[data-reki-create-status]');let payload=null,busy=false;
  form.onsubmit=async submit=>{
    submit.preventDefault();if(busy||!form.reportValidity())return;
    const message=form.elements.message.value.trim();if(message.length<5){status.textContent='Legalább 5 karakteres indoklás szükséges.';return;}
    payload ||= {request_id:requestId,courier:courierId,topic,month,items:[{date:event.date,label:event.label||'',note:event.note||'',routeId:event.routeId||'',giritonLoginAt:event.giritonLoginAt||'',queueStartedAt:event.queueStartedAt||''}],message,category:form.elements.category.value};
    busy=true;form.querySelector('button').disabled=true;form.elements.message.readOnly=true;form.elements.category.disabled=true;status.textContent='Reklamáció rögzítése…';
    try{
      const saved=await api('/api/hub-quality',{method:'POST',body:JSON.stringify({operation:'create',id:requestId,data:payload})});
      if(!saved.ok||!saved.id)throw Error('A mentés nem igazolható.');
      let row={id:saved.id,courier_id:courierId,courier_name:courier.name||'Futár',topic,status:'open',message:payload.message,created_at:saved.createdAt,affected_items:payload.items.map(item=>({...item,category:payload.category}))};
      try{const data=await api('/api/courier-reki?month='+encodeURIComponent(month));row=rekiDataRows(data).find(item=>String(item.id)===String(saved.id))||row;}catch{}
      if(dialog.open)openRekiCase(row,refresh);
      void Promise.resolve(refresh()).catch(()=>{});
    }catch(error){
      const rejected=Number(error.status)>=400&&Number(error.status)<500&&Number(error.status)!==408;
      if(rejected){payload=null;form.elements.message.readOnly=false;form.elements.category.disabled=false;}
      status.textContent=(error.message||'A reklamáció mentése nem sikerült.')+(rejected?' Javíthatod az adatokat, majd újra próbálhatod.':' Azonos adatokkal újra próbálhatod.');
    }
    finally{busy=false;if(form.isConnected)form.querySelector('button').disabled=false;}
  };
  if(!dialog.open)dialog.showModal();
}

function rekiGoogleFormUrl(row, fields){
  const {category, route_id:routeId, license_plate:plate, description}=fields;
  const [label,courierEntry,nameEntry,descriptionEntry]=rekiFormCategories[category];
  const url=new URL('https://docs.google.com/forms/d/e/1FAIpQLSdizw4bsOc0bEgapo8qXcrsV6ui2Nsjaois0YSpHynTFe3NsQ/viewform');
  const entries={493012323:'Just in Time Kft.',608543996:label,[descriptionEntry]:description};
  if(courierEntry){
    entries[courierEntry]=row.courier_id;
    entries[nameEntry]=row.courier_name;
  }
  if(category==='Túra alatti késés')entries[584723978]=routeId;
  if(category==='Jármű')entries[1445819589]=plate;
  url.searchParams.set('usp','pp_url');
  for(const [key,value] of Object.entries(entries))url.searchParams.set('entry.'+key,value);
  return url.href;
}

function renderRekiGoogleForm(root,row,dates){
  const routes=rekiRoutes(row);
  const savedCategory=row.affected_items?.find(item=>Object.hasOwn(rekiFormCategories,item.category))?.category;
  const category=savedCategory||(['lateShift','noShow'].includes(row.topic)?'Műszak':'Túra alatti késés');
  const route=routes.length===1?routes[0]:'';
  const description=[...(!rekiStandalone(row)?['JITT reklamáció: '+row.id]:[]),
    ...dates.map(date=>'Dátum: '+date),`Futár: ${row.courier_name} (#${row.courier_id})`,
    ...(route?['Route ID: '+route]:[]),'',row.message].join('\n');
  root.innerHTML=`<form class="reki-management">
    <label>Google-űrlap kategóriája<select name="category">${Object.keys(rekiFormCategories).map(name=>`<option${name===category?' selected':''}>${esc(name)}</option>`).join('')}</select></label>
    <label>Route ID / Cargo ID<input name="route_id" maxlength="500" value="${esc(route)}"${route?' readonly':''}></label>
    <label>Rendszám<input name="license_plate" maxlength="30"></label>
    <label>Google-űrlap szövege<textarea name="description" rows="6" minlength="5" maxlength="20000" required>${esc(description)}</textarea></label>
    <p>A beküldést a Google-űrlapon kell elvégezni.</p>
    <button class="c360-button">Előtöltött űrlap megnyitása</button>
    <p data-reki-google-result role="status"></p>
  </form>`;
  const form=root.querySelector('form');
  const updateRequired=()=>{
    form.elements.route_id.required=form.elements.category.value==='Túra alatti késés';
    form.elements.license_plate.required=form.elements.category.value==='Jármű';
  };
  updateRequired();
  form.elements.category.onchange=updateRequired;
  form.elements.category.focus();
  form.onsubmit=event=>{
    event.preventDefault();
    const status=form.querySelector('[data-reki-google-result]');
    const fields=Object.fromEntries([...new FormData(form)].map(([key,value])=>[key,value.trim()]));
    if(dates.length!==1||routes.length>1){
      status.textContent='Egy űrlaphoz pontosan egy nap és legfeljebb egy túra tartozhat.';
    }else if(!row.courier_name||!row.courier_id||fields.description.length<5){
      status.textContent='A futár neve, azonosítója és a reklamáció szövege is szükséges.';
    }else if(fields.category==='Túra alatti késés'&&/[\s,;]/.test(fields.route_id)){
      status.textContent='Egyetlen Route ID vagy Cargo ID adható meg.';
    }else{
      const link=document.createElement('a');
      link.href=rekiGoogleFormUrl(row,fields);
      link.target='_blank';
      link.rel='noopener noreferrer';
      link.textContent='Előtöltött Google-űrlap';
      status.replaceChildren(link);
      link.click();
    }
  };
}

function renderRekiCase(row, refresh){
  const state=rekiState(row);
  const recorded=!rekiStandalone(row)&&!String(row.id).startsWith('excel:');
  const canRecord=rekiStandalone(row)&&['route','note'].includes(row.kind)&&row.message?.trim()&&row.status!=='auto';
  const canConfirmSignal=canRecord&&rekiRoutes(row).length===1;
  $('#reki-title').textContent=`${row.courier_name||'Futár'} · #${row.courier_id}`;
  const root=$('#reki-case');
  const dates=[...new Set((row.affected_items||[]).map(item=>item.date).filter(Boolean))];
  root.innerHTML=`<h3>${esc(rekiTopic(row))}</h3>
    <p>${esc([...dates,...rekiRoutes(row).map(route=>'Route ID '+route)].join(' · '))}</p>
    ${row.message?`<h4>${row.textSource==='hub'?'Validált Hub-eset szövege':row.textSource==='courier'||rekiStandalone(row)?'A futár szövege':'Reklamáció szövege'}</h4><p class="reki-message">${esc(row.message)}</p>`:''}
    <p>${esc(rekiDecision(row)==='accepted'?'Lezárt · Elfogadott':rekiDecision(row)==='rejected'?'Lezárt · Elutasított':rekiStates[state])}</p>${row.possiblePriorSubmission?'<p class="notice">Ehhez a futárhoz, túrához és naphoz található korábbi beküldés. Ellenőrizd az egyezést, mielőtt újra továbbítanád.</p>':''}
    <dl><dt>Beküldve</dt><dd>${c360Date(row.created_at)}</dd><dt>Továbbítva</dt><dd>${c360Date(row.forwarded_at)}</dd><dt>Válasz érkezett</dt><dd>${c360Date(row.responded_at)}</dd><dt>Beküldéstől továbbításig</dt><dd>${rekiDuration(row.created_at,row.forwarded_at)}</dd><dt>Továbbítástól válaszig</dt><dd>${rekiDuration(row.forwarded_at,row.responded_at)}</dd></dl>
    ${row.admin_response?`<h4>Rögzített válasz</h4><p class="reki-message">${esc(row.admin_response)}</p>`:''}
    ${String(row.id).startsWith('excel:')?`<p>Excelből továbbítva · ${esc(row.source_filename||'')}${row.source_row?' · '+esc(row.source_row)+'. sor':''}</p>`:''}
    ${canRecord?`<button type="button" class="c360-button" data-reki-action="record">Reklamáció megnyitása kezelésre</button>`:''}
    ${recorded&&['open','forwarded'].includes(state)?`<form class="reki-management">
      <label>Válasz a futárnak<textarea name="message" minlength="5" maxlength="4979" rows="3" required></textarea></label>
      <label>Lezárás eredménye<select name="decision"><option value="">Válassz eredményt a lezáráshoz</option><option value="accepted">Elfogadott</option><option value="rejected">Elutasított</option></select></label>
      <div class="daily-task-actions">
        <button class="c360-button" name="operation" value="reply">Válasz mentése</button>
        <button class="c360-button" name="operation" value="close">Válasz és lezárás</button>
      </div>
    </form>`:''}
    ${(recorded&&state==='open'||canRecord)&&row.message?.trim()?`<button type="button" class="c360-button" data-reki-google aria-expanded="false">Továbbítás Google-űrlapon</button><div data-reki-google-form hidden></div>`:''}
    ${canConfirmSignal||recorded&&(state==='open'||state==='review'&&row.possiblePriorSubmission||['failed','prepared','uncertain'].includes(rekiDelivery(row)))?`<form class="reki-management" data-reki-confirm-google>
      <label><span><input type="checkbox" required> A Google-űrlap visszaigazolta a beküldést.</span></label>
      <button class="c360-button">Beküldés rögzítése</button>
    </form>`:''}
    ${recorded&&state==='open'?`<button type="button" class="c360-button" data-reki-action="draft">Robotos továbbítás előkészítése</button><div data-reki-draft></div>`:''}
    <p data-reki-result role="status"></p>`;
  const status=root.querySelector('[data-reki-result]');
  root.querySelector('[data-reki-google]')?.addEventListener('click',event=>{
    const button=event.currentTarget;
    const target=root.querySelector('[data-reki-google-form]');
    target.hidden=!target.hidden;
    button.setAttribute('aria-expanded',String(!target.hidden));
    if(!target.hidden&&!target.firstElementChild)renderRekiGoogleForm(target,row,dates);
  });
  let busy=false;
  const run=async(operation,data,done)=>{
    if(busy)return;
    busy=true;
    const buttons=[...root.querySelectorAll('button:not(:disabled)')];
    buttons.forEach(button=>{button.disabled=true;});
    status.textContent='Művelet folyamatban…';
    try{
      const result=await api('/api/hub-quality',{method:'POST',body:JSON.stringify({id:row.id,operation,data})});
      if(operation!=='draft')void refresh();
      if(status.isConnected&&$('#reki-dialog').open){
        status.textContent='';
        done(result);
      }
    }catch(error){
      status.textContent=error.message;
    }finally{
      busy=false;
      buttons.forEach(button=>{button.disabled=false;});
    }
  };
  const showSaved=(updated,message)=>{
    renderRekiCase(updated,refresh);
    root.querySelector('[data-reki-result]').textContent=message;
  };
  const withSaved=item=>({...row,...item,message:row.message||item.message});
  root.querySelector('[data-reki-confirm-google]')?.addEventListener('submit',event=>{
    event.preventDefault();
    run('confirm-google',{},result=>showSaved(withSaved(result.item),'A reklamáció továbbítottként rögzítve.'));
  });
  root.querySelector('[data-reki-action="record"]')?.addEventListener('click',()=>run('record',{},result=>
    showSaved({...withSaved(result.item), signalTopic:row.topic},'A reklamáció megnyílt kezelésre.')));
  root.querySelector('form:has(textarea[name="message"])')?.addEventListener('submit',event=>{
    event.preventDefault();
    const operation=event.submitter?.value||'reply';
    const message=new FormData(event.currentTarget).get('message').trim();
    if(message.length<5){status.textContent='Legalább 5 karakteres válasz szükséges.';return;}
    const decision=event.currentTarget.elements.decision.value;
    if(operation==='close'&&!['accepted','rejected'].includes(decision)){status.textContent='Lezáráshoz válaszd ki, hogy elfogadott vagy elutasított az ügy.';return;}
    run(operation,{message,...(operation==='close'?{decision}:{})},result=>showSaved(withSaved(result.item),operation==='close'?'A reklamáció lezárva.':'A válasz mentve.'));
  });
  root.querySelector('[data-reki-action="draft"]')?.addEventListener('click',()=>run('draft',{},({formPayload,deliveryState,categories})=>{
    if(['queued','processing','prepared','uncertain','sent'].includes(deliveryState)){
      showSaved({...row,delivery:{state:deliveryState}},'A továbbítás állapota frissült.');
      return;
    }
    const draft=root.querySelector('[data-reki-draft]');
    const description=row.message&&!formPayload.description.includes(row.message)
      ? `${formPayload.description}\n\nFutár jelzése:\n${row.message}` : formPayload.description;
    draft.innerHTML=`<form class="reki-management">
      <label>Kategória<select name="category">${categories.map(category=>`<option${category===formPayload.category?' selected':''}>${esc(category)}</option>`).join('')}</select></label>
      <label>Route ID / Cargo ID<input name="route_id" maxlength="500" value="${esc(formPayload.route_id)}"></label>
      <label>Rendszám<input name="license_plate" maxlength="30" value="${esc(formPayload.license_plate)}"></label>
      <label>Továbbítandó szöveg<textarea name="description" rows="6" minlength="5" maxlength="20000" required>${esc(description)}</textarea></label>
      <button class="c360-button">Továbbítás a Google-űrlap robotnak</button>
    </form>`;
    const form=draft.querySelector('form');
    form.elements.category.focus();
    form.onsubmit=event=>{
      event.preventDefault();
      run('approve',Object.fromEntries(new FormData(form)),result=>
        showSaved({...row,delivery:{state:result.state}},'A robot átvette a reklamációt.'));
    };
  }));
}
document.addEventListener('DOMContentLoaded',()=>{
  $$('[data-reki-state-filter]').forEach(button=>button.onclick=()=>{
    $('#reki-filter').value=button.dataset.rekiStateFilter;renderReki();
  });
  $('#reki-source').onchange=renderReki;
  $('#reki-refresh').onclick=loadReki;
  $('#courier360-reki-month').onchange=loadReki;
  $('#reki-filter').onchange=renderReki;
  $('#reki-search').oninput=renderReki;
});
