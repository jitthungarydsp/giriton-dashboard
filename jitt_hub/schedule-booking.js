const scheduleBookingJob = 'pwa-auto-booking';
let scheduleBookingRun = null;
let scheduleBookingTimer = null;
let scheduleBookingRequest = 0;
let scheduleBookingStarting = false;
let scheduleBookingPreview = null;
let schedulePreviewController = null;
let schedulePreviewTimer = null;
const scheduleBookingCart = new Map();
const scheduleQuickCartRequests = new Map();
let scheduleSubmittedCart = [];
let scheduleCartPending = false;
let scheduleCartGeneration = 0;
let scheduleCartTimer;
const scheduleBookingAttempts = new Map();
let scheduleAttemptsGeneration = 0;
let scheduleAttemptsTimer;
const scheduleAttemptLabels={running:'Folyamatban',done:'Kész',retry:'Újrafoglalás'};

function renderScheduleBookingAttempts() {
  for(const button of document.querySelectorAll('[data-courier-day-booking]')){
    const {bookingDate,bookingCourier,bookingName}=button.dataset;
    const key=bookingDate+'|'+bookingCourier;
    const attempt=scheduleBookingAttempts.get(key);
    const inCart=scheduleBookingCart.has(key);
    if(attempt&&bookingName)attempt.name=bookingName;
    const label=inCart ? [scheduleAttemptLabels[attempt?.state],'Kosárban'].filter(Boolean).join(' · ') :
      scheduleAttemptLabels[attempt?.state]||'Napi foglalás';
    button.textContent=label;
    button.dataset.bookingState=attempt?.state||'';
    button.disabled=attempt?.state==='running'||attempt?.state==='done';
    button.setAttribute('aria-label',attempt||inCart?`${bookingName} · ${label}`:`${bookingName} napi foglalása`);
  }
  for(const button of document.querySelectorAll('[data-schedule-quick-cart]')){
    const {bookingDate,bookingCourier,bookingWarehouse,bookingTime,bookingName}=button.dataset;
    const key=bookingDate+'|'+bookingCourier;
    const inCart=scheduleBookingCart.get(key)?.items.some(row=>row.warehouse===bookingWarehouse&&row.time===bookingTime);
    const state=scheduleBookingAttempts.get(key)?.state;
    button.textContent=inCart?'Kosárban':'Kosárba';
    button.setAttribute('aria-label',`${bookingName} · ${bookingTime} ${inCart?'kosárban':'kosárba'}`);
    button.disabled=Boolean(inCart||scheduleCartPending||scheduleQuickCartRequests.has(key)||state==='running'||state==='done');
  }
  const attempts=[...scheduleBookingAttempts.values()].filter(item=>item.date.slice(0,7)===scheduleBriefMonth)
    .sort((a,b)=>a.date.localeCompare(b.date)||a.courierId.localeCompare(b.courierId));
  $('#schedule-booking-attempts').hidden=!attempts.length;
  $('#schedule-booking-attempt-title').textContent='Foglalási próbálkozások · '+attempts.length;
  $('#schedule-booking-attempt-items').innerHTML=attempts.map(item=>
    `<li><strong>${esc(item.name||'#'+item.courierId)} · ${esc(item.date)}</strong> · ${esc(scheduleAttemptLabels[item.state])}
      <a href="${esc(item.url)}" target="_blank" rel="noopener">Napló ↗</a></li>`).join('');
  const cart=$('#schedule-cart-results');
  cart.hidden=!scheduleSubmittedCart.length;
  cart.innerHTML=scheduleSubmittedCart.length?`<h3>Beküldött tételek</h3><ul>${scheduleSubmittedCart.map(item=>{
    const attempt=scheduleBookingAttempts.get(item.date+'|'+item.id);
    const state=attempt?.runId===item.runId?scheduleAttemptLabels[attempt.state]:'Beküldve';
    return `<li><strong>${esc(item.name||'#'+item.id)} · ${esc(item.date)}</strong> · ${esc(state)}</li>`;
  }).join('')}</ul>`:'';
}

function scheduleAvailabilityMark(available) {
  const label=available===true?'Van szabad hely a Hubban':available===false?'Nincs szabad hely a Hubban':'A Hub szabad helyei nem ellenőrizhetők';
  return `<span class="schedule-availability" data-available="${available ?? 'unknown'}" role="img" title="${label}" aria-label="${label}"></span>`;
}

