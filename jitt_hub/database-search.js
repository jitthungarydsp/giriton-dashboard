const databaseSources={
  log:['MűszakPro napló','Futárnév, ID, e-mail vagy művelet',['shift_date','user_email','operation','shift_time']],
  bookings:['MűszakPro foglalások','Futárnév, ID, raktár vagy műszak',['work_date','courier_name','courier_id','shift_text','status']],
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
  topic:'Téma',message:'Panasz',source_filename:'Excel-fájl',source_row:'Forrássor',source:'Forrás',block_key:'Műszakazonosító',
  kifli:'Kifli',muszakpro:'MűszakPro',email:'E-mail',
};
let databaseSequence=0,databasePage=1,databaseRows=[],databaseParams=null;
const databaseStatus={submitted:'Beküldve',reviewed:'Ellenőrizve',rejected:'Elutasítva',forwarded:'Továbbítva',open:'Nyitott',closed:'Lezárva'};
function databaseValue(field,value){
  if(value==null||value==='')return '—';
  if(field==='source')return value==='excel'?'Excelből továbbítva':value==='complaints'?'PWA':databaseSources[value]?.[0]||value;
  if(field==='status')return databaseStatus[value]||value;
  if(field.endsWith('_huf'))return huf(value);
  if(/^\d{4}-\d{2}-\d{2}T/.test(String(value)))return c360Date(value);
  return String(value);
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
  if($('#database-detail').open)$('#database-detail').close();
}
function setDatabaseDates(form){
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Budapest',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  form.elements.from.value=today.slice(0,7)+'-01';
  form.elements.to.value=today;
}
async function runDatabaseSearch(params,page=1){
  const sequence=++databaseSequence, status=$('#database-status');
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
    status.textContent=`${nf.format(result.total)} találat${result.total>50?` · ${result.page}. oldal`:''}`;
    $('#database-results').innerHTML=result.rows.length?`<table class="table"><thead><tr>
      ${columns.map(field=>`<th scope="col">${esc(databaseLabels[field])}</th>`).join('')}<th scope="col">Részletek</th></tr></thead><tbody>
      ${result.rows.map((row,i)=>`<tr>${columns.map(field=>`<td>${esc(databaseValue(field,row[field]))}</td>`).join('')}
        <td><button class="c360-button" type="button" data-db-row="${i}">Megnyitás</button></td></tr>`).join('')}</tbody></table>`:'<div class="empty">Nincs találat.</div>';
    $('#database-pages').hidden=result.total<=50;
    $('[data-db-step="-1"]').disabled=result.page===1;
    $('[data-db-step="1"]').disabled=result.page*50>=result.total;
  }catch(error){if(sequence===databaseSequence)status.textContent=error.message;}
}
document.addEventListener('DOMContentLoaded',()=>{
  const form=$('#database-form'),source=form.elements.source;
  source.innerHTML=Object.entries(databaseSources).map(([key,[label]])=>`<option value="${key}">${esc(label)}</option>`).join('');
  const hint=()=>{form.elements.q.placeholder=databaseSources[source.value][1];};
  setDatabaseDates(form);hint();
  source.onchange=()=>{hint();form.requestSubmit();};
  form.onsubmit=event=>{event.preventDefault();runDatabaseSearch(Object.fromEntries(new FormData(form)));};
  $('[data-view="database"]').addEventListener('click',event=>{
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
