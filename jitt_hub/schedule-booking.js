const scheduleBookingJob = 'pwa-auto-booking';
let scheduleBookingRun = null;
let scheduleBookingTimer = null;
let scheduleBookingRequest = 0;
let scheduleBookingStarting = false;
let scheduleBookingPreview = null;
let schedulePreviewController = null;
let schedulePreviewTimer = null;
const scheduleBookingCart = new Map();
let scheduleCartPending = false;
let scheduleCartGeneration = 0;
let scheduleCartTimer;

const schedulePreviewLabels = {
  hub:'Hub → Giriton, ha elutasítják',
  missing:'Nincs pontos Hub-sablon · Giriton tartalék',
  closed:'A Hub-sablon jelenleg zárt · Giriton tartalék',
  full:'Jelenleg nincs szabad hely a Hubban · Giriton tartalék',
  booked:'Már szerepel a Hubban',
};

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
  scheduleCartGeneration++;
  clearTimeout(scheduleCartTimer);
  scheduleCartPending=false;
  $('#schedule-booking-cart').close();
  $('#schedule-cart-status').textContent='';
  $('#schedule-cart-run').hidden=true;
  renderScheduleCart();
}

function renderScheduleCart() {
  $('#schedule-cart-open').textContent='Foglalási kosár · '+scheduleBookingCart.size;
  $('#schedule-cart-send').disabled=scheduleCartPending || !scheduleBookingCart.size;
  $('#schedule-cart-items').innerHTML=[...scheduleBookingCart.values()].map(item=>
    `<section class="schedule-target-preview"><div class="schedule-target-actions">
      <h3>${esc(item.name || '#'+item.id)} · ${esc(item.date)}</h3>
      <button type="button" class="c360-button" data-cart-remove="${esc(item.date+'|'+item.id)}" ${scheduleCartPending?'disabled':''}>Eltávolítás</button></div>
      <ul>${item.items.map(row=>`<li><strong>${esc(row.time)} · ${esc(row.warehouse)}</strong> · ${esc(schedulePreviewLabels[row.state])}</li>`).join('')}</ul></section>`
  ).join('') || '<p>A foglalási kosár üres.</p>';
}

function addScheduleCart() {
  const preview=scheduleBookingPreview;
  if(scheduleCartPending || !preview?.shifts.length)return;
  const key=preview.date+'|'+preview.id;
  const total=[...scheduleBookingCart].reduce((sum,[id,item])=>sum+(id===key?0:item.shifts.length),preview.shifts.length);
  if((scheduleBookingCart.size>=10&&!scheduleBookingCart.has(key))||total>100){
    $('#schedule-target-status').textContent='Egy kosárba legfeljebb 10 futárnap és 100 műszak tehető.';
    return;
  }
  scheduleBookingCart.set(key,preview);
  renderScheduleCart();
  $('#schedule-target-booking').close();
  $('#schedule-cart-open').focus({preventScroll:true});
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
    link.href=run?.url||'https://github.com/jitthungarydsp/giriton-dashboard/actions/workflows/pwa-auto-booking.yml';
    link.hidden=false;
    status.textContent='A kosár beküldve. A foglalások állapota a GitHub-futásban követhető.';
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
    const {run}=await api('/api/jobs?'+new URLSearchParams({job:scheduleBookingJob,run:id}));
    if(sequence!==scheduleCartGeneration)return;
    if(run.status==='completed'){
      status.textContent=run.conclusion==='success'?'A kosár foglalásai sikeresen lefutottak.':
        'A kosár futása nem fejeződött be sikeresen. A tételek állapota a GitHub-futásban látható.';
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
    const {run} = await api('/api/jobs?' + new URLSearchParams({job:scheduleBookingJob, run:scheduleBookingRun.id}));
    if (sequence !== scheduleBookingRequest) return;
    scheduleBookingRun = run;
    if (run.status === 'completed') {
      status.textContent = run.conclusion === 'success' ? 'A foglalási folyamat sikeresen befejeződött.' :
        run.conclusion === 'cancelled' ? 'A foglalási futást megszakították.' :
          'A foglalási futás hibával zárult. A részleteket a GitHub-futás mutatja.';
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
  $('#schedule-month-brief').addEventListener('click', event => {
    const button = event.target.closest('[data-courier-day-booking]');
    if (button) openScheduleBooking(button);
  });
  $('#schedule-target-close').onclick = () => $('#schedule-target-booking').close();
  $('#schedule-cart-add').onclick=addScheduleCart;
  $('#schedule-cart-open').onclick=()=>{
    renderScheduleCart();
    $('#schedule-booking-cart').showModal();
  };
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
