function createMonthlyFinancialOverview(panel, {api, esc, huf}) {
  const month = panel.querySelector('[name="financial-month"]');
  const warehouse = panel.querySelector('[name="financial-warehouse"]');
  const search = panel.querySelector('[name="financial-courier"]');
  const refresh = panel.querySelector('[data-financial-refresh]');
  const previous = panel.querySelector('[data-financial-previous]');
  const next = panel.querySelector('[data-financial-next]');
  const totals = panel.querySelector('[data-financial-totals]');
  const status = panel.querySelector('[data-financial-status]');
  const body = panel.querySelector('[data-financial-routes]');
  const pageSize = 50;
  let selectedMonth = '';
  let rows = [];
  let page = 0;
  let request = 0;

  function render() {
    const query = search.value.trim().toLocaleLowerCase('hu');
    const visible = rows.filter(row =>
      (!warehouse.value || row.warehouse === warehouse.value) &&
      (!query || `${row.courierName} ${row.courierId}`.toLocaleLowerCase('hu').includes(query)));
    page = Math.min(page, Math.max(0, Math.ceil(visible.length/pageSize)-1));
    const couriers = new Map();
    for (const row of visible) {
      const person = couriers.get(row.courierId) || {name: row.courierName, routes: 0, tips: 0, known: 0};
      person.routes++;
      if (row.tipHuf != null) {
        person.tips += row.tipHuf;
        person.known++;
      }
      couriers.set(row.courierId, person);
    }
    const amount = value => value == null ? '—' : huf(value);
    totals.innerHTML = [...couriers].sort((a,b) => a[1].name.localeCompare(b[1].name,'hu')).map(([id,row]) =>
      `<tr><td>${esc(row.name || id)}</td><td>${esc(id)}</td><td>${row.routes}</td><td>${amount(row.known ? row.tips : null)}</td><td>${row.routes-row.known}</td></tr>`).join('');
    body.innerHTML = visible.slice(page*pageSize,(page+1)*pageSize).map(row =>
      `<tr><td>${esc(row.day)}</td><td>${esc(row.warehouse)}</td><td>${esc(row.courierName || row.courierId)}</td><td>${esc(row.routeId)}</td><td>${esc(row.vehiclePlate || '—')}</td><td>${esc(row.vehicleModel || '—')}</td><td>${esc(row.fridgeType || '—')}</td><td>${esc(row.fridgeCapacity ?? '—')}</td><td>${amount(row.tipHuf)}</td></tr>`).join('');
    previous.disabled = page === 0;
    next.disabled = (page+1)*pageSize >= visible.length;
    panel.querySelector('[data-financial-count]').textContent = visible.length
      ? `${page*pageSize+1}–${Math.min((page+1)*pageSize,visible.length)} / ${visible.length} túra`
      : 'Nincs találat a kiválasztott szűrőkkel.';
  }

  async function load() {
    if (!month.value) return;
    const id = ++request;
    if (selectedMonth !== month.value) {
      selectedMonth = month.value;
      rows = [];
      page = 0;
      render();
    }
    refresh.disabled = true;
    status.textContent = 'Betöltés…';
    try {
      const result = await api('/api/monthly-financial-overview?month='+encodeURIComponent(month.value));
      if (id !== request) return;
      rows = result.rows;
      render();
      status.textContent = result.updatedAt
        ? 'Pénzügyi forrás frissítve '+new Date(result.updatedAt).toLocaleString('hu-HU',{timeZone:'Europe/Budapest'})
        : 'Ehhez a hónaphoz még nincs mentett adat.';
    } catch (error) {
      if (id === request) status.textContent = error.message;
    } finally {
      if (id === request) refresh.disabled = false;
    }
  }

  month.onchange = load;
  refresh.onclick = load;
  warehouse.onchange = search.oninput = () => { page = 0; render(); };
  previous.onclick = () => { page--; render(); };
  next.onclick = () => { page++; render(); };
  setInterval(() => {
    if (!panel.hidden && !panel.closest('#app').hidden && !document.hidden && !refresh.disabled) load();
  }, 5*60*1000);
  const open = () => {
    if (!month.value) {
      const current = new Intl.DateTimeFormat('sv-SE',{
        year:'numeric',month:'2-digit',timeZone:'Europe/Budapest',
      }).format(new Date());
      const [year,index] = current.split('-').map(Number);
      month.value = new Date(Date.UTC(year,index-2,1)).toISOString().slice(0,7);
    }
    return load();
  };
  open.clear = () => {
    request++;
    selectedMonth = '';
    rows = [];
    page = 0;
    refresh.disabled = false;
    status.textContent = '';
    render();
  };
  return open;
}