function scheduleQuickCartButton(date,warehouse,time,id,name) {
  if(!/^[1-9]\d{0,11}$/.test(id)||!['BUD1','BUD2'].includes(warehouse)||!/^\d{2}:\d{2}$/.test(time))return '';
  return `<button type="button" class="c360-button" data-schedule-quick-cart data-booking-date="${esc(date)}"
    data-booking-warehouse="${esc(warehouse)}" data-booking-time="${esc(time)}" data-booking-courier="${esc(id)}"
    data-booking-name="${esc(name)}" aria-label="${esc(name)} · ${esc(time)} kosárba">Kosárba</button><small data-quick-cart-status role="status"></small>`;
}

function recordScheduleBookingAttempts(entries) {
  for(const entry of entries){
    if(!entry.date||!entry.courierId||!/^\d{1,20}$/.test(entry.runId)||!scheduleAttemptLabels[entry.state])continue;
    const key=entry.date+'|'+entry.courierId;
    const previous=scheduleBookingAttempts.get(key);
    if(previous&&(BigInt(previous.runId)>BigInt(entry.runId)||
      (previous.runId===entry.runId&&previous.state!=='running'&&entry.state==='running')))continue;
    scheduleBookingAttempts.set(key,{...entry,name:entry.name||previous?.name});
  }
  renderScheduleBookingAttempts();
}

async function loadScheduleBookingAttempts() {
  const generation=++scheduleAttemptsGeneration;
  clearTimeout(scheduleAttemptsTimer);
  try{
    const {attempts=[]}=await api('/api/jobs?'+new URLSearchParams({job:scheduleBookingJob,details:'booking-history'}));
    if(generation===scheduleAttemptsGeneration)recordScheduleBookingAttempts(attempts);
  }catch{ /* Local run statuses remain available. */ }
  if(generation===scheduleAttemptsGeneration&&$('#schedule-month-brief').open&&
      [...scheduleBookingAttempts.values()].some(entry=>entry.state==='running')){
    scheduleAttemptsTimer=setTimeout(()=>{
      if($('#schedule-month-brief').open)loadScheduleBookingAttempts();
    },30000);
  }
}

function updateScheduleAttempts(run,items) {
  const entries=new Map((run.entries||[]).map(entry=>[entry.date+'|'+entry.courierId,entry]));
  const state=run.status!=='completed'?'running':run.conclusion==='success'?'done':'retry';
  recordScheduleBookingAttempts(items.map(item=>({
    date:item.date,courierId:item.id,name:item.name,url:run.url,runId:run.id,
    state:entries.get(item.date+'|'+item.id)?.state||state,
  })));
}

const schedulePreviewLabels = {
  hub:'Hub → Giriton, ha elutasítják',
  missing:'Nincs pontos Hub-sablon · Giriton tartalék',
  closed:'A Hub-sablon jelenleg zárt · Giriton tartalék',
  full:'Jelenleg nincs szabad hely a Hubban · Giriton tartalék',
  booked:'Már szerepel a Hubban',
};

function showScheduleBookingIssues(run, names=new Map()) {
  const panel=$('#schedule-booking-errors');
  const list=$('#schedule-booking-error-items');
  const issues=run.issues||[];
  $('#schedule-booking-error-title').textContent=issues.length?'Foglalási hibák · '+issues.length:'A foglalási futás hibával zárult';
  const rows=issues.length?issues:[{message:'A hiba részletei a GitHub-futásban láthatók.',url:run.url}];
  list.innerHTML=rows.map(issue=>{
    const name=names.get(issue.date+'|'+issue.courierId)|| (issue.courierId?'#'+issue.courierId:'');
    const shift=[name,issue.date,issue.warehouse,issue.time].filter(Boolean).join(' · ');
    return `<li>${shift?`<strong>${esc(shift)}</strong> · `:''}${esc(issue.message)}
      <a href="${esc(issue.url||run.url)}" target="_blank" rel="noopener">Napló ↗</a></li>`;
  }).join('');
  panel.hidden=false;
  panel.open=true;
}

function setScheduleBookingBusy(busy) {
  const form = $('#schedule-target-form');
  form.querySelector('button[type="submit"]').disabled = busy || !scheduleBookingPreview?.shifts.length;
  $('#schedule-cart-add').disabled = busy || !scheduleBookingPreview?.shifts.length;
  form.elements.work_date.disabled = busy;
  form.elements.courier_id.disabled = busy;
  $('#schedule-target-preview-refresh').disabled = busy;
}

