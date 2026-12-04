{
  const weekdays = ['H','K','Sze','Cs','P','Szo','V'];
  const longDate = new Intl.DateTimeFormat('hu-HU',{dateStyle:'full',timeZone:'UTC'});
  const monthDate = month => new Date(`${month}-01T12:00:00Z`);
  let calendarSequence = 0;
  let selectedDate = '';
  let calendarDays = {};

  function renderVehicleDay() {
    const date = new Date(`${selectedDate}T12:00:00Z`);
    const day = calendarDays[selectedDate];
    const heading = `<h3>${esc(longDate.format(date))}</h3>`;
    const list = (items, empty) => items.length
      ? `<ul class="car360-plate-list">${items.map(item => `<li>${item}</li>`).join('')}</ul>`
      : `<p class="c360-source">${empty}</p>`;
    $('#car360-calendar-day').innerHTML = heading + (day
      ? `${day.missingWarehouses.length ? `<p class="c360-source">Hiányzó raktári beosztás · ${day.missingWarehouses.map(esc).join(', ')}</p>` : ''}
        <div class="car360-day-lists">
          <section><h4>Kiosztva · ${day.assigned.length}</h4>
            ${list(day.assigned.map(car => `<strong>${esc(car.plate)}</strong> <span>${car.warehouses.map(esc).join(' / ')}</span>`),'Nincs kiosztott autó.')}
          </section>
          <section class="car360-free-list"><h4>Kiosztás nélkül · ${day.unassigned.length}</h4>
            ${list(day.unassigned.map(esc),'Nincs kiosztás nélküli autó az elérhető beosztásban.')}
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
    const input = $('#car360-month');
    const month = input.value;
    if (!input.reportValidity()) return;
    const sequence = ++calendarSequence;
    const status = $('#car360-calendar-status');
    status.textContent = 'Havi autóbeosztás betöltése…';
    $('#car360-calendar-grid').replaceChildren();
    $('#car360-calendar-day').replaceChildren();
    try {
      const {days} = await api('/api/vehicle-calendar?'+new URLSearchParams({month}));
      if (sequence !== calendarSequence) return;
      calendarDays = days;
      const today = c360Today();
      if (!selectedDate.startsWith(month+'-')) {
        selectedDate = today.startsWith(month+'-') ? today : Object.keys(days).sort()[0] || month+'-01';
      }
      renderVehicleCalendar(month);
      status.textContent = 'MűszakPro · A kiosztás nélküli lista az aktuális aktív flottából készül.';
    } catch (error) {
      if (sequence === calendarSequence) status.textContent = error.message;
    }
  }

  function setCar360View(view) {
    const calendar = view === 'calendar';
    $('#car360-calendar').hidden = !calendar;
    $('#car360-comparison').hidden = calendar;
    document.querySelectorAll('[data-car360-view]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.car360View === view));
    });
    if (!calendar) {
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
  });

  window.openCar360Calendar = () => setCar360View($('#car360-calendar').hidden ? 'comparison' : 'calendar');
  window.clearCar360Calendar = () => {
    calendarSequence++;
    selectedDate = '';
    calendarDays = {};
    for (const id of ['car360-calendar-grid','car360-calendar-day','car360-calendar-status']) {
      document.getElementById(id).replaceChildren();
    }
  };
}
