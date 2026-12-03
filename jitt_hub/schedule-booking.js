const scheduleBookingJob = 'hub-job-autobooking';
let scheduleBookingRun = null;
let scheduleBookingTimer = null;
let scheduleBookingRequest = 0;
let scheduleBookingStarting = false;
let scheduleBookingPreview = null;
let schedulePreviewController = null;
let schedulePreviewTimer = null;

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
    scheduleBookingPreview={date,id,shifts};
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
      if(run.conclusion==='success')loadScheduleBookingPreview();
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
    link.href = run?.url || 'https://github.com/jitthungarydsp/giriton-dashboard/actions/workflows/hub-job-autobooking.yml';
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