function resetScheduleBookingPreview() {
  clearTimeout(schedulePreviewTimer);
  schedulePreviewController?.abort();
  schedulePreviewController = null;
  scheduleBookingPreview = null;
  $('#schedule-target-preview-list').replaceChildren();
  $('#schedule-target-preview-status').textContent = '';
}

async function loadScheduleBookingPreview() {
  const form=$('#schedule-target-form'), status=$('#schedule-target-preview-status');
  if(form.elements.courier_id.disabled)return;
  resetScheduleBookingPreview();
  setScheduleBookingBusy(false);
  const date=form.elements.work_date.value, id=form.elements.courier_id.value.trim();
  if(!date||!form.elements.courier_id.validity.valid){
    status.textContent='Válassz napot és adj meg egy Courier ID-t.';
    return;
  }
  const controller=new AbortController();
  schedulePreviewController=controller;
  status.textContent='Műszakok ellenőrzése…';
  try{
    const data=await api('/api/schedule-booking-preview?'+new URLSearchParams({work_date:date,courier_id:id}),
      {signal:controller.signal});
    if(schedulePreviewController!==controller)return;
    const shifts=data.items.filter(row=>row.state!=='booked').map(row=>row.shiftKey);
    scheduleBookingPreview={date,id,shifts,name:data.name||'',items:data.items.filter(row=>row.state!=='booked')};
    $('#schedule-target-courier').textContent=data.name||'';
    $('#schedule-target-preview-list').innerHTML=data.items.map(row=>
      `<li><strong>${esc(row.time)} · ${esc(row.warehouse)}</strong>
        ${row.templateId!=='0'?'<small>Hub-sablon #'+esc(row.templateId)+'</small>':''}
        <span>${esc(schedulePreviewLabels[row.state])}</span></li>`).join('');
    status.textContent=shifts.length?`${data.date} · #${data.courierId} · ${shifts.length} beküldendő műszak a mentett adatok alapján.`:
      'Nincs beküldendő aktív MűszakPro-műszak erre a napra.';
  }catch(error){
    if(schedulePreviewController===controller)status.textContent=error.message;
  }finally{
    if(schedulePreviewController===controller){
      schedulePreviewController=null;
      setScheduleBookingBusy(false);
    }
  }
}

function openScheduleBooking(button) {
  const dialog = $('#schedule-target-booking'), form = $('#schedule-target-form');
  if (!scheduleBookingStarting && (!scheduleBookingRun || scheduleBookingRun.status === 'completed')) {
    const date = button.dataset.bookingDate || scheduleState.day || scheduleToday();
    const id = button.dataset.bookingCourier || '';
    if (date !== form.elements.work_date.value || id !== form.elements.courier_id.value) {
      $('#schedule-target-status').textContent = '';
      $('#schedule-target-run').hidden = true;
    }
    form.elements.work_date.value = date;
    form.elements.courier_id.value = id;
    $('#schedule-target-courier').textContent = button.dataset.bookingName || '';
    loadScheduleBookingPreview();
  }
  if (!dialog.open) dialog.showModal();
}

function clearScheduleBooking() {
  scheduleBookingRequest++;
  clearTimeout(scheduleBookingTimer);
  scheduleBookingRun = null;
  scheduleBookingStarting = false;
  resetScheduleBookingPreview();
  $('#schedule-target-booking').close();
  $('#schedule-target-form').reset();
  setScheduleBookingBusy(false);
  $('#schedule-target-status').textContent = '';
  $('#schedule-target-courier').textContent = '';
  $('#schedule-target-run').hidden = true;
  $('#schedule-target-run').removeAttribute('href');
  scheduleBookingCart.clear();
  scheduleQuickCartRequests.clear();
  scheduleSubmittedCart=[];
  scheduleCartGeneration++;
  clearTimeout(scheduleCartTimer);
  scheduleCartPending=false;
  $('#schedule-booking-cart').close();
  $('#schedule-cart-status').textContent='';
  $('#schedule-cart-run').hidden=true;
  $('#schedule-booking-errors').hidden=true;
  $('#schedule-booking-error-items').replaceChildren();
  scheduleAttemptsGeneration++;
  clearTimeout(scheduleAttemptsTimer);
  scheduleBookingAttempts.clear();
  renderScheduleBookingAttempts();
  renderScheduleCart();
}

