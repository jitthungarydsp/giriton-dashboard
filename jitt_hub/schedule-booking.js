const scheduleBookingJob = 'hub-job-autobooking';
let scheduleBookingRun = null;
let scheduleBookingTimer = null;
let scheduleBookingRequest = 0;
let scheduleBookingStarting = false;

function setScheduleBookingBusy(busy) {
  const form = $('#schedule-target-form');
  form.querySelector('button[type="submit"]').disabled = busy;
  form.elements.work_date.disabled = busy;
  form.elements.courier_id.disabled = busy;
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
  }
  if (!dialog.open) dialog.showModal();
}

function clearScheduleBooking() {
  scheduleBookingRequest++;
  clearTimeout(scheduleBookingTimer);
  scheduleBookingRun = null;
  scheduleBookingStarting = false;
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
      setScheduleBookingBusy(false);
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
  const sequence = ++scheduleBookingRequest;
  const status = $('#schedule-target-status'), link = $('#schedule-target-run');
  const inputs = Object.fromEntries(new FormData(form));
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
  form.elements.courier_id.addEventListener('input', () => { $('#schedule-target-courier').textContent = ''; });
  form.onsubmit = startScheduleBooking;
});
