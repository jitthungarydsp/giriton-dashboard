const databaseSources={
  all:['Összes bekötött adatforrás','Futár, rendszám, túraazonosító, e-mail vagy kulcsszó',['date','source','_subject','_event','_info']],
  log:['MűszakPro napló','Futárnév, ID, e-mail vagy művelet',['shift_date','user_email','operation','shift_time']],
  bookings:['MűszakPro foglalások','Futárnév, ID, raktár vagy műszak',['work_date','courier_name','courier_id','shift_text','status']],
  mp_events:['MűszakPro események','E-mail, művelet vagy műszak',['work_date','action_type','email','actor_email','shift_text','warehouse']],
  mp_bookings:['MűszakPro beosztások','Raktár, műszak vagy állapot',['work_date','warehouse','shift_text','status']],
  hub:['Hub-műszakok','Futár, azonosító vagy műszak',['work_date','courier_name','courier_id','warehouse_code','shift_text','status']],
  giriton:['Giriton jelenlét','Futárnév vagy jelenlét',['work_date','courier_name','activity_status','checkin_start','checkin_end']],
  BUD1:['RobotShift BUD1','Futárnév, azonosító vagy kezdés',['date','shift_time','shift_text','kifli','muszakpro']],
  BUD2:['RobotShift BUD2','Futárnév, azonosító vagy kezdés',['date','shift_time','shift_text','kifli','muszakpro']],
  atm:['ATM-feltöltések','Futárnév, azonosító vagy bizonylatszám',['created_at','courier_name','amount_huf','invoice_number']],
  routes:['Túrastatisztikák','Route ID, futárnév, futár ID vagy rendszám',['work_date','route_id','courier_name','warehouse_code','vehicle_plate','stops']],
  complaints:['Beküldött panaszok','Futárnév, Route ID vagy panasz szövege',['date','source','courier_name','topic','status']],
};

