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
  $('#operational-month').value = '';
}

let operationalRequest = null;
let operationalTimer = null;

function operationalCourier(name, id) {
  return `<strong>${esc(name || 'Ismeretlen futár')}</strong>${id ? ` <span class="muted">#${esc(id)}</span>` : ''}`;
}

function renderRecordedAbsences(result, month) {
  const status = $('#operational-status'), list = $('#operational-rows');
  if (result.status !== 'fulfilled') {
    status.textContent = 'A havi hiányzások nem tölthetők be. Próbáld újra a Frissítés gombbal.';
    list.replaceChildren();
    return [];
  }
  const {rows, partial, identityPartial} = result.value;
  status.textContent = [
    monthLabel(month),
    rows.length > 0 ? `${nf.format(rows.length)} bejegyzés` :
      partial ? 'Az elérhető forrásokban nincs rögzített hiányzás.' : 'Nincs rögzített hiányzás.',
    partial && 'A lista hiányos, mert valamelyik adatforrás részben vagy egyáltalán nem érhető el.',
    identityPartial && 'Egyes Giriton-bejegyzéseknél a futárazonosító nem ellenőrizhető.',
  ].filter(Boolean).join(' · ');
  const dates = new Map();
  for (const row of rows) {
    if (!dates.has(row.date)) dates.set(row.date, []);
    dates.get(row.date).push(row);
  }
  list.innerHTML = [...dates].map(([date, people]) => `<section class="operational-day">
    <h4><time datetime="${esc(date)}">${c360Date(date + 'T12:00:00Z', false)}</time></h4>
    <ul class="daily-task-rows">${people.map(row => {
      const attendance = row.attendance.map(shift => [shift.start, shift.warehouse, shift.shift].filter(Boolean).join(' · '));
      const hub = Object.entries(row.hub).map(([warehouse, count]) => `${warehouse} · ${nf.format(count)} műszak`);
      const giriton = row.giriton.filter(Boolean).join(', ');
      return `<li class="daily-task-row"><div>${operationalCourier(row.courier_name, row.courier_id)}
        ${attendance.length ? `<p>Jelenléti jelölés · ${esc(attendance.filter(Boolean).join(', '))}</p>` : ''}
        ${hub.length ? `<p>Kifli Hub · ${esc(hub.join(', '))}</p>` : ''}
        ${row.giriton.length ? `<p>Giriton${giriton ? ' · ' + esc(giriton) : ''}</p>` : ''}
      </div></li>`;
    }).join('')}</ul></section>`).join('');
  return rows;
}

function renderOperationalLive(result, recorded) {
  const status = $('#operational-live-status'), list = $('#operational-live-rows');
  if (result.status !== 'fulfilled') {
    status.textContent = 'A mai Giriton-jelenlét nem tölthető be.';
    list.replaceChildren();
    return;
  }
  const data = result.value;
  const recordedIds = new Set(recorded.filter(row => row.date === data.date && row.courier_id).map(row => String(row.courier_id)));
  const pending = data.attendanceFresh ? data.couriers.filter(row =>
    row.status === 'overdue' && !recordedIds.has(String(row.courierId))) : [];
  const unknown = data.couriers.filter(row => row.status === 'unknown').length;
  status.textContent = [
    data.attendanceFresh && `${nf.format(pending.length)} futár`,
    data.syncedAt && `Frissítve ${c360Date(data.syncedAt)}`,
    !data.attendanceFresh && 'Nincs friss Giriton-adat a jelenlét ellenőrzéséhez.',
    unknown > 0 && `${nf.format(unknown)} futár jelenléte nem ellenőrizhető.`,
    (data.partial || data.unmatchedShifts > 0) && 'A műszak- vagy jelenléti adatok hiányosak.',
  ].filter(Boolean).join(' · ');
  list.innerHTML = pending.map(row => `<li class="daily-task-row">
    <div>${operationalCourier(row.courierName, row.courierId)}
    <p>Mai műszakok · ${row.shifts.map(shift => esc([shift.start, shift.warehouse].filter(Boolean).join(' · '))).join(', ')}</p></div>
  </li>`).join('');
}

async function loadOperationalPanel() {
  if (operationalRequest) return;
  const month = $('#operational-month').value;
  if (!month) return;
  const controller = new AbortController();
  operationalRequest = controller;
  const status = $('#operational-status'), list = $('#operational-rows'), refresh = $('#operational-refresh'), live = $('#operational-live');
  live.hidden = month !== c360Today().slice(0,7);
  refresh.disabled = true;
  list.setAttribute('aria-busy', 'true');
  if (!list.childElementCount) status.textContent = 'A havi hiányzások betöltése…';
  try {
    const options = {signal: controller.signal, cache: 'no-store'};
    const [monthly, today] = await Promise.allSettled([
      api('/api/courier-attendance/absences?' + new URLSearchParams({month}), options),
      live.hidden ? null : api('/api/courier-attendance', options),
    ]);
    if (operationalRequest !== controller) return;
    const rows = renderRecordedAbsences(monthly, month);
    if (!live.hidden) renderOperationalLive(today, rows);
  } finally {
    if (operationalRequest === controller) {
      operationalRequest = null;
      refresh.disabled = false;
      list.setAttribute('aria-busy', 'false');
    }
  }
}

function openOperationalPanel() {
  const month = $('#operational-month');
  month.value ||= c360Today().slice(0,7);
  openWorkPanel($('#operational-float'));
  loadOperationalPanel();
  operationalTimer ??= setInterval(() => {
    if (month.value === c360Today().slice(0,7)) loadOperationalPanel();
  }, 60000);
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
  $('#operational-month').addEventListener('change', event => {
    event.target.value ||= c360Today().slice(0,7);
    operationalRequest?.abort();
    operationalRequest = null;
    $('#operational-rows').replaceChildren();
    $('#operational-live-rows').replaceChildren();
    $('#operational-live-status').textContent = '';
    loadOperationalPanel();
  });
  $('#operational-float').addEventListener('work-panel-closed', () => {
    clearInterval(operationalTimer);
    operationalTimer = null;
    operationalRequest?.abort();
    operationalRequest = null;
    $('#operational-refresh').disabled = false;
    $('#operational-rows').replaceChildren();
    $('#operational-rows').removeAttribute('aria-busy');
    $('#operational-status').textContent = '';
    $('#operational-live-rows').replaceChildren();
    $('#operational-live-status').textContent = '';
  });
});
