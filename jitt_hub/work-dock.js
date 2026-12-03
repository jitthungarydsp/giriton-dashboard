function workDockButton(panel) {
  return $(`#work-dock [aria-controls="${panel.id}"]`);
}

function closeWorkPanel(panel, focusDock = false) {
  if (!panel.open) return;
  panel.close();
  const button = workDockButton(panel);
  button.setAttribute('aria-expanded', 'false');
  panel.dispatchEvent(new Event('work-panel-closed'));
  if (focusDock) button.focus({preventScroll: true});
}

function openWorkPanel(panel, modal = false) {
  for (const other of $$('#app > dialog[open]')) {
    if (other !== panel && workDockButton(other)) closeWorkPanel(other);
  }
  if (!panel.open) {
    if (modal) panel.showModal();
    else panel.show();
  }
  workDockButton(panel).setAttribute('aria-expanded', 'true');
}

function clearWorkDock() {
  for (const button of $$('#work-dock [aria-controls]')) {
    closeWorkPanel(document.getElementById(button.getAttribute('aria-controls')));
  }
  $('#work-dock').style.removeProperty('inset');
}

let operationalRequest = null;
let operationalTimer = null;

async function loadOperationalPanel() {
  if (operationalRequest) return;
  const controller = new AbortController();
  operationalRequest = controller;
  const status = $('#operational-status'), list = $('#operational-rows'), refresh = $('#operational-refresh');
  refresh.disabled = true;
  list.setAttribute('aria-busy', 'true');
  if (!list.childElementCount) status.textContent = 'A mai jelenlét betöltése…';
  try {
    const data = await api('/api/courier-attendance', {signal: controller.signal, cache: 'no-store'});
    if (operationalRequest !== controller) return;
    const pending = data.attendanceFresh ? data.couriers.filter(row => row.status === 'overdue') : [];
    const unknown = data.couriers.filter(row => row.status === 'unknown').length;
    status.textContent = [
      c360Date(data.date + 'T12:00:00Z', false),
      data.attendanceFresh && `${nf.format(pending.length)} futár · elkezdődött műszak, nincs Giriton-belépés`,
      data.syncedAt && `Giriton frissítve ${c360Date(data.syncedAt)}`,
      !data.attendanceFresh && 'Nincs friss Giriton-adat a jelenlét ellenőrzéséhez.',
      unknown > 0 && `${nf.format(unknown)} futár jelenléte nem ellenőrizhető.`,
      (data.partial || data.unmatchedShifts > 0) && 'A műszak- vagy jelenléti adatok hiányosak.',
    ].filter(Boolean).join(' · ');
    list.innerHTML = pending.map(row => `<li class="daily-task-row">
      <div><strong>${esc(row.courierName || 'Ismeretlen futár')}</strong>${row.courierId ? ` <span class="muted">#${esc(row.courierId)}</span>` : ''}
      <p>Mai műszakok · ${row.shifts.map(shift => esc([shift.start, shift.warehouse].filter(Boolean).join(' · '))).join(', ')}</p></div>
    </li>`).join('');
  } catch {
    if (operationalRequest !== controller) return;
    list.replaceChildren();
    status.textContent = 'A mai jelenlét nem tölthető be. Próbáld újra a Frissítés gombbal.';
  } finally {
    if (operationalRequest === controller) {
      operationalRequest = null;
      refresh.disabled = false;
      list.setAttribute('aria-busy', 'false');
    }
  }
}

function openOperationalPanel() {
  openWorkPanel($('#operational-float'));
  loadOperationalPanel();
  operationalTimer ??= setInterval(loadOperationalPanel, 60000);
}

document.addEventListener('DOMContentLoaded', () => {
  const dock = $('#work-dock');
  const pinned = $('#c360-pinned');
  const panels = [
    ['#daily-task-dock', openDailyTasksPanel],
    ['#operational-dock', openOperationalPanel],
    ['#schedule-month-dock', () => openScheduleMonthBrief(scheduleBriefMonth)],
  ];
  let drag = null;
  let moved = false;
  const placeDock = (left, top) => {
    const margin = 8;
    const fit = (value, available) => Math.max(margin, Math.min(value, available - margin));
    dock.style.inset = fit(top, document.documentElement.clientHeight - dock.offsetHeight) + 'px auto auto ' +
      fit(left, document.documentElement.clientWidth - dock.offsetWidth) + 'px';
  };
  const fitDock = () => {
    if (!pinned.hidden || !dock.style.inset || !dock.offsetWidth) return;
    const {left, top} = dock.getBoundingClientRect();
    placeDock(left, top);
  };
  const resizeObserver=new ResizeObserver(fitDock);
  resizeObserver.observe(dock);
  resizeObserver.observe(pinned);
  window.addEventListener('resize', fitDock);
  for (const [selector, open] of panels) {
    const button = $(selector);
    const panel = document.getElementById(button.getAttribute('aria-controls'));
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', event => {
      if (moved && event.detail !== 0) return;
      if (panel.open) closeWorkPanel(panel, true);
      else open();
    });
    panel.querySelector('[data-work-collapse]').addEventListener('click', () => closeWorkPanel(panel, true));
    panel.addEventListener('cancel', event => {
      event.preventDefault();
      closeWorkPanel(panel, true);
    });
  }
  dock.addEventListener('pointerdown', event => {
    const button = event.target.closest('button');
    if (!button || !event.isPrimary || event.button !== 0) return;
    moved = false;
    if (!pinned.hidden) return;
    const {left, top} = dock.getBoundingClientRect();
    drag = {id:event.pointerId, x:event.clientX, y:event.clientY, left, top};
    button.setPointerCapture(event.pointerId);
  });
  dock.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!moved && Math.hypot(dx, dy) < 5) return;
    moved = true;
    dock.dataset.dragging = '';
    placeDock(drag.left + dx, drag.top + dy);
  });
  dock.addEventListener('lostpointercapture', () => {
    drag = null;
    delete dock.dataset.dragging;
  });
  $('#operational-refresh').addEventListener('click', loadOperationalPanel);
  $('#operational-float').addEventListener('work-panel-closed', () => {
    clearInterval(operationalTimer);
    operationalTimer = null;
    operationalRequest?.abort();
    operationalRequest = null;
    $('#operational-refresh').disabled = false;
    $('#operational-rows').replaceChildren();
    $('#operational-rows').removeAttribute('aria-busy');
    $('#operational-status').textContent = '';
  });
});
