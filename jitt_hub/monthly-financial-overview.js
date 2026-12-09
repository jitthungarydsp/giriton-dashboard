function createMonthlyFinancialOverview(panel, {api, esc, huf}) {
  const month = panel.querySelector('[name="financial-month"]');
  const warehouse = panel.querySelector('[name="financial-warehouse"]');
  const search = panel.querySelector('[name="financial-courier"]');
  const pageSizeSelect = panel.querySelector('[name="financial-page-size"]');
  const refresh = panel.querySelector('[data-financial-refresh]');
  const previous = panel.querySelector('[data-financial-previous]');
  const next = panel.querySelector('[data-financial-next]');
  const status = panel.querySelector('[data-financial-status]');
  const body = panel.querySelector('[data-financial-routes]');
  const courierBody = panel.querySelector('[data-financial-couriers]');
  const viewButtons = [...panel.querySelectorAll('[data-financial-view]')];
  const vehicleSizes = new Map([['SMALL','Kicsi'],['MEDIUM','Közepes'],['LARGE','Nagy']]);
  const adjustmentLabels = new Map([
    ['bonus','Bónusz'],['malus','Malusz'],['correction_income','Jóváírás'],
    ['correction_deduction','Levonás'],['atm_deduction','ATM-levonás'],
    ['other_expense','Egyéb költség'],['customer_rating','Ügyfélértékelés'],
  ]);
  const amount = value => value == null ? '—' : huf(value);
  const rate = (day, value) => day < '2026-11-01' ? '—' : value == null ? 'Ellenőrizendő' : amount(value);
  let selectedMonth = '';
  let view = 'routes';
  let rows = [];
  let page = 0;
  let request = 0;

  function courierRow(row) {
    const types = row.types.map(type => `<div>${esc(type.label)} · ${type.completed}/${type.total}</div>`).join('');
    const items = row.items.map(item => `<div class="c360-pair"><span>${esc(item.label)}</span><b>${amount(item.amount)}</b></div>`).join('');
    const adjustments = row.adjustments.map(item => `<div class="c360-pair"><span>${esc(adjustmentLabels.get(item.type)||item.type)} · ${esc(item.day)}${item.note ? `<small>${esc(item.note)}</small>` : ''}</span><b>${amount(item.amount)}</b></div>`).join('');
    const details = items || adjustments ? `<details><summary>Mentett tételek</summary>${items ? `<strong>Elszámolási tételek</strong>${items}` : ''}${adjustments ? `<strong>Korrekciók és bónuszok</strong>${adjustments}` : ''}</details>` : '—';
    return `<tr><td><strong>${esc(row.courierName||row.courierId)}</strong><small>#${esc(row.courierId)}</small></td>
      <td>${row.completed} / ${row.total}</td><td>${types||'—'}</td>
      <td>${amount(row.baseFeeHuf)}</td><td>${amount(row.vehicleUsageFeeHuf)}</td>
      <td>${amount(row.netBaseFeeHuf)}${row.unpricedCompleted ? `<small>${row.unpricedCompleted} kifutott túra ellenőrizendő</small>` : ''}</td>
      <td>${amount(row.tipHuf)}${row.missingTips ? `<small>${row.missingTips} túra borravalóadat nélkül</small>` : ''}</td>
      <td>${row.activeAdvance?'Van':'Nincs'}</td><td>${amount(row.bonus)}</td><td>${amount(row.malus)}</td><td>${details}</td></tr>`;
  }

  function render() {
    const query = search.value.trim().toLocaleLowerCase('hu');
    const visible = rows.filter(row =>
      (view === 'couriers' || !warehouse.value || row.warehouse === warehouse.value) &&
      (!query || `${row.courierName} ${row.courierId}`.toLocaleLowerCase('hu').includes(query)));
    const pageSize = pageSizeSelect.value === 'all' ? Math.max(1, visible.length) : Number(pageSizeSelect.value);
    page = Math.min(page, Math.max(0, Math.ceil(visible.length/pageSize)-1));
    const pageRows = visible.slice(page*pageSize,(page+1)*pageSize);
    if (view === 'couriers') courierBody.innerHTML = pageRows.map(courierRow).join('');
    else body.innerHTML = pageRows.map(row =>
      `<tr><td>${esc(row.day)}</td><td>${esc(row.warehouse)}</td><td><strong>${esc(row.courierName || row.courierId)}</strong>${row.courierName && row.courierId ? `<small>#${esc(row.courierId)}</small>` : ''}</td><td>${esc(row.routeId)}</td><td>${esc(row.pricingRouteType || row.routeType)}</td><td>${esc(row.vehiclePlate || '—')}</td><td>${esc(row.vehicleModel || '—')}</td><td>${esc(row.vehicleFleet || '—')}</td><td>${esc(vehicleSizes.get(row.vehicleSize) || row.vehicleSize || '—')}</td><td>${esc(row.fridgeType || '—')}</td><td>${esc(row.fridgeCapacity ?? '—')}</td><td>${amount(row.tipHuf)}</td><td>${rate(row.day, row.baseFeeHuf)}</td><td>${rate(row.day, row.vehicleUsageFeeHuf)}</td><td>${rate(row.day, row.netBaseFeeHuf)}</td></tr>`).join('');
    previous.disabled = page === 0;
    next.disabled = (page+1)*pageSize >= visible.length;
    panel.querySelector('[data-financial-count]').textContent = visible.length
      ? `${page*pageSize+1}–${Math.min((page+1)*pageSize,visible.length)} / ${visible.length} ${view === 'couriers'?'futár':'túra'}`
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
      const result = await api('/api/monthly-financial-overview?'+new URLSearchParams({month:month.value,view}));
      if (id !== request) return;
      rows = result.rows;
      render();
      status.textContent = result.updatedAt
        ? 'Pénzügyi forrás frissítve '+new Date(result.updatedAt).toLocaleString('hu-HU',{timeZone:'Europe/Budapest'})
        : (rows.length?'A kiválasztott hónap mentett tételei.':'Ehhez a hónaphoz még nincs mentett adat.');
    } catch (error) {
      if (id === request) {
        status.textContent = error.message;
        if (!rows.length) panel.querySelector('[data-financial-count]').textContent = '';
      }
    } finally {
      if (id === request) refresh.disabled = false;
    }
  }

  month.onchange = load;
  refresh.onclick = load;
  warehouse.onchange = search.oninput = pageSizeSelect.onchange = () => { page = 0; render(); };
  previous.onclick = () => { page--; render(); };
  next.onclick = () => { page++; render(); };
  for (const button of viewButtons) button.onclick = () => {
    if (view === button.dataset.financialView) return;
    view = button.dataset.financialView;
    page = 0;
    rows = [];
    for (const option of viewButtons) option.setAttribute('aria-pressed',String(option === button));
    body.closest('.table-wrap').hidden = view === 'couriers';
    courierBody.closest('.table-wrap').hidden = view !== 'couriers';
    warehouse.closest('label').hidden = view === 'couriers';
    render();
    load();
  };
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
    body.replaceChildren();
    courierBody.replaceChildren();
    render();
  };
  return open;
}
