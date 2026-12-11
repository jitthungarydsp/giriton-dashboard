function createFinanceParameters(button, {api, esc, onSave}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'c360-profile-dialog finance-parameters-dialog';
  dialog.innerHTML = `<header><h2>Paraméterértékek 2.0</h2><button type="button" class="c360-button" data-close>Bezárás</button></header>
    <p>A módosítások a közös adatbázistáblákba mentődnek. Az érvényességi dátum dönti el, mely elszámolásokra vonatkoznak.</p>
    <button type="button" class="c360-button" data-sync-vehicles>Összes autó felvétele / autótörzs szinkronizálása</button><label>Rendszám keresése <input type="search" data-plate-search></label><label>Szabálycsoport <select data-table></select></label>
    <p role="status"></p><div class="table-wrap"><table class="attendance-table"><thead><tr><th>Szabály</th><th>Érvényesség</th><th>Összeg</th><th></th></tr></thead><tbody></tbody></table></div>
    <form hidden><h3>Szabály szerkesztése</h3><div data-fields></div><button class="c360-button" type="submit">Mentés a közös paramétertáblába</button></form>`;
  document.body.append(dialog);
  dialog.querySelector('[data-close]').onclick = () => dialog.close();
  const select = dialog.querySelector('[data-table]');
  const body = dialog.querySelector('tbody');
  const status = dialog.querySelector('[role="status"]');
  const form = dialog.querySelector('form');
  const fields = dialog.querySelector('[data-fields]');
  const labels = {
    base_amount_huf:'Alapdíj lojalitás nélkül (Ft)',vehicle_fee_huf:'Autóhasználati díj (Ft)',
    courier_amount_huf:'Futár összege (Ft)',company_amount_huf:'Vállalkozói összeg (Ft)',
    valid_from:'Érvényes ettől',valid_to:'Érvényes eddig',priority:'Prioritás',is_active:'Aktív',note:'Megjegyzés',
    threshold_min:'Mutató alsó határa',threshold_max:'Mutató felső határa',
    threshold_min_inclusive:'Alsó határ beleértendő',threshold_max_inclusive:'Felső határ beleértendő',
    rating_min_percent:'Értékelés alsó határa',rating_max_percent:'Értékelés felső határa',
  };
  const names = {normal:'City',regional:'Régió',express:'Expressz',any:'Minden',highlighted:'Kiemelt nap',
    kifli:'Kiflis autó',l1_passive:'L1 passzív',l2_passive:'L2 passzív',
    l2_active_small:'Saját flottás aktív, 1000 l alatt',l2_active_large:'Saját flottás aktív, legalább 1000 l'};
  const search=dialog.querySelector("[data-plate-search]");
  let tables = [], selected = null, saving = false;
  function render() {
    form.hidden = true;
    const table = tables.find(table => table.key === select.value);
    const hasPlates=(table?.rows||[]).some(row=>row.vehicle_plate);
    body.innerHTML = (table?.rows || []).map((row, index) => {
      if(table.key==='vehicle'&&((hasPlates&&!row.vehicle_plate)||search.value&&!String(row.vehicle_plate||'').includes(search.value.toUpperCase().replace(/[^A-Z0-9]/g,''))))return '';
      const description = [row.vehicle_plate,row.vehicle_band,row.route_type,row.day_type,row.level_code,row.fee_name].filter(Boolean).map(value=>names[value]||value).join(' · ');
      const amount = row.base_amount_huf != null ? row.base_amount_huf + ' Ft alap / ' + row.vehicle_fee_huf + ' Ft autó / ' + (row.base_amount_huf-row.vehicle_fee_huf) + ' Ft marad' : (row.courier_amount_huf != null ? row.courier_amount_huf + ' Ft' : '—');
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
    try { await load(); } catch(error) { status.textContent=error.message; }
  };
  select.onchange=()=>load().catch(error=>{status.textContent=error.message;});
  search.oninput=render;
  dialog.querySelector('[data-sync-vehicles]').onclick=async event=>{
    const button=event.currentTarget;button.disabled=true;
    try{const result=await api('/api/hub/invoice/parameters/vehicles/sync',{method:'POST'});tables=[];await load(true);status.textContent=result.added+' új autó / túratípus beállítás felvéve.';}catch(error){status.textContent=error.message;}finally{button.disabled=false;}
  };
  body.onclick=event=>{
    if(saving) return;
    const edit=event.target.closest('[data-edit]');
    if(!edit)return;
    const table=tables.find(table=>table.key===select.value);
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