function renderScheduleCart() {
  for(const button of [$('#schedule-cart-open'),$('#daily-task-cart-open')])
    button.textContent='Foglalási kosár · '+scheduleBookingCart.size;
  $('#schedule-cart-send').disabled=scheduleCartPending || !scheduleBookingCart.size;
  $('#schedule-cart-items').innerHTML=[...scheduleBookingCart.values()].map(item=>
    `<section class="schedule-target-preview"><div class="schedule-target-actions">
      <h3>${esc(item.name || '#'+item.id)} · ${esc(item.date)}</h3>
      <button type="button" class="c360-button" data-cart-remove="${esc(item.date+'|'+item.id)}" ${scheduleCartPending?'disabled':''}>Eltávolítás</button></div>
      <p>Kosárban${scheduleBookingAttempts.get(item.date+'|'+item.id)?.state==='retry'?' · Újrafoglalás':''}</p>
      <ul>${item.items.map(row=>`<li><strong>${esc(row.time)} · ${esc(row.warehouse)}</strong> · ${esc(schedulePreviewLabels[row.state])}</li>`).join('')}</ul></section>`
  ).join('') || '<p>A foglalási kosár üres.</p>';
  renderScheduleBookingAttempts();
}

function putScheduleCart(preview) {
  const key=preview.date+'|'+preview.id;
  const total=[...scheduleBookingCart].reduce((sum,[id,item])=>sum+(id===key?0:item.shifts.length),preview.shifts.length);
  if((scheduleBookingCart.size>=10&&!scheduleBookingCart.has(key))||total>100){
    throw Error('Egy kosárba legfeljebb 10 futárnap és 100 műszak tehető.');
  }
  scheduleBookingCart.set(key,preview);
  renderScheduleCart();
}

function addScheduleCart() {
  if(scheduleCartPending || !scheduleBookingPreview?.shifts.length)return;
  try { putScheduleCart(scheduleBookingPreview); }
  catch(error) { $('#schedule-target-status').textContent=error.message; return; }
  $('#schedule-target-booking').close();
  $('#schedule-cart-open').focus({preventScroll:true});
}

async function addScheduleShiftToCart(button) {
  const {bookingDate:date,bookingCourier:id,bookingWarehouse:warehouse,bookingTime:time,bookingName}=button.dataset;
  const key=date+'|'+id;
  if(scheduleCartPending||scheduleQuickCartRequests.has(key))return;
  const request={};
  const status=button.nextElementSibling;
  scheduleQuickCartRequests.set(key,request);
  renderScheduleBookingAttempts();
  status.textContent='Szabad hely ellenőrzése…';
  try {
    const data=await api('/api/schedule-booking-preview?'+new URLSearchParams({work_date:date,courier_id:id}),{cache:'no-store'});
    if(scheduleQuickCartRequests.get(key)!==request)return;
    const shift=data.items.find(row=>row.warehouse===warehouse&&row.time===time&&row.state==='hub');
    if(!shift)throw Error('Erre a kezdésre már nincs igazolt szabad hely.');
    const attempt=scheduleBookingAttempts.get(key)?.state;
    if(scheduleCartPending||attempt==='running'||attempt==='done')throw Error('Ehhez a futárnaphoz már tartozik foglalási futás.');
    const shifts=new Map((scheduleBookingCart.get(key)?.items||[]).map(row=>[row.warehouse+'@'+row.time,row]));
    shifts.set(warehouse+'@'+time,shift);
    const items=[...shifts.values()];
    putScheduleCart({date,id,name:data.name||bookingName,items,shifts:items.map(row=>row.shiftKey)});
    status.textContent='A műszak a kosárba került.';
  }catch(error){
    if(scheduleQuickCartRequests.get(key)===request)status.textContent=error.message;
  }finally{
    if(scheduleQuickCartRequests.get(key)===request){
      scheduleQuickCartRequests.delete(key);
      renderScheduleBookingAttempts();
    }
  }
}

