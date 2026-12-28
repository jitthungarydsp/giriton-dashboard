function createFinanceParameters(button, {api, esc, onSave}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'c360-profile-dialog finance-parameters-dialog';
  dialog.setAttribute('aria-labelledby', 'finance-parameters-title');
  dialog.innerHTML = `<header class="fp-header"><div class="fp-title"><span class="fp-icon" aria-hidden="true">▱</span><div><h2 id="finance-parameters-title">Paraméterértékek 2.0</h2><p>Elszámolási szabályok és díjak kezelése</p></div></div><button type="button" class="fp-close" data-close aria-label="Bezárás">×</button></header>
    <p class="fp-description">A módosítások a közös adatbázisba mentődnek. Az érvényességi dátum dönti el, mely elszámolásokra vonatkoznak.</p>
    <div class="fp-top"><section class="fp-card"><h3><span class="fp-small-icon" aria-hidden="true">♙</span>EFO napi bejelentési díj</h3><form data-efo-parameter><label>Érvényes ettől<input type="date" name="validFrom" required></label><label>Napi díj (Ft)<input type="number" name="amount" min="0" step="1" required></label><button type="submit" class="c360-button fp-primary">Díj mentése</button><p role="status" data-efo-status></p></form></section>
    <section class="fp-card"><h3><span class="fp-small-icon" aria-hidden="true">▦</span>Lojalitás · előfoglalások</h3><form data-loyalty-upload><label>Hónap<input name="month" type="month" required></label><label>Excel fájl (előfoglalások)<input name="excel_file" type="file" accept=".xlsx" required></label><button class="c360-button fp-primary" type="submit">Feltöltés</button><p data-loyalty-status role="status"></p></form><p class="fp-help">Az Excel I oszlopának nettó előfoglalási értékét menti; az azonosító nélküli futárokat kihagyja.</p></section></div>
    <section class="fp-card fp-rules"><h3><span class="fp-small-icon" aria-hidden="true">▱</span><span data-rules-title>Rendszámonkénti alapdíjak</span></h3><div class="fp-controls"><label>Rendszám keresése<input type="search" data-plate-search placeholder="Rendszám keresése"></label><label>Szabálycsoport<select data-table></select></label><button type="button" class="c360-button fp-sync" data-sync-vehicles>⟳ &nbsp; Autótörzs szinkronizálása</button></div><div class="table-wrap"><table class="attendance-table"><thead><tr><th>Szabály</th><th>Érvényesség</th><th>Összeg</th><th></th></tr></thead><tbody></tbody></table></div>
    <form hidden class="fp-edit"><h3>Szabály szerkesztése</h3><div data-fields></div><button class="c360-button fp-primary" type="submit">Mentés a közös paramétertáblába</button></form></section><p role="status" class="fp-status"></p>`;
  document.body.append(dialog);
  dialog.querySelector('[data-close]').onclick = () => dialog.close();
  const select = dialog.querySelector('[data-table]');
  const body = dialog.querySelector('tbody');
  const status = dialog.querySelector(':scope > p[role="status"]');
  const form = dialog.querySelector('form[hidden]');
  const efoForm=dialog.querySelector('[data-efo-parameter]'),efoStatus=dialog.querySelector('[data-efo-status]');
  async function loadEfo(){try{const data=await api('/api/hub-efo-daily-parameter');const row=data.items?.[0];if(row){efoForm.elements.validFrom.value=row.valid_from;efoForm.elements.amount.value=row.amount_huf;}efoStatus.textContent=row?'A legutóbbi érvényességi dátum szerinti díj.':'Nincs beállított díj.';}catch(error){efoStatus.textContent=error.message;}}
  efoForm.onsubmit=async event=>{event.preventDefault();const button=efoForm.querySelector('button');button.disabled=true;try{await api('/api/hub-efo-daily-parameter',{method:'POST',body:JSON.stringify({validFrom:efoForm.elements.validFrom.value,amount:efoForm.elements.amount.valueAsNumber})});efoStatus.textContent='Napi díj mentve.';}catch(error){efoStatus.textContent=error.message;}finally{button.disabled=false;}};
  const loyaltyForm = dialog.querySelector('[data-loyalty-upload]');
  loyaltyForm.onsubmit = async event => {
    event.preventDefault();
    const output = dialog.querySelector('[data-loyalty-status]');
    const submit = loyaltyForm.querySelector('button');
    submit.disabled = true;
    output.textContent = 'Feltöltés folyamatban…';
    try {
      const result = await api('/api/hub/invoice/loyalty-bookings/excel', {method:'POST', body:new FormData(loyaltyForm)});
      output.textContent = `${result.imported} futár előfoglalása mentve, ${result.skipped} azonosító nélkül kihagyva.`;
    } catch (error) { output.textContent = error.message; }
    finally { submit.disabled = false; }
  };
  const fields = dialog.querySelector('[data-fields]');
  const labels = {
    base_amount_huf:'Alapdíj lojalitás nélkül (Ft)',vehicle_fee_huf:'Autóhasználati díj (Ft)',
    courier_amount_huf:'Futár összege (Ft)',company_amount_huf:'Vállalkozói összeg (Ft)',
    valid_from:'Érvényes ettől',valid_to:'Érvényes eddig',priority:'Prioritás',is_active:'Aktív',note:'Megjegyzés',
    threshold_min:'Mutató alsó határa',threshold_max:'Mutató felső határa',
    threshold_min_inclusive:'Alsó határ beleértendő',threshold_max_inclusive:'Felső határ beleértendő',
    rating_min_percent:'Értékelés alsó határa',rating_max_percent:'Értékelés felső határa',
    loyalty_months_required:'Szükséges teljes hónapok',previous_normal_routes_min:'Havi előfoglalások minimuma',
    bonus_amount_huf:'Bónusz (Ft / kör)',require_advance_booking:'Előfoglalás szükséges',
    require_active_relationship:'Aktív jogviszony szükséges',
  };
  const names = {normal:'City',regional:'Régió',express:'Expressz',any:'Minden',highlighted:'Kiemelt nap',
    kifli:'Kiflis autó',l1_passive:'L1 passzív',l2_passive:'L2 passzív',
    l2_active_small:'Saját flottás aktív, 1000 l alatt',l2_active_large:'Saját flottás aktív, legalább 1000 l'};
  const search=dialog.querySelector("[data-plate-search]");
  let tables = [], selected = null, saving = false;
  let vehicleSort = {field:'plate',direction:1};
  const routeTypes = ['normal', 'regional', 'express'];
  const normalizePlate = value => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const forints = value => Number(value).toLocaleString('hu-HU') + ' Ft';
  const carDialog = document.createElement('dialog');
  carDialog.className = 'c360-profile-dialog finance-parameters-dialog vehicle-rate-dialog';
  carDialog.setAttribute('aria-labelledby', 'vehicle-rate-title');
  carDialog.innerHTML = `<header><h2 id="vehicle-rate-title"></h2><button type="button" class="c360-button" data-vehicle-close>Bezárás</button></header>
    <form>
      <div class="vehicle-rate-fields">
        <label>Érvényes ettől <select name="version"></select></label>
        <label>Autóosztály <select name="vehicle_class" required><option value="">Válassz</option><option>L1</option><option>L2</option></select></label>
        <label>Hűtőtípus <select name="fridge_type" required><option value="">Válassz</option><option value="active">Aktív</option><option value="passive">Passzív</option></select></label>
        <label>Hűtőméret (l) <input name="fridge_capacity_l" type="number" min="0.01" max="9999999.99" step="0.01"></label>
      </div>
      <div class="table-wrap"><table class="attendance-table"><thead><tr><th>Túratípus</th><th>Alapdíj (Ft)</th><th>Autóhasználati díj (Ft)</th><th>Futárnál marad</th><th>Érvényes eddig</th><th>Díjsor aktív</th></tr></thead><tbody></tbody></table></div>
      <p role="status"></p><button class="c360-button" type="submit">Autó mentése</button>
    </form>`;
  document.body.append(carDialog);
  const carForm = carDialog.querySelector('form');
  const carStatus = carDialog.querySelector('[role="status"]');
  const closeCar = carDialog.querySelector('[data-vehicle-close]');
  let car = null;
  let carSaving = false;
  closeCar.onclick = () => carDialog.close();
  carDialog.addEventListener('cancel', event => { if (carSaving) event.preventDefault(); });
  carDialog.addEventListener('close', () => { car = null; });

  function plates(rows) {
    const groups = new Map();
    for (const row of rows) {
      const plate = normalizePlate(row.vehicle_plate);
      if (!plate) continue;
      if (!groups.has(plate)) groups.set(plate, []);
      groups.get(plate).push(row);
    }
    return groups;
  }

  function paintRemaining(row) {
    const base = row.querySelector('[name="base_amount_huf"]');
    const fee = row.querySelector('[name="vehicle_fee_huf"]');
    const active = row.querySelector('[name="is_active"]').checked;
    base.required = fee.required = active;
    const complete = base.value !== '' && fee.value !== '';
    const remaining = base.valueAsNumber - fee.valueAsNumber;
    fee.setCustomValidity(complete && remaining < 0 ? 'Az autóhasználati díj legfeljebb az alapdíj lehet.' : '');
    row.querySelector('output').value = complete && Number.isFinite(remaining) ? forints(remaining) : '—';
  }

  function renderVehicleVersion() {
    const version = carForm.elements.version.value;
    car.versionRows = new Map(car.rows.filter(row => row.valid_from === version).map(row => [row.route_type, row]));
    const rows = [...car.versionRows.values()];
    const saved = name => rows.find(row => row[name] != null)?.[name];
    const band = rows.find(row => row.vehicle_band)?.vehicle_band || '';
    carForm.elements.vehicle_class.value = saved('vehicle_class') || car.inventory?.vehicle_class || (/^l[12]/.test(band) ? band.slice(0, 2).toUpperCase() : '');
    carForm.elements.fridge_type.value = saved('fridge_type') || car.inventory?.fridge_type || (band.includes('passive') ? 'passive' : band.includes('active') ? 'active' : '');
    carForm.elements.fridge_capacity_l.value = saved('fridge_capacity_l') ?? car.inventory?.fridge_capacity_l ?? '';
    carForm.querySelector('tbody').innerHTML = routeTypes.map(type => {
      const row = car.versionRows.get(type);
      return `<tr data-route-rate="${type}"><th scope="row">${names[type]}</th>
        <td><input aria-label="${names[type]} alapdíj" name="base_amount_huf" type="number" min="0" max="2147483647" step="1" value="${esc(row?.base_amount_huf??'')}"></td>
        <td><input aria-label="${names[type]} autóhasználati díj" name="vehicle_fee_huf" type="number" min="0" max="2147483647" step="1" value="${esc(row?.vehicle_fee_huf??'')}"></td>
        <td><output>—</output></td>
        <td><input aria-label="${names[type]} érvényes eddig" name="valid_to" type="date" min="${esc(version)}" value="${esc(row?.valid_to??'')}"></td>
        <td><input aria-label="${names[type]} díjsor aktív" name="is_active" type="checkbox" ${row?.is_active?'checked':''}></td></tr>`;
    }).join('');
    carForm.querySelectorAll('[data-route-rate]').forEach(paintRemaining);
  }

  async function openVehicle(plate, rows) {
    const editing = {plate, rows};
    car = editing;
    carStatus.textContent = '';
    carDialog.querySelector('h2').textContent = plate + ' · Autó és túradíjak';
    const versions = [...new Set(rows.map(row => row.valid_from))].sort().reverse();
    carForm.elements.version.replaceChildren(...versions.map(version => new Option(version, version)));
    renderVehicleVersion();
    carDialog.showModal();
    try {
      const inventory = await api('/api/hub/invoice/parameters?' + new URLSearchParams({plate}));
      if (car !== editing || !carDialog.open) return;
      car.inventory = inventory;
      for (const name of ['vehicle_class', 'fridge_type', 'fridge_capacity_l']) {
        const input = carForm.elements[name];
        if (!input.value && document.activeElement !== input && inventory[name] != null) input.value = inventory[name];
      }
    } catch (error) {
      if (car === editing) carStatus.textContent = 'Az autótörzs adatai nem tölthetők be. ' + error.message;
    }
  }

  carForm.elements.version.onchange = renderVehicleVersion;
  carForm.oninput = event => {
    const row = event.target.closest('[data-route-rate]');
    if (row) paintRemaining(row);
  };
  carForm.onsubmit = async event => {
    event.preventDefault();
    if (!car || carSaving) return;
    const submit = carForm.querySelector('[type="submit"]');
    const input = carForm.elements;
    const rates = [...carForm.querySelectorAll('[data-route-rate]')].map(row => {
      const type = row.dataset.routeRate;
      const field = name => row.querySelector(`[name="${name}"]`);
      const number = name => field(name).value === '' ? null : field(name).valueAsNumber;
      return {route_type: type, expected_updated_at: car.versionRows.get(type)?.updated_at ?? null,
        base_amount_huf: number('base_amount_huf'), vehicle_fee_huf: number('vehicle_fee_huf'),
        valid_to: field('valid_to').value || null, is_active: field('is_active').checked};
    });
    const data = {vehicle_plate: car.plate, valid_from: input.version.value,
      vehicle_class: input.vehicle_class.value, fridge_type: input.fridge_type.value,
      fridge_capacity_l: input.fridge_capacity_l.value === '' ? null : input.fridge_capacity_l.valueAsNumber, rates};
    carSaving = closeCar.disabled = submit.disabled = true;
    carStatus.textContent = 'Autó mentése…';
    try {
      await api('/api/hub/invoice/parameters/vehicles', {method:'POST', body:JSON.stringify(data)});
      carDialog.close();
      tables = [];
      await load(true);
      status.textContent = 'Az autó díjai mentve. A nézet újraszámolódik.';
      await onSave();
    } catch (error) {
      (carDialog.open ? carStatus : status).textContent = error.message;
    } finally {
      carSaving = closeCar.disabled = submit.disabled = false;
    }
  };

  function render() {
    form.hidden = true;
    const table = tables.find(table => table.key === select.value);
    const cars = table?.key === 'vehicle' ? plates(table.rows || []) : new Map();
    const header=dialog.querySelector('thead tr');
    if (table?.key === 'vehicle') {
      const sortHeader=(field,label)=>`<th scope="col"${vehicleSort.field===field?` aria-sort="${vehicleSort.direction===1?'ascending':'descending'}"`:''}><button type="button" class="c360-button" data-vehicle-sort="${field}">${label}${vehicleSort.field===field?(vehicleSort.direction===1?' ↑':' ↓'):''}</button></th>`;
      header.innerHTML=sortHeader('plate','Rendszám')+sortHeader('valid_from','Érvényes ettől')+sortHeader('normal','City')+sortHeader('regional','Régió')+sortHeader('express','Expressz')+'<th scope="col">Művelet</th>';
      const filter = normalizePlate(search.value);
      const vehicles=[...cars].filter(([plate]) => plate.includes(filter)).map(([plate,rows])=>{
        const latest = rows.reduce((value, row) => row.valid_from > value ? row.valid_from : value, '');
        const latestRows = rows.filter(row => row.valid_from === latest);
        const amounts=Object.fromEntries(routeTypes.map(type => {
          const rate = latestRows.find(row => row.route_type === type && row.is_active);
          return [type,rate?.base_amount_huf == null ? null : Number(rate.base_amount_huf)];
        }));
        const configurations = [...new Set(rows.map(row => row.valid_from))].length;
        return {plate,latest,amounts,configurations};
      });
      vehicles.sort((a,b)=>{
        const field=vehicleSort.field,va=field==='plate'?a.plate:field==='valid_from'?a.latest:a.amounts[field],vb=field==='plate'?b.plate:field==='valid_from'?b.latest:b.amounts[field];
        if(va==null||vb==null)return va==null&&vb==null?a.plate.localeCompare(b.plate,'hu'):va==null?1:-1;
        return (typeof va==='number'?va-vb:String(va).localeCompare(String(vb),'hu'))*vehicleSort.direction||a.plate.localeCompare(b.plate,'hu');
      });
      body.innerHTML=vehicles.map(({plate,latest,amounts,configurations})=>`<tr><td><strong>${esc(plate)}</strong></td><td>${esc(latest)}${configurations>1?' · '+configurations+' verzió':''}</td>${routeTypes.map(type=>`<td>${amounts[type]==null?'—':esc(forints(amounts[type]))}</td>`).join('')}<td><button class="c360-button" type="button" data-edit-vehicle="${esc(plate)}">Szerkesztés</button></td></tr>`).join('');
      return;
    }
    header.innerHTML='<th>Szabály</th><th>Érvényesség</th><th>Összeg</th><th></th>';
    body.innerHTML = (table?.rows || []).map((row, index) => {
      if(table.key==='vehicle'&&(search.value && !normalizePlate(row.vehicle_plate).includes(normalizePlate(search.value))))return '';
      const description = table.key==='loyalty' ? `Legalább ${row.previous_normal_routes_min} havi előfoglalás · ${row.loyalty_months_required} teljes hónap` : [row.vehicle_plate,row.vehicle_band,row.route_type,row.day_type,row.level_code,row.fee_name].filter(Boolean).map(value=>names[value]||value).join(' · ');
      const amount = row.base_amount_huf != null ? row.base_amount_huf + ' Ft alap / ' + row.vehicle_fee_huf + ' Ft autó / ' + (row.base_amount_huf-row.vehicle_fee_huf) + ' Ft marad' : (row.bonus_amount_huf != null ? row.bonus_amount_huf + ' Ft / kör' : row.courier_amount_huf != null ? row.courier_amount_huf + ' Ft' : '—');
      return `<tr><td>${esc(description)}${row.is_active?'':' · Inaktív'}</td><td>${esc(row.valid_from)} – ${esc(row.valid_to||'folyamatos')}</td><td>${esc(amount)}</td><td><button class="c360-button" type="button" data-edit="${index}">Szerkesztés</button></td></tr>`;
    }).join('');
  }
  let loadSequence=0;
  async function load(force=false) {
    const value = select.value||'vehicle',sequence=++loadSequence;
    const cached=tables.find(table=>table.key===value);
    if(!force&&cached?.rows&&Date.now()-cached.loadedAt<30000){render();status.textContent='';return;}
    status.textContent = 'Paraméterek betöltése…';
    body.innerHTML='';form.hidden=true;
    const result = await api('/api/hub/invoice/parameters?'+new URLSearchParams({table:value}));
    if(sequence!==loadSequence)return;
    tables = result.tables.map(table=>table.rows?{...table,loadedAt:Date.now()}:{...table,...tables.find(item=>item.key===table.key)});
    select.replaceChildren(...tables.map(table=>new Option(table.label,table.key)));
    if (tables.some(table=>table.key===value)) select.value=value;
    render();
    status.textContent = '';
  }
  button.onclick = async () => {
    dialog.showModal();
    await loadEfo();
    try { await load(); } catch(error) { status.textContent=error.message; }
  };
  select.onchange=()=>load().catch(error=>{status.textContent=error.message;});
  search.oninput=render;
  dialog.querySelector('thead').onclick=event=>{
    const button=event.target.closest('[data-vehicle-sort]');if(!button)return;
    const field=button.dataset.vehicleSort;
    vehicleSort={field,direction:vehicleSort.field===field?-vehicleSort.direction:1};
    render();dialog.querySelector(`[data-vehicle-sort="${field}"]`)?.focus();
  };
  dialog.querySelector('[data-sync-vehicles]').onclick=async event=>{
    const button=event.currentTarget;button.disabled=true;
    try{const result=await api('/api/hub/invoice/parameters/vehicles/sync',{method:'POST'});tables=[];await load(true);status.textContent=result.added+' új autó / túratípus beállítás felvéve.';}catch(error){status.textContent=error.message;}finally{button.disabled=false;}
  };
  body.onclick=event=>{
    if(saving) return;
    const table=tables.find(table=>table.key===select.value);
    const vehicle=event.target.closest('[data-edit-vehicle]');
    if(vehicle&&table?.key==='vehicle'){
      const plate=vehicle.dataset.editVehicle;
      openVehicle(plate,plates(table.rows).get(plate));
      return;
    }
    const edit=event.target.closest('[data-edit]');
    if(!edit)return;
    selected={table:table.key,row:table.rows[Number(edit.dataset.edit)]};
    fields.replaceChildren();
    for(const [key,labelText] of Object.entries(labels)){
      if(!(key in selected.row))continue;
      const label=document.createElement('label');
      label.textContent=labelText+' ';
      const input=document.createElement('input');
      input.name=key;
      input.type=typeof selected.row[key]==='boolean'?'checkbox':key.startsWith('valid_')?'date':key==='note'?'text':'number';
      if(input.type==='checkbox')input.checked=selected.row[key];
      else input.value=selected.row[key]??'';
      if(input.type==='number')input.step=key.includes('amount')||key==='priority'||key==='vehicle_fee_huf'?'1':'any';
      label.append(input);
      fields.append(label);
    }
    form.hidden=false;
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    if(saving||!selected)return;
    saving=true;
    const submit=form.querySelector('[type="submit"]');
    submit.disabled=true;
    try{
      const values={};
      for(const input of fields.querySelectorAll('input')){
        values[input.name]=input.type==='checkbox'?input.checked:input.type==='number'?(input.value===''?null:Number(input.value)):input.value||null;
      }
      await api('/api/hub/invoice/parameters',{method:'POST',body:JSON.stringify({
        table:selected.table,id:selected.row.id,expected_updated_at:selected.row.updated_at,values,
      })});
      tables=[];await load(true);
      status.textContent='A közös paraméter mentve. A nézet újraszámolódik.';
      await onSave();
    }catch(error){status.textContent=error.message;}
    finally{saving=false;submit.disabled=false;}
  };
  return () => dialog.close();
}
