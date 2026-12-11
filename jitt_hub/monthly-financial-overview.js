function createMonthlyFinancialOverview(panel, {api, esc, huf}) {
  const sourceSelect = panel.querySelector('[name="financial-source"]');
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
  const bonus = (value, missing = 0) => (value == null ? 'Ellenőrizendő' : amount(value)) +
    (missing ? `<small>${missing} kifutott túra ellenőrizendő</small>` : '');
  let selectedMonth = '';
  let view = 'routes';
  let rows = [];
  let page = 0;
  let request = 0;
  const headers = [...courierBody.closest('table').tHead.rows[0].cells];
  const columnOrder = headers.map((_, index) => index);
  const sortValues = [
    row => row.courierName || row.courierId, row => row.completed,
    row => row.types.map(type => type.label).join(', '),
    row => row.baseFeeHuf, row => row.vehicleUsageFeeHuf, row => row.netBaseFeeHuf,
    row => row.delayBonusHuf, row => row.complianceBonusHuf, row => row.customerRatingBonusHuf,
    row => row.tipHuf, row => row.activeAdvanceHuf, row => row.bonus, row => row.malus,
    row => row.atmEffectHuf, row => row.extraBonusHuf, row => row.deviceFeeHuf, row => row.finalAmountHuf,
    row => row.items.length + row.adjustments.length, row => row.source,
  ];
  const totalCells = headers.map(() => {
    const total = document.createElement('small');
    total.className = 'financial-column-total';
    total.title = 'A szűrésnek megfelelő összes futár összege, minden oldalról.';
    return total;
  });
  let sortColumn = null;
  let sortDirection = 1;
  let draggedColumn = null;
  const collator = new Intl.Collator('hu', {numeric:true});

  function moveColumn(column, target) {
    const from = columnOrder.indexOf(column);
    if (target < 0 || target >= columnOrder.length || from === target) return;
    columnOrder.splice(from, 1);
    columnOrder.splice(target, 0, column);
    headers[0].parentNode.append(...columnOrder.map(index => headers[index]));
    render();
  }

  headers.forEach((header, index) => {
    const button = document.createElement('button');
    const label = header.textContent;
    button.type = 'button';
    button.textContent = label;
    button.title = 'Kattintás: rendezés. Húzás vagy Alt + nyílbillentyű: oszlop áthelyezése.';
    header.replaceChildren(button);
    if (index >= 3 && index <= 16) header.prepend(totalCells[index]);
    header.draggable = true;
    button.onclick = () => {
      sortDirection = sortColumn === index ? -sortDirection : 1;
      sortColumn = index;
      headers.forEach((cell, column) => {
        cell.removeAttribute('aria-sort');
        cell.querySelector('button').textContent = sortValues[column].label;
      });
      header.setAttribute('aria-sort', sortDirection === 1 ? 'ascending' : 'descending');
      button.textContent = label + (sortDirection === 1 ? ' ↑' : ' ↓');
      page = 0;
      render();
    };
    sortValues[index].label = label;
    button.onkeydown = event => {
      if (!event.altKey || !['ArrowLeft','ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      moveColumn(index, columnOrder.indexOf(index) + (event.key === 'ArrowLeft' ? -1 : 1));
      button.focus();
    };
    header.ondragstart = event => {
      draggedColumn = index;
      event.dataTransfer.setData('text/plain', label);
      event.dataTransfer.effectAllowed = 'move';
    };
    header.ondragend = () => { draggedColumn = null; };
    header.ondragover = event => { if (draggedColumn != null) event.preventDefault(); };
    header.ondrop = event => {
      if (draggedColumn == null) return;
      event.preventDefault();
      moveColumn(draggedColumn, columnOrder.indexOf(index));
      draggedColumn = null;
    };
  });

  const ratingDialog = panel.querySelector('[data-rating-dialog]');
  const ratingForm = ratingDialog.querySelector('form');
  const ratingStatus = ratingDialog.querySelector('[role="status"]');
  const closeParameters = createFinanceParameters(panel.querySelector('[data-finance-parameters]'), {api,esc,onSave:load});
  const excelCards = createHubExcelFinanceCards(panel, {esc, huf});
  const workbookRequests = new Map();
  const matchingLabel = document.createElement('label');
  matchingLabel.textContent = 'Futáregyeztetés azonos nevű futároknál (név=azonosító, soronként) ';
  const matchingInput = document.createElement('textarea');
  matchingInput.name = 'courier_matching';
  matchingInput.placeholder = 'Pardi Ottó=5836';
  matchingLabel.append(matchingInput);
  ratingForm.insertBefore(matchingLabel, ratingForm.querySelector('[type="submit"]'));
  matchingLabel.hidden = true;
  panel.querySelector('[data-finance-excel-open]').onclick = () => {
    uploadKind = 'finance';
    matchingLabel.hidden = false;
    ratingForm.reset();
    ratingForm.elements.month.value = month.value;
    ratingForm.elements.excel_file.accept = '.xlsx,.xls';
    ratingDialog.querySelector('h2').textContent = 'Teljes elszámolási Excel feltöltése';
    ratingStatus.textContent = 'A kiválasztott hónapra külön Hub-munkapéldány készül. A NO jelölésű munkalapok kimaradnak.';
    ratingDialog.showModal();
  };
  let uploadKind = 'rating';
  for (const button of panel.querySelectorAll('[data-monthly-upload]')) button.onclick = () => {
    uploadKind = button.dataset.monthlyUpload;
    matchingLabel.hidden = true;
    ratingForm.reset();
    ratingForm.elements.excel_file.accept = '.xlsx,.xls,.csv';
    ratingForm.elements.month.value = month.value;
    ratingStatus.textContent = 'Szükséges oszlopok: courier_id és összeg. Új feltöltés az érintett futárok havi összegét cseréli.';
    ratingDialog.querySelector('h2').textContent = button.textContent;
    ratingDialog.showModal();
  };
  panel.querySelector('[data-rating-open]').onclick = () => {
    uploadKind = 'rating';
    matchingLabel.hidden = true;
    ratingForm.elements.excel_file.accept = '.xlsx,.xls,.csv';
    ratingDialog.querySelector('h2').textContent = 'Ügyfélértékelés feltöltése';
    ratingForm.reset();
    ratingForm.elements.month.value = month.value;
    ratingStatus.textContent = '';
    ratingDialog.showModal();
  };
  ratingDialog.querySelector('[data-rating-close]').onclick = () => ratingDialog.close();
  ratingForm.onsubmit = async event => {
    event.preventDefault();
    const submit = ratingForm.querySelector('[type="submit"]');
    submit.disabled = true;
    ratingStatus.textContent = 'Feltöltés…';
    try {
      const payload = new FormData(ratingForm);
      payload.set('kind', uploadKind);
      if(uploadKind === 'finance'){
        const overrides = {};
        for(const line of matchingInput.value.split(/\r?\n/).filter(line=>line.trim())){
          const parts = line.split('=');
          if(parts.length !== 2 || !/^\d+$/.test(parts[1].trim()))throw new Error('A futáregyeztetés formátuma név=azonosító.');
          overrides[parts[0].trim()] = parts[1].trim();
        }
        payload.set('courier_overrides', JSON.stringify(overrides));
        const file = payload.get('excel_file');
        const identity = [payload.get('month'),file.name,file.size,file.lastModified,payload.get('courier_overrides')].join('/');
        if(!workbookRequests.has(identity))workbookRequests.set(identity,crypto.randomUUID());
        payload.set('request_id',workbookRequests.get(identity));
      }
      const path=uploadKind === 'finance'?'/api/hub/invoice/finance/excel':
        uploadKind === 'rating'?'/api/hub/invoice/customer-rating/excel':'/api/hub/invoice/monthly-items/excel';
      const result = await api(path,{
        method:'POST', headers:{accept:'application/json'}, body:payload,
      });
      ratingStatus.textContent = `${result.count} sor mentve (${result.month}).`;
      if(result.warnings?.length)ratingStatus.textContent += ' '+result.warnings.join(' · ');
      if(uploadKind==='finance'){
        sourceSelect.value='excel';
        month.value=result.month;
        rows=[];
      }
      if (month.value === result.month) await load();
    } catch (error) {
      ratingStatus.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  };

  function courierDifferences() {
    const differences = new Map();
    if (sourceSelect.value !== 'both') return differences;
    const grouped = new Map();
    for (const row of rows) {
      const id = String(row.courierId);
      if (!grouped.has(id)) grouped.set(id, new Map());
      grouped.get(id).set(row.source, row);
    }
    const canonical = value => JSON.stringify(value);
    const comparable = (row, column) => {
      if (column === 1) return [Number(row.completed), Number(row.total)];
      if (column === 2) {
        const totals = new Map();
        for (const type of row.types) {
          const label = String(type.label).trim().toLocaleLowerCase('hu');
          const key = /^(normal|normál|city)$/.test(label) ? 'city' :
            /^(region|regional|régió|regionális)$/.test(label) ? 'regional' :
            /^(exp|express|expressz)$/.test(label) ? 'express' : label;
          const entry = totals.get(key) || [0,0];
          entry[0] += Number(type.completed);
          entry[1] += Number(type.total);
          totals.set(key,entry);
        }
        return [...totals].sort(([a],[b]) => a.localeCompare(b));
      }
      // Source-specific descriptions and record counts do not change the payment.
      if (column === 17) return Math.round(Number(row.otherEffectHuf || 0));
      const value = sortValues[column](row);
      return value == null ? null : Math.round(Number(value));
    };
    for (const [id, sources] of grouped) {
      const apiRow = sources.get('API'), excelRow = sources.get('Excel');
      if (!apiRow || !excelRow) {
        differences.set(id, {columns:[], message:`Hiányzó ${apiRow ? 'Excel' : 'API'} elszámolás.`});
        continue;
      }
      const columns = [];
      for (let column = 1; column <= 17; column++) {
        if (canonical(comparable(apiRow,column)) !== canonical(comparable(excelRow,column))) columns.push(column);
      }
      if (columns.length) differences.set(id, {columns,
        message:'API / Excel eltérés: ' + columns.map(column => sortValues[column].label).join(', ')});
    }
    return differences;
  }

  function courierRow(row, difference) {
    const types = row.types.map(type => `<div>${esc(type.label)} · ${type.completed}/${type.total}</div>`).join('');
    const items = row.items.map(item => `<div class="c360-pair"><span>${esc(item.label)}</span><b>${amount(item.amount)}</b></div>`).join('');
    const adjustments = row.adjustments.map(item => `<div class="c360-pair"><span>${esc(adjustmentLabels.get(item.type)||item.type)} · ${esc(item.day)}${item.note ? `<small>${esc(item.note)}</small>` : ''}</span><b>${amount(item.amount)}</b></div>`).join('');
    const details = items || adjustments ? `<details><summary>Mentett tételek</summary>${items ? `<strong>Elszámolási tételek</strong>${items}` : ''}${adjustments ? `<strong>Korrekciók és bónuszok</strong>${adjustments}` : ''}</details>` : '—';
    return `<tr${difference ? ` class="financial-source-mismatch" title="${esc(difference.message)}"` : ''}><td><button type="button" class="financial-courier-link" data-financial-courier-id="${esc(row.courierId)}">${esc(row.courierName||row.courierId)}</button><small>#${esc(row.courierId)}</small>${row.source === 'Excel' && sourceSelect.value !== 'api' ? `<button type="button" class="financial-excel-cards-button" data-financial-excel-cards="${esc(row.courierId)}">Excel kártyák</button>` : ''}${difference ? `<small class="financial-mismatch-label">API / Excel eltérés</small>` : ''}</td>
      <td>${row.completed} / ${row.total}</td><td>${types||'—'}</td>
      <td>${amount(row.baseFeeHuf)}</td><td>${amount(row.vehicleUsageFeeHuf)}</td>
      <td>${amount(row.netBaseFeeHuf)}${row.unpricedCompleted ? `<small>${row.unpricedCompleted} kifutott túra ellenőrizendő</small>` : ''}</td>
      <td>${bonus(row.delayBonusHuf, row.missingDelayBonus)}</td><td>${bonus(row.complianceBonusHuf, row.missingComplianceBonus)}</td>
      <td>${amount(row.customerRatingBonusHuf)}</td>
      <td>${amount(row.tipHuf)}${row.missingTips ? `<small>${row.missingTips} túra borravalóadat nélkül</small>` : ''}</td>
      <td>${amount(row.activeAdvanceHuf ?? 0)}</td><td>${amount(row.bonus)}</td><td>${amount(row.malus)}</td>
      <td>${amount(row.atmEffectHuf)}</td><td>${amount(row.extraBonusHuf)}</td>
      <td>${amount(row.deviceFeeHuf)}</td><td>${row.finalAmountHuf == null ? 'Ellenőrizendő' : amount(row.finalAmountHuf)}</td><td>${details}</td><td>${esc(row.source)}</td></tr>`;
  }

  // Keep the real, sortable header visible while the document scrolls.
  // Its horizontal position stays coupled to the table's single scroll area.
  let headerFrame = 0;
  function updateHeaderPosition() {
    headerFrame = 0;
    for (const table of [body.closest('table'), courierBody.closest('table')]) {
      if (table.closest('.table-wrap').hidden) continue;
      const rect = table.getBoundingClientRect();
      const height = table.tHead.offsetHeight;
      const offset = Math.max(0, Math.min(-rect.top, rect.height - height));
      table.tHead.style.transform = `translateY(${offset}px)`;
    }
  }
  function scheduleHeaderPosition() {
    if (!headerFrame) headerFrame = requestAnimationFrame(updateHeaderPosition);
  }
  document.addEventListener('scroll', scheduleHeaderPosition, {passive:true, capture:true});
  window.addEventListener('resize', scheduleHeaderPosition, {passive:true});

  function render() {
    scheduleHeaderPosition();
    for (const button of panel.querySelectorAll('[data-monthly-upload], [data-financial-full-refresh]')) {
      button.hidden = sourceSelect.value === 'excel';
    }
    const query = search.value.trim().toLocaleLowerCase('hu');
    const visible = rows.filter(row =>
      (view === 'couriers' || !warehouse.value || row.warehouse === warehouse.value) &&
      (!query || `${row.courierName} ${row.courierId}`.toLocaleLowerCase('hu').includes(query)));
    if (view === 'couriers') totalCells.forEach((cell, index) => {
      if (index < 3 || index > 16) return;
      const getValue = index === 8 ? row => row.customerRatingBonusHuf : sortValues[index];
      const known = visible.filter(row => getValue(row) != null);
      const total = known.reduce((sum, row) => sum + Number(getValue(row)), 0);
      const missing = visible.length - known.length;
      if (sourceSelect.value === 'both') {
        cell.innerHTML = ['API','Excel'].map(source => {
          const selected = visible.filter(row => row.source === source);
          const priced = selected.filter(row => getValue(row) != null);
          const sum = priced.reduce((value, row) => value + Number(getValue(row)), 0);
          return `<span class="financial-total-source"><span>${source}</span><b>${esc(selected.length && !priced.length ? '—' : amount(sum))}</b></span>` +
            (selected.length > priced.length ? `<span class="financial-total-missing">${source}: ${selected.length - priced.length} hiányos</span>` : '');
        }).join('');
      } else cell.textContent = (visible.length && !known.length ? '—' : amount(total)) +
        (index === 8 ? ' bónusz' : '') + (missing ? ` · ${missing} hiányos` : '');
    });
    if (view === 'couriers' && sortColumn != null) visible.sort((a,b) => {
      const value = sortValues[sortColumn];
      const first = value(a), second = value(b);
      if (first == null || second == null) return Number(first == null) - Number(second == null);
      return sortDirection * (typeof first === 'number' ? first - second : collator.compare(first,second));
    });
    const pageSize = pageSizeSelect.value === 'all' ? Math.max(1, visible.length) : Number(pageSizeSelect.value);
    page = Math.min(page, Math.max(0, Math.ceil(visible.length/pageSize)-1));
    const pageRows = visible.slice(page*pageSize,(page+1)*pageSize);
    if (view === 'couriers') {
      const differences = courierDifferences();
      courierBody.innerHTML = pageRows.map(row => courierRow(row, differences.get(String(row.courierId)))).join('');
      for (const [index, row] of [...courierBody.rows].entries()) {
        const cells = [...row.cells];
        for (const column of differences.get(String(pageRows[index].courierId))?.columns || []) {
          cells[column].classList.add('financial-value-mismatch');
        }
        row.append(...columnOrder.map(index => cells[index]));
      }
    }
    else body.innerHTML = pageRows.map(row =>
      `<tr><td>${esc(row.day)}</td><td>${esc(row.warehouse)}</td><td><strong>${esc(row.courierName || row.courierId)}</strong>${row.courierName && row.courierId ? `<small>#${esc(row.courierId)}</small>` : ''}</td><td>${esc(row.routeId)}</td><td>${esc(row.pricingRouteType || row.routeType)}</td><td>${esc(row.vehiclePlate || '—')}</td><td>${esc(row.vehicleModel || '—')}</td><td>${esc(row.vehicleFleet || '—')}</td><td>${esc(vehicleSizes.get(row.vehicleSize) || row.vehicleSize || '—')}</td><td>${esc(row.fridgeType || '—')}</td><td>${esc(row.fridgeCapacity ?? '—')}</td><td>${amount(row.tipHuf)}</td><td>${rate(row.day, row.baseFeeHuf)}</td><td>${rate(row.day, row.vehicleUsageFeeHuf)}</td><td>${rate(row.day, row.netBaseFeeHuf)}</td><td>${bonus(row.delayBonusHuf)}</td><td>${bonus(row.complianceBonusHuf)}</td><td>${esc(row.source)}</td></tr>`).join('');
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
      excelCards.close();
      selectedMonth = month.value;
      rows = [];
      page = 0;
      render();
    }
    refresh.disabled = true;
    status.textContent = 'Betöltés…';
    try {
      const result = await api('/api/monthly-financial-overview?'+new URLSearchParams({month:month.value,view,source:sourceSelect.value}));
      if (id !== request) return;
      rows = result.rows;
      render();
      excelCards.refresh(rows, month.value);
      status.textContent = result.updatedAt
        ? 'Pénzügyi forrás frissítve '+new Date(result.updatedAt).toLocaleString('hu-HU',{timeZone:'Europe/Budapest'})
        : (rows.length?'A kiválasztott hónap mentett tételei.':'Ehhez a hónaphoz még nincs mentett adat.');
      const bonusUpdatedAt = rows.reduce((latest, row) =>
        row.bonusUpdatedAt && row.bonusUpdatedAt > latest ? row.bonusUpdatedAt : latest, '');
      if (bonusUpdatedAt) status.textContent += ' · Körbónusz/malusz módosítva ' +
        new Date(bonusUpdatedAt).toLocaleString('hu-HU',{timeZone:'Europe/Budapest'});
      if(result.excelSessionId)status.textContent += ' · Hub Excel session '+result.excelSessionId+' · '+result.excelFileName;
      if(result.warnings?.length)status.textContent += ' · '+result.warnings.join(' · ');
    } catch (error) {
      if (id === request) {
        status.textContent = error.message;
        if (!rows.length) panel.querySelector('[data-financial-count]').textContent = '';
      }
    } finally {
      if (id === request) refresh.disabled = false;
    }
  }

  courierBody.addEventListener('click', event => {
    const cardsButton = event.target.closest('[data-financial-excel-cards]');
    if (cardsButton) {
      excelCards.open(rows.find(row => row.source === 'Excel' && String(row.courierId) === cardsButton.dataset.financialExcelCards), month.value);
      return;
    }
    const button = event.target.closest('[data-financial-courier-id]');
    if (button) openCourier360(button.dataset.financialCourierId, {
      month:month.value, tab:'finance', backLabel:'Vissza a havi pénzügyi összesítőhöz',
    });
  });
  function updateSourceLabels() {
    const label = month.value >= '2026-11' ? 'Cím alapú bónusz' : 'Szerződésen kívüli bónusz';
    const button = panel.querySelector('[data-monthly-upload="extra-bonus"]');
    button.textContent = label + ' feltöltése';
    const index = 14;
    sortValues[index].label = label;
    headers[index].querySelector('button').textContent = label +
      (sortColumn === index ? (sortDirection === 1 ? ' ↑' : ' ↓') : '');
  }
  month.onchange = () => { updateSourceLabels(); load(); };
  sourceSelect.onchange = () => { excelCards.close(); rows = []; page = 0; render(); load(); };
  refresh.onclick = load;
  let refreshJob = null;
  let refreshPoll = null;
  const fullRefresh = panel.querySelector('[data-financial-full-refresh]');
  async function checkRefresh() {
    const job = refreshJob;
    if (!job) return;
    try {
      const result = await api('/api/monthly-financial-refresh?' + new URLSearchParams(job));
      if (refreshJob !== job) return;
      if (result.status === 'completed') {
        refreshJob = null;
        fullRefresh.disabled = false;
        if (result.conclusion === 'success') {
          if (month.value === job.month) await load();
          status.textContent = 'A teljes forrásfrissítés elkészült.';
        } else status.textContent = 'A forrásfrissítés hibával zárult. A mentett adatok újraolvashatók a Frissítés gombbal.';
      } else {
        status.textContent = 'Forrásadatok frissítése folyamatban…';
        refreshPoll = setTimeout(checkRefresh, 15000);
      }
    } catch (error) {
      status.textContent = error.message + ' Az állapotellenőrzés újraindul.';
      refreshPoll = setTimeout(checkRefresh, 15000);
    }
  }
  fullRefresh.onclick = async () => {
    fullRefresh.disabled = true;
    status.textContent = 'Teljes forrásfrissítés indítása…';
    try {
      const targetMonth = month.value;
      const result = await api('/api/monthly-financial-refresh?' + new URLSearchParams({month:targetMonth}), {method:'POST'});
      refreshJob = {month:targetMonth,requestId:result.requestId};
      checkRefresh();
    } catch (error) {
      fullRefresh.disabled = false;
      status.textContent = error.message;
    }
  };
  warehouse.onchange = search.oninput = pageSizeSelect.onchange = () => { page = 0; render(); };
  previous.onclick = () => { page--; render(); };
  next.onclick = () => { page++; render(); };
  for (const button of viewButtons) button.onclick = () => {
    if (view === button.dataset.financialView) return;
    excelCards.close();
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
    updateSourceLabels();
    return load();
  };
  open.clear = () => {
    request++;
    selectedMonth = '';
    rows = [];
    page = 0;
    refresh.disabled = false;
    status.textContent = '';
    ratingDialog.close();
    closeParameters();
    excelCards.close();
    clearTimeout(refreshPoll);
    refreshJob = null;
    fullRefresh.disabled = false;
    body.replaceChildren();
    courierBody.replaceChildren();
    render();
  };
  return open;
}