async function sendScheduleCart() {
  if(scheduleCartPending||!scheduleBookingCart.size)return;
  const sequence=++scheduleCartGeneration;
  clearTimeout(scheduleCartTimer);
  const items=[...scheduleBookingCart.values()];
  const status=$('#schedule-cart-status'), link=$('#schedule-cart-run');
  scheduleCartPending=true;
  renderScheduleCart();
  link.hidden=true;
  status.textContent='A kosár beküldése…';
  try{
    const entries=items.map(({date,id,shifts})=>({work_date:date,courier_id:id,shift_keys:shifts.join(',')}));
    const {run}=await api('/api/jobs',{method:'POST',
      body:JSON.stringify({job:scheduleBookingJob,scope:'courier-cart',inputs:{entries}})});
    if(sequence!==scheduleCartGeneration)return;
    scheduleBookingCart.clear();
    scheduleSubmittedCart=items.map(item=>({...item,runId:run?.id}));
    link.href=run?.url||'https://github.com/jitthungarydsp/giriton-dashboard/actions/workflows/pwa-auto-booking.yml';
    link.hidden=false;
    status.textContent='A kosár beküldve. A foglalások állapota a GitHub-futásban követhető.';
    if(run?.id)updateScheduleAttempts(run,items);
    if(run?.id)scheduleCartTimer=setTimeout(()=>pollScheduleCart(run.id,sequence,items),4000);
  }catch(error){
    if(sequence===scheduleCartGeneration)status.textContent=error.message;
  }finally{
    if(sequence===scheduleCartGeneration){
      scheduleCartPending=false;
      renderScheduleCart();
    }
  }
}

async function pollScheduleCart(id, sequence, items) {
  const status=$('#schedule-cart-status');
  try{
    const {run}=await api('/api/jobs?'+new URLSearchParams({job:scheduleBookingJob,run:id,details:'booking'}));
    if(sequence!==scheduleCartGeneration)return;
    updateScheduleAttempts(run,items);
    if(run.status==='completed'){
      status.textContent=run.conclusion==='success'?'A kosár foglalásai sikeresen lefutottak.':
        'A kosár futása hibával zárult. A részletek a havi beosztás tetején láthatók.';
      if(run.conclusion==='failure')showScheduleBookingIssues(run,new Map(items.map(item=>[item.date+'|'+item.id,item.name])));
      if(run.conclusion==='cancelled')status.textContent='A kosár futását megszakították.';
      if($('#schedule-month-brief').open&&items.some(item=>item.date.slice(0,7)===scheduleBriefMonth)){
        openScheduleMonthBrief(scheduleBriefMonth,false,true).catch(()=>{});
      }
      return;
    }
    status.textContent=run.status==='in_progress'?'A kosár foglalásai futnak.':'A kosár futása várakozik.';
  }catch{
    if(sequence!==scheduleCartGeneration)return;
    status.textContent='A kosár futásának állapota átmenetileg nem olvasható.';
  }
  scheduleCartTimer=setTimeout(()=>pollScheduleCart(id,sequence,items),12000);
}

async function pollScheduleBooking(sequence) {
  const status = $('#schedule-target-status');
  try {
    const {run} = await api('/api/jobs?' + new URLSearchParams({job:scheduleBookingJob, run:scheduleBookingRun.id, details:'booking'}));
    if (sequence !== scheduleBookingRequest) return;
    scheduleBookingRun = run;
    if(scheduleBookingPreview)updateScheduleAttempts(run,[scheduleBookingPreview]);
    if (run.status === 'completed') {
      status.textContent = run.conclusion === 'success' ? 'A foglalási folyamat sikeresen befejeződött.' :
        run.conclusion === 'cancelled' ? 'A foglalási futást megszakították.' :
          'A foglalási futás hibával zárult. A részletek a havi beosztás tetején láthatók.';
      if(run.conclusion==='failure'){
        const preview=scheduleBookingPreview;
        const issues=(run.issues||[]).map(issue=>({...issue,date:issue.date||preview?.date,courierId:issue.courierId||preview?.id}));
        showScheduleBookingIssues({...run,issues},preview?new Map([[preview.date+'|'+preview.id,preview.name]]):undefined);
      }
      resetScheduleBookingPreview();
      setScheduleBookingBusy(false);
      if(run.conclusion==='success'){
        loadScheduleBookingPreview();
        const month=$('#schedule-target-form').elements.work_date.value.slice(0,7);
        if($('#schedule-month-brief').open&&scheduleBriefMonth===month) {
          openScheduleMonthBrief(month,false,true).catch(()=>{
            if(sequence===scheduleBookingRequest)
              status.textContent='A foglalás sikerült. A havi összesítőt most nem sikerült frissíteni.';
          });
        }
      }
      return;
    }
    status.textContent = run.status === 'in_progress' ? 'A célzott Hub–Giriton foglalás fut.' : 'A foglalási futás várakozik.';
  } catch {
    if (sequence !== scheduleBookingRequest) return;
    status.textContent = 'A futás állapota átmenetileg nem olvasható.';
  }
  scheduleBookingTimer = setTimeout(() => pollScheduleBooking(sequence), 12000);
}