function billingoError(data, response) {
  const details = data && typeof data === 'object' ? data : {error:'Nem értelmezhető válasz.'};
  return JSON.stringify({httpStatus:response.status, ...details}, null, 2);
}
document.querySelector('#billingo-key-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form=event.currentTarget, button=form.querySelector('button[type="submit"]');
  const status=document.querySelector('#billingo-key-status');
  button.disabled=true; status.textContent='Kulcs ellenőrzése és mentése…';
  try {
    const response=await fetch('/api/billingo-tax-check',{method:'POST',headers:{'content-type':'application/json'},cache:'no-store',body:JSON.stringify({action:'saveCompanyKey',apiKey:form.elements.apiKey.value})});
    const data=await response.json();
    if(!response.ok) throw new Error(billingoError(data,response));
    form.reset(); status.textContent='A céges Billingo API-kulcsot elmentettük.';
  } catch(error) { status.textContent=error.message||'A kulcs mentése nem sikerült.'; }
  finally { button.disabled=false; }
});
const billingoTaxDialog = document.querySelector('#billingo-tax-dialog');
document.querySelector('#billingo-tax-open').addEventListener('click', () => {
  document.querySelector('#billingo-tax-status').textContent = '';
  document.querySelector('#billingo-tax-result').replaceChildren();
  billingoTaxDialog.showModal();
});
document.querySelector('#billingo-tax-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget, button = form.querySelector('button[type="submit"]');
  const status = document.querySelector('#billingo-tax-status'), output = document.querySelector('#billingo-tax-result');
  output.replaceChildren(); button.disabled = true; status.textContent = 'Adószám ellenőrzése folyamatban…';
  try {
    const response = await fetch('/api/billingo-tax-check', {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({taxNumber:form.elements.taxNumber.value.trim()})});
    const data = await response.json();
    if (!response.ok) throw new Error(billingoError(data,response));
    const labels = {tax_number:'Adószám', taxNumber:'Adószám', result:'Ellenőrzés eredménye', name:'Név', taxpayer_name:'Adózó neve', taxpayerName:'Adózó neve', address:'Cím', country:'Ország', post_code:'Irányítószám', postal_code:'Irányítószám', city:'Település', address_line:'Cím', street:'Utca', valid:'Érvényes', message:'Üzenet'};
    const list = document.createElement('dl');
    const append = (value, path = '') => {
      if (value !== null && typeof value === 'object') {
        for (const [key, child] of Object.entries(value)) append(child, path ? `${path} / ${labels[key] || key}` : labels[key] || key);
      } else {
        const dt = document.createElement('dt'), dd = document.createElement('dd');
        dt.textContent = path || 'Eredmény'; dd.textContent = value === true ? 'Igen' : value === false ? 'Nem' : value == null || value === '' ? 'Nincs adat' : String(value);
        list.append(dt, dd);
      }
    };
    append(data.result);
    output.append(list);
    status.textContent = 'A Billingo válasza:';
  } catch (error) { status.textContent = error.message || 'Az ellenőrzés nem sikerült.'; }
  finally { button.disabled = false; }
});
const databaseLabels={
  date:'Dátum',shift_date:'Műszak napja',work_date:'Nap',shift_time:'Kezdés',user_email:'E-mail',operation:'Művelet',
  booked_at:'Foglalás ideje',warehouse:'Raktár',warehouse_code:'Raktár',courier_id:'Futár ID',courier_name:'Futár',
  shift_text:'Műszak',status:'Állapot',created_at:'Beküldve',paid_at:'Befizetés ideje',amount_huf:'Összeg',invoice_number:'Bizonylatszám',
  file_name:'Fájl',route_id:'Route ID',route_ids:'Route ID-k',route_type_label:'Túratípus',vehicle_plate:'Rendszám',orders:'Rendelések',stops:'Címek',
  departed_at:'Indulás',returned_at:'Visszaérkezés',tip_huf:'Borravaló',forwarded_at:'Továbbítva',submitted_at:'Továbbítva',
  topic:'Téma',message:'Panasz',source_filename:'Excel-fájl',source_row:'Forrássor',source:'Forrás',block_key:'Műszakazonosító',action_type:'Művelet',actor_email:'Indította',details_text:'Esemény részletei',timestamp_text:'Esemény ideje',admin_recorder:'Rögzítette',cancelled_at:'Törlés ideje',cancelled_by:'Törölte',activity_status:'Jelenlét',checkin_start:'Belépés',checkin_end:'Kilépés',slot_from:'Kezdés',slot_to:'Idősáv vége',
  _subject:'Futár / azonosító',_event:'Esemény / találat',_info:'Részletek',
  kifli:'Kifli',muszakpro:'MűszakPro',email:'E-mail',
};
let databaseSequence=0,databasePage=1,databaseRows=[],databaseParams=null,databaseTab='search';
const databaseStatus={submitted:'Beküldve',reviewed:'Ellenőrizve',rejected:'Elutasítva',forwarded:'Továbbítva',open:'Nyitott',closed:'Lezárva'};
function databaseValue(field,value){
  if(value==null||value==='')return '—';
  if(field==='source')return value==='excel'?'Excelből továbbítva':value==='complaints'?'PWA':databaseSources[value]?.[0]||value;
  if(field==='status')return databaseStatus[value]||value;
  if(field.endsWith('_huf'))return huf(value);
  if(/^\d{4}-\d{2}-\d{2}T/.test(String(value)))return c360Date(value);
  return String(value);
}
function databaseCell(row,field){
  if(field==='_subject')return row.courier_name?row.courier_name+(row.courier_id?' #'+row.courier_id:''):row.courier_id?'#'+row.courier_id:row.user_email||row.email||row.route_id&&'#'+row.route_id||'—';
  if(field==='_event')return row.action_type||row.operation||row.topic||row.status||row.activity_status||row.shift_text||row.route_type_label||'Rögzített adat';
  if(field==='_info')return [row.warehouse_code||row.warehouse,row.shift_text,row.route_id&&'Túra #'+row.route_id,row.vehicle_plate,row.amount_huf!=null?huf(row.amount_huf):''].filter(Boolean).join(' · ')||'—';
  return databaseValue(field,row[field]);
}
function databaseSourceNames(ids){return (ids||[]).map(id=>id==='excel'?'Korábbi reklamációk':databaseSources[id]?.[0]||id).join(', ');}
function configureDatabaseAccess(teamlead){
  const form=document.querySelector('#database-form');if(!form)return;
  const allowed=['all','log','bookings','hub','giriton','mp_bookings','routes','BUD1','BUD2'];
  form.elements.source.innerHTML=Object.entries(databaseSources).filter(([key])=>!teamlead||allowed.includes(key)).map(([key,[label]])=>`<option value="${key}">${esc(label)}</option>`).join('');
  const tip=document.querySelector('#database-metric option[value="tip_huf"]');if(tip){tip.hidden=teamlead;tip.disabled=teamlead;if(teamlead&&tip.selected)document.querySelector('#database-metric').value='count';}
  const categories=document.querySelector('.data-center-categories');if(categories)categories.hidden=teamlead;
  const hint=document.querySelector('.data-center-search .data-center-hint');if(hint)hint.textContent=teamlead?'Az operatív adatforrásokban kereshetsz. Egyszerre legfeljebb 32 nap választható.':'Az összes bekötött adatforrásban kereshetsz. Egyszerre legfeljebb 32 nap választható.';
}
function databaseMode(tab){
  databaseTab=tab;
  document.querySelectorAll('[data-db-tab]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.dbTab===tab)));
  $('[data-db-search-panel]').hidden=tab!=='search';
  $('#database-stat-result').hidden=tab!=='stats';
  $('#database-heading').textContent=tab==='search'?'Keresési eredmények':'Statisztika';
}
function clearDatabaseSearch(){
  databaseSequence++;
  databaseRows=[];databaseParams=null;databasePage=1;
  const form=$('#database-form');
  form.reset();
  setDatabaseDates(form);
  $('#database-results').replaceChildren();
  $('#database-fields').replaceChildren();
  $('#database-status').textContent='';
  $('#database-pages').hidden=true;
  $('#database-stat-result').textContent='Állítsd be a mutatót és készíts statisztikát.';
  databaseMode('search');
  if($('#database-detail').open)$('#database-detail').close();
}
function setDatabaseDates(form){
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Budapest',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  form.elements.from.value=today.slice(0,7)+'-01';
  form.elements.to.value=today;
}
async function runDatabaseSearch(params,page=1){
  const sequence=++databaseSequence, status=$('#database-status');
  databaseMode('search');
  databaseParams=params;
  status.textContent='Keresés…';
  databaseRows=[];
  $('#database-results').replaceChildren();
  $('#database-pages').hidden=true;
  try{
    const result=await api('/api/database-search?'+new URLSearchParams({...params,page}));
    if(sequence!==databaseSequence)return;
    databasePage=result.page;databaseRows=result.rows;
    const columns=databaseSources[params.source][2];
    status.textContent=`${nf.format(result.total)} találat${result.total>50?` · ${result.page}. oldal`:''}`+(result.partial?' · Részleges eredmény! Nem elérhető vagy túl nagy források: '+databaseSourceNames(result.unavailable):'');
    $('#database-results').innerHTML=result.rows.length?`<table class="table"><thead><tr>
      ${columns.map(field=>`<th scope="col">${esc(databaseLabels[field])}</th>`).join('')}<th scope="col">Részletek</th></tr></thead><tbody>
      ${result.rows.map((row,i)=>`<tr>${columns.map(field=>`<td>${esc(databaseCell(row,field))}</td>`).join('')}
        <td><button class="c360-button" type="button" data-db-row="${i}">Megnyitás</button></td></tr>`).join('')}</tbody></table>`:'<div class="empty">Nincs találat.</div>';
    $('#database-pages').hidden=result.total<=50;
    $('[data-db-step="-1"]').disabled=result.page===1;
    $('[data-db-step="1"]').disabled=result.page*50>=result.total;
  }catch(error){if(sequence===databaseSequence)status.textContent=error.message;}
}
async function databaseStatistics(params){
  const sequence=++databaseSequence,target=$('#database-stat-result');
  databaseMode('stats');target.textContent='Statisztika számítása…';
  try{
    const metric=$('#database-metric').value,group=$('#database-group').value;
    const result=await api('/api/database-search?'+new URLSearchParams({...params,mode:'stats',metric,group}));
    if(sequence!==databaseSequence)return;
    const max=Math.max(1,...result.series.map(row=>Math.abs(row.value))),metricName=$('#database-metric').selectedOptions[0].textContent;
    const format=value=>metric==='tip_huf'?huf(value):nf.format(value);
    const note=(result.scope==='routes'?'A mutató csak a túrastatisztika sorait tartalmazza. ':'A különböző adatforrások rekordjai külön találatnak számítanak. ')+(result.missing?'Részösszeg: '+nf.format(result.missing)+' rekordnál a kiválasztott érték hiányzik.':'');
    target.innerHTML='<div class="data-center-stat-top"><span>'+esc(metricName)+'</span><strong>'+esc(format(result.value))+'</strong><small>'+esc(note)+'</small></div>'+
      (result.series.length?'<div class="data-center-bars" aria-label="Statisztikai oszlopdiagram">'+result.series.slice(0,40).map(row=>'<div class="data-center-bar" title="'+esc(row.label+': '+format(row.value))+'"><i style="height:'+Math.max(1,Math.round(Math.abs(row.value)/max*100))+'%"></i><span>'+esc(row.label)+'</span></div>').join('')+'</div><p class="data-center-hint">Az ábrán az első '+Math.min(40,result.series.length)+' csoport látható; a táblázat minden csoportot tartalmaz.</p><div class="table-wrap"><table class="table"><thead><tr><th>Csoport</th><th>'+esc(metricName)+'</th></tr></thead><tbody>'+result.series.map(row=>'<tr><td>'+esc(databaseSourceNames([row.label]))+'</td><td>'+esc(format(row.value))+'</td></tr>').join('')+'</tbody></table></div>':'<div class="empty">Nincs statisztikához használható adat.</div>');
  }catch(error){if(sequence===databaseSequence)target.textContent=error.message||'A statisztika most nem készíthető el.';}
}
async function databaseExport(params){
  const status=$('#database-status');status.textContent='Export előkészítése…';
  try{
    const result=await api('/api/database-search?'+new URLSearchParams({...params,mode:'export'}));
    const columns=[...new Set(['date','source',...result.rows.flatMap(row=>Object.keys(row).filter(key=>databaseLabels[key]&&!key.startsWith('_')))])];
    const cell=value=>{let text=String(value??'');if(/^[\s]*[=+@\-\t\r]/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"';};
    const csv='\ufeff'+[columns.map(column=>cell(databaseLabels[column]||column)).join(';'),...result.rows.map(row=>columns.map(column=>cell(databaseValue(column,row[column]))).join(';'))].join('\r\n');
    const href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),link=document.createElement('a');link.href=href;link.download='adatkozpont-talalatok.csv';link.click();setTimeout(()=>URL.revokeObjectURL(href),1000);
    status.textContent=nf.format(result.total)+' találat exportálva.';
  }catch(error){status.textContent=error.message||'Az export nem sikerült.';}
}
document.addEventListener('DOMContentLoaded',()=>{
  const form=$('#database-form'),source=form.elements.source;
  source.innerHTML=Object.entries(databaseSources).map(([key,[label]])=>`<option value="${key}">${esc(label)}</option>`).join('');
  const hint=()=>{form.elements.q.placeholder=databaseSources[source.value][1];};
  setDatabaseDates(form);hint();
  source.onchange=hint;
  form.onsubmit=event=>{event.preventDefault();runDatabaseSearch(Object.fromEntries(new FormData(form)));};
  $('[data-view="database"]').addEventListener('click',event=>{
    const tab=event.target.closest('[data-db-tab]');if(tab){databaseMode(tab.dataset.dbTab);return;}
    const params=()=>Object.fromEntries(new FormData(form));
    if(event.target.closest('[data-db-stat]')){if(form.reportValidity())databaseStatistics(params());return;}
    if(event.target.closest('[data-db-export]')){if(form.reportValidity()){databaseMode('search');databaseExport(params());}return;}
    if(event.target.closest('[data-db-save]')){try{localStorage.setItem('jitt-data-center-view',JSON.stringify({...params(),metric:$('#database-metric').value,group:$('#database-group').value}));$('#database-status').textContent='A nézetet ebben a böngészőben mentettük.';databaseMode('search');}catch{$('#database-status').textContent='A nézet mentése nem sikerült.';}return;}
    if(event.target.closest('[data-db-restore]')){try{const saved=JSON.parse(localStorage.getItem('jitt-data-center-view')||'null');if(!saved)throw Error('Nincs mentett nézet ebben a böngészőben.');for(const key of ['source','q','from','to','warehouse'])if(typeof saved[key]==='string')form.elements[key].value=saved[key];if(saved.metric)$('#database-metric').value=saved.metric;if(saved.group)$('#database-group').value=saved.group;hint();$('#database-status').textContent='Mentett nézet betöltve.';databaseMode('search');}catch(error){$('#database-status').textContent=error.message;}return;}
    const button=event.target.closest('[data-db-row],[data-db-step]');
    if(!button)return;
    if(button.dataset.dbStep){runDatabaseSearch(databaseParams,databasePage+Number(button.dataset.dbStep));return;}
    const row=databaseRows[Number(button.dataset.dbRow)];
    if(!row)return;
    $('#database-fields').innerHTML=Object.entries(row).filter(([field,value])=>databaseLabels[field]&&value!=null&&value!=='')
      .map(([field,value])=>c360Pair(databaseLabels[field],esc(databaseValue(field,value)))).join('')+
      (row.source==='atm'?`<a class="c360-button c360-gap" href="/api/database-search-receipt?id=${encodeURIComponent(row.id)}" target="_blank" rel="noopener">Bizonylat megnyitása ↗</a>`:'');
    $('#database-detail').showModal();
  });
});
