{
  const weekdays = ['H','K','Sze','Cs','P','Szo','V'];
  const longDate = new Intl.DateTimeFormat('hu-HU',{dateStyle:'full',timeZone:'UTC'});
  const monthDate = month => new Date(`${month}-01T12:00:00Z`);
  const fleetLabels = {AKTIV:'Aktív', SZERVIZ:'Szervizben', INAKTIV:'Inaktív'};
  const carLabels = {assignable:'Kiosztható', service:'Szervizben', garage_master:'Garázsmesternél',
    retired:'Kivezetve', out_of_order:'Üzemen kívül', other:'Egyéb'};
  const conditionLabels = {ok:'Rendben', attention:'Figyelmet igényel', faulty:'Hibás',
    scratched:'Karcos', dented:'Horpadás', cracked:'Repedt', broken:'Törött', missing_accessory:'Hiányzó tartozék', other:'Egyéb'};
  const eventLabels = {pickup:'Felvétel', return:'Leadás'};
  let calendarSequence = 0;
  let conditionSequence = 0;
  let selectedDate = '';
  let dailyDate = '';
  let dailyMode = false;
  let monthlyView = 'calendar';
  let calendarDays = {};

  function plateButton(plate, warehouses = []) {
    return `<button type="button" class="car360-plate-button" data-car360-plate="${esc(plate)}" aria-haspopup="dialog">
      <strong>${esc(plate)}</strong>${warehouses.length ? ` <span>${warehouses.map(esc).join(' / ')}</span>` : ''}
    </button>`;
  }

  async function openVehicleCondition(plate) {
    const sequence = ++conditionSequence;
    const dialog = $('#car360-condition-dialog');
    const body = $('#car360-condition-body');
    const activeDate = dailyMode ? dailyDate : selectedDate;
    const day = calendarDays[activeDate];
    const assigned = day?.assigned.some(car => car.plate === plate);
    $('#car360-condition-title').textContent = plate;
    $('#car360-condition-context').textContent = `${longDate.format(new Date(`${activeDate}T12:00:00Z`))} · ${assigned ? 'Kiosztva' : 'Kiosztás nélkül'}`;
    body.textContent = 'Autóállapot betöltése…';
    dialog.showModal();
    try {
      const {fleet,configuration,report,partial} = await api('/api/vehicle-condition?'+new URLSearchParams({plate}));
      if (sequence !== conditionSequence || !dialog.open) return;
      const label = (labels,value) => labels[value] || value;
      const vehicle = [configuration?.brand,configuration?.model].filter(Boolean).join(' ');
      const warehouse = configuration?.warehouse_code || fleet?.warehouse;
      const serviceDates = [configuration?.service_from,configuration?.service_to].filter(Boolean).map(date => c360Date(date,false)).join(' – ');
      const facts = [
        ['Autó',vehicle], ['Raktár',warehouse], ['MűszakPro-flottastátusz',label(fleetLabels,fleet?.status)],
        ['PWA-autóstátusz',configuration?.active === false ? 'Inaktív' : label(carLabels,configuration?.car_status)],
        ['PWA-ban rögzített állapot',label(conditionLabels,configuration?.condition_status)],
        ['Állapotmegjegyzés',configuration?.condition_description], ['Rögzített szervizidőszak',serviceDates],
        ['Szerviz helye',configuration?.service_location],
      ].filter(([, value]) => value);
      body.innerHTML = `${facts.length ? `<dl>${facts.map(([name,value]) => `<div><dt>${esc(name)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`
        : '<p>Nincs adat a flottatörzsben és a PWA autóbeállításaiban.</p>'}
        ${fleet?.last_seen_at ? `<p class="c360-source">MűszakPro-szinkron · ${esc(c360Date(fleet.last_seen_at))}</p>` : ''}
        ${configuration?.updated_at ? `<p class="c360-source">PWA-adat frissítve · ${esc(c360Date(configuration.updated_at))}</p>` : ''}
        <h3>Legutóbbi állapotjelentés</h3>
        ${report ? `<p><strong>${esc(label(conditionLabels,report.condition_status) || 'Állapot nincs megadva')}</strong> · ${esc([label(eventLabels,report.event_type),c360Date(report.reported_at)].filter(Boolean).join(' · '))}</p>
        ${report.note ? `<p class="car360-condition-note">${esc(report.note)}</p>` : ''}`
        : '<p>Nincs elérhető állapotjelentés.</p>'}
        ${partial ? '<p class="c360-source">Egyes állapotforrások most nem érhetők el.</p>' : ''}`;
    } catch (error) {
      if (sequence === conditionSequence && dialog.open) body.textContent = error.message;
    }
  }

  function renderVehicleDay() {
    const activeDate = dailyMode ? dailyDate : selectedDate;
    const date = new Date(`${activeDate}T12:00:00Z`);
    const day = calendarDays[activeDate];
    const heading = `<h3>${esc(longDate.format(date))}</h3>`;
    const list = (items, empty) => items.length
      ? `<ul class="car360-plate-list">${items.map(item => `<li>${item}</li>`).join('')}</ul>`
      : `<p class="c360-source">${empty}</p>`;
    $('#car360-calendar-day').innerHTML = heading + (day
      ? `${day.missingWarehouses.length ? `<p class="c360-source">Hiányzó raktári beosztás · ${day.missingWarehouses.map(esc).join(', ')}</p>` : ''}
        <div class="car360-day-lists">
          <section><h4>Kiosztva · ${day.assigned.length}</h4>
            ${list(day.assigned.map(car => plateButton(car.plate,car.warehouses)),'Nincs kiosztott autó.')}
          </section>
          <section class="car360-free-list"><h4>Kiosztás nélkül · ${day.unassigned.length}</h4>
            ${list(day.unassigned.map(plate => plateButton(plate)),'Nincs kiosztás nélküli autó az elérhető beosztásban.')}
          </section>
        </div>`
      : '<p class="c360-source">Erre a napra nincs MűszakPro-beosztási adat.</p>');
  }

  function renderVehicleCalendar(month) {
    const start = monthDate(month);
    const offset = (start.getUTCDay()+6)%7;
    const end = monthDate(month);
    end.setUTCMonth(end.getUTCMonth()+1,0);
    const today = c360Today();
    const cells = Array.from({length:end.getUTCDate()}, (_, index) => {
      const date = `${month}-${String(index+1).padStart(2,'0')}`;
      const day = calendarDays[date];
      return `<button type="button" class="car360-calendar-cell" data-car360-day-date="${date}" aria-pressed="${date===selectedDate}" ${date===today?'aria-current="date"':''}>
        <strong><time datetime="${date}">${index+1}</time></strong>
        ${day ? `<span>${day.assigned.length} kiosztva</span>
          <span class="${day.unassigned.length?'car360-free-label':''}">${day.unassigned.length} kiosztás nélkül</span>
          ${day.unassigned.length ? `<small>${day.unassigned.slice(0,2).map(esc).join(' · ')}${day.unassigned.length>2 ? ` +${day.unassigned.length-2}` : ''}</small>` : ''}
          ${day.missingWarehouses.length ? '<small>Hiányos adat</small>' : ''}
        ` : '<span>Nincs adat</span>'}
      </button>`;
    });
    $('#car360-calendar-grid').innerHTML = weekdays.map(day => `<div class="car360-weekday">${day}</div>`).join('')
      + '<div aria-hidden="true"></div>'.repeat(offset) + cells.join('');
    renderVehicleDay();
  }

  async function loadVehicleCalendar() {
    const input = $(dailyMode ? '#car360-day' : '#car360-month');
    if (!input.reportValidity()) return;
    const month = input.value.slice(0,7);
    if (dailyMode) dailyDate = input.value;
    const sequence = ++calendarSequence;
    const status = $('#car360-calendar-status');
    status.textContent = dailyMode ? 'Napi autóbeosztás betöltése…' : 'Havi autóbeosztás betöltése…';
    $('#car360-calendar-grid').replaceChildren();
    $('#car360-calendar-day').replaceChildren();
    try {
      const {days} = await api('/api/vehicle-calendar?'+new URLSearchParams({month}));
      if (sequence !== calendarSequence) return;
      calendarDays = days;
      if (dailyMode) renderVehicleDay();
      else {
        const today = c360Today();
        if (!selectedDate.startsWith(month+'-')) {
          selectedDate = today.startsWith(month+'-') ? today : Object.keys(days).sort()[0] || month+'-01';
        }
        renderVehicleCalendar(month);
      }
      status.textContent = 'MűszakPro · A kiosztás nélküli lista az aktuális aktív flottából készül.';
    } catch (error) {
      if (sequence === calendarSequence) status.textContent = error.message;
    }
  }

  function setCar360View(view) {
    monthlyView = view;
    const calendar = view === 'calendar';
    $('#car360-calendar').hidden = !calendar;
    $('#car360-comparison').hidden = calendar;
    document.querySelectorAll('[data-car360-view]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.car360View === view));
    });
    if (!calendar) {
      calendarSequence++;
      loadCar360();
      return;
    }
    if (!$('#car360-month').value) $('#car360-month').value = c360Today().slice(0,7);
    loadVehicleCalendar();
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-car360-view]').forEach(button => {
      button.onclick = () => setCar360View(button.dataset.car360View);
    });
    $('#car360-calendar-form').onsubmit = event => {
      event.preventDefault();
      loadVehicleCalendar();
    };
    $('#car360-month').onchange = loadVehicleCalendar;
    $('#car360-day-form').onsubmit = event => {
      event.preventDefault();
      loadVehicleCalendar();
    };
    $('#car360-day').onchange = loadVehicleCalendar;
    $('#car360-day-today').onclick = () => {
      $('#car360-day').value = c360Today();
      loadVehicleCalendar();
    };
    document.querySelectorAll('[data-car360-month-step]').forEach(button => {
      button.onclick = () => {
        const input = $('#car360-month');
        const date = monthDate(input.value || c360Today().slice(0,7));
        date.setUTCMonth(date.getUTCMonth() + Number(button.dataset.car360MonthStep));
        const month = date.toISOString().slice(0,7);
        if (month >= input.min && month <= input.max && month.length === 7) {
          input.value = month;
          loadVehicleCalendar();
        }
      };
    });
    $('#car360-calendar-grid').onclick = event => {
      const button = event.target.closest('[data-car360-day-date]');
      if (!button) return;
      $('#car360-calendar-grid [aria-pressed="true"]')?.setAttribute('aria-pressed','false');
      button.setAttribute('aria-pressed','true');
      selectedDate = button.dataset.car360DayDate;
      renderVehicleDay();
    };
    $('#car360-calendar-day').onclick = event => {
      const button = event.target.closest('[data-car360-plate]');
      if (button) openVehicleCondition(button.dataset.car360Plate);
    };
  });

  function showDayMode(enabled) {
    dailyMode = enabled;
    $('#car360-day-form').hidden = !enabled;
    $('#car360-calendar-form').hidden = enabled;
    $('.car360-calendar-scroll').hidden = enabled;
    $('.car360-view-switch').hidden = enabled;
    $('#car360-calendar').setAttribute('aria-label', enabled ? 'Napi autóbeosztás' : 'Havi autóbeosztás');
  }

  window.openCar360Calendar = () => {
    showDayMode(false);
    setCar360View(monthlyView);
  };
  window.openCar360Daily = () => {
    showDayMode(true);
    $('#car360-calendar').hidden = false;
    $('#car360-comparison').hidden = true;
    $('#car360-day').value = dailyDate || c360Today();
    loadVehicleCalendar();
  };
  window.clearCar360Calendar = () => {
    calendarSequence++;
    conditionSequence++;
    const dialog = $('#car360-condition-dialog');
    if (dialog.open) dialog.close();
    $('#car360-condition-body').replaceChildren();
    selectedDate = '';
    dailyDate = '';
    calendarDays = {};
    for (const id of ['car360-calendar-grid','car360-calendar-day','car360-calendar-status']) {
      document.getElementById(id).replaceChildren();
    }
  };
}