async function startScheduleBooking(event) {
  event.preventDefault();
  const form = event.target, submit = form.querySelector('button[type="submit"]');
  if (submit.disabled) return;
  const status = $('#schedule-target-status'), link = $('#schedule-target-run');
  const inputs = Object.fromEntries(new FormData(form));
  if (!scheduleBookingPreview?.shifts.length||scheduleBookingPreview.date!==inputs.work_date||
      scheduleBookingPreview.id!==inputs.courier_id.trim())return;
  inputs.courier_id=inputs.courier_id.trim();
  inputs.shift_keys=scheduleBookingPreview.shifts.join(',');
  const sequence = ++scheduleBookingRequest;
  scheduleBookingStarting = true;
  scheduleBookingRun = null;
  setScheduleBookingBusy(true);
  link.hidden = true;
  status.textContent = 'Foglalás indítása…';
  try {
    const {run} = await api('/api/jobs', {method:'POST',
      body:JSON.stringify({job:scheduleBookingJob, scope:'courier-day', inputs})});
    if (sequence !== scheduleBookingRequest) return;
    scheduleBookingRun = run;
    if(run?.id)updateScheduleAttempts(run,[scheduleBookingPreview]);
    if(scheduleBookingCart.delete(inputs.work_date+'|'+inputs.courier_id))renderScheduleCart();
    link.href = run?.url || 'https://github.com/jitthungarydsp/giriton-dashboard/actions/workflows/pwa-auto-booking.yml';
    link.hidden = false;
    status.textContent = run ? 'Indítás elfogadva. A foglalási futás várakozik.' :
      'Indítás elfogadva. A futás a GitHub futáslistájában követhető.';
    if (run) scheduleBookingTimer = setTimeout(() => pollScheduleBooking(sequence), 4000);
  } catch (error) {
    if (sequence === scheduleBookingRequest) status.textContent = error.message;
  } finally {
    if (sequence === scheduleBookingRequest) {
      scheduleBookingStarting = false;
      if (!scheduleBookingRun) setScheduleBookingBusy(false);
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  document.addEventListener('click', event => {
    const quickCart = event.target.closest('[data-schedule-quick-cart]');
    if (quickCart) { addScheduleShiftToCart(quickCart); return; }
    const button = event.target.closest('[data-courier-day-booking]');
    if (button) openScheduleBooking(button);
  });
  $('#schedule-target-close').onclick = () => $('#schedule-target-booking').close();
  $('#schedule-cart-add').onclick=addScheduleCart;
  const openCart=()=>{
    renderScheduleCart();
    $('#schedule-booking-cart').showModal();
  };
  $('#schedule-cart-open').onclick=openCart;
  $('#daily-task-cart-open').onclick=openCart;
  $('#schedule-cart-close').onclick=()=>$('#schedule-booking-cart').close();
  $('#schedule-cart-send').onclick=sendScheduleCart;
  $('#schedule-cart-items').onclick=event=>{
    const button=event.target.closest('[data-cart-remove]');
    if(button&&!scheduleCartPending){
      scheduleBookingCart.delete(button.dataset.cartRemove);
      renderScheduleCart();
    }
  };
  const form = $('#schedule-target-form');
  form.elements.courier_id.addEventListener('input', () => {
    $('#schedule-target-courier').textContent = '';
    resetScheduleBookingPreview();
    setScheduleBookingBusy(false);
    schedulePreviewTimer=setTimeout(loadScheduleBookingPreview,300);
  });
  form.elements.work_date.addEventListener('change',loadScheduleBookingPreview);
  $('#schedule-target-preview-refresh').onclick=loadScheduleBookingPreview;
  form.onsubmit = startScheduleBooking;
});
