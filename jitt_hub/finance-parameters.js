function createFinanceParameters(button, {api, esc, onSave}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'c360-profile-dialog finance-parameters-dialog';
  dialog.innerHTML = `<header><h2>Paraméterértékek 2.0</h2><button type="button" class="c360-button" data-close>Bezárás</button></header>
    <p>A módosítások a közös adatbázistáblákba mentődnek. Az érvényességi dátum dönti el, mely elszámolásokra vonatkoznak.</p>
    <button type="button" class="c360-button" data-sync-vehicles>Összes autó felvétele / autótörzs szinkronizálása</button><label>Rendszám keresése <input type="search" data-plate-search></label><label>Szabálycsoport <select data-table></select></label>
    <div class="parameter-batch-actions"><button type="button" class="c360-button" data-save-all disabled>Módosítások mentése és újraszámítás</button><span data-change-count></span></div><p role="status"></p><p role="status" data-recalculation-status></p><div class="table-wrap"><table class="attendance-table"><thead><tr><th>Szabály</th><th>Érvényesség</th><th>Összeg</th><th></th></tr></thead><tbody></tbody></table></div>
    <form hidden><h3>Szabály szerkesztése</h3><div data-fields></div><button class="c360-button" type="submit">Változtatás felvétele</button></form>`;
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
  let tables = [], selected = null, saving = false,requestId=null,pollTimer=null,jobId=null;
  const changes=new Map(),saved=new Set(),saveAll=dialog.querySelector('[data-save-all]');
  const rowKey=(table,id)=>table+':'+id;
  function updateCount(){saveAll.disabled=saving||!changes.size;dialog.querySelector('[data-change-count]').textContent=changes.size?changes.size+' módosított sor':'';}
  function stage(){
    if(!selected||saving)return;
    const values={};for(const input of fields.querySelectorAll('input'))values[input.name]=input.type==='checkbox'?input.checked:input.type==='number'?(input.value===''?null:Number(input.value)):input.value||null;
    const modified=Object.fromEntries(Object.entries(values).filter(([key,value])=>(selected.row[key]??null)!==value));
    const key=rowKey(selected.table,selected.row.id);
    if(Object.keys(modified).length)changes.set(key,{table:selected.table,id:selected.row.id,expected_updated_at:selected.row.updated_at,values:modified});else changes.delete(key);
    requestId=null;updateCount();renderRows();
  }
  async function poll(){
    clearTimeout(pollTimer);if(!jobId)return;
    const output=dialog.querySelector('[data-recalculation-status]');
    try{const result=await api('/api/hub/invoice/parameters/recalculation?'+new URLSearchParams({id:jobId}));
      if(result.session_status==='done'&&result.hub_status==='done'){output.textContent='✓ Újraszámítás kész: Hub, publikált PWA-snapshotok és DevTest importszámítások.';await onSave();return;}
      if(result.session_status==='error'||result.hub_status==='error'){output.textContent='Az újraszámítás még nem teljes: '+(result.session_error||result.hub_error)+'. A rendszer újrapróbálja.';}else output.textContent='Újraszámítás folyamatban… Hub/PWA: '+result.hub_status+' · importszámítások: '+result.session_status;
      if(dialog.open)await api('/api/hub/invoice/parameters/recalculation?'+new URLSearchParams({id:jobId}),{method:'POST',body:'{}'});
    }catch(error){output.textContent='A paraméterek mentve, az újraszámítás állapota nem tölthető be: '+error.message;}
    if(dialog.open)pollTimer=setTimeout(poll,10000);
  }
  dialog.addEventListener('close',()=>clearTimeout(pollTimer));
  fields.addEventListener('input',stage);fields.addEventListener('change',stage);
  function render() {form.hidden=true;renderRows();}
  function renderRows() {
    const table = tables.find(table => table.key === select.value);
    const hasPlates=(table?.rows||[]).some(row=>row.vehicle_plate);
    body.innerHTML = (table?.rows || []).map((original, index) => {
      const key=rowKey(table.key,original.id),change=changes.get(key),row={...original,...change?.values};
      if(table.key==='vehicle'&&((hasPlates&&!row.vehicle_plate)||search.value&&!String(row.vehicle_plate||'').includes(search.value.toUpperCase().replace(/[^A-Z0-9]/g,''))))return '';
      const description = [row.vehicle_plate,row.vehicle_band,row.route_type,row.day_type,row.level_code,row.fee_name].filter(Boolean).map(value=>names[value]||value).join(' · ');
      const amount = row.base_amount_huf != null ? row.base_amount_huf + ' Ft alap / ' + row.vehicle_fee_huf + ' Ft autó / ' + (row.base_amount_huf-row.vehicle_fee_huf) + ' Ft marad' : (row.courier_amount_huf != null ? row.courier_amount_huf + ' Ft' : '—');
      return `<tr><td>${change||saved.has(key)?`<span class="parameter-change-check" title="${change?'Módosítva – még nincs mentve':'Mentve'}">✓</span> `:''}${esc(description)}${row.is_active?'':' · Inaktív'}</td><td>${esc(row.valid_from)} – ${esc(row.valid_to||'folyamatos')}</td><td>${esc(amount)}</td><td><button class="c360-button" type="button" data-edit="${index}">Szerkesztés</button></td></tr>`;
    }).join('');
  }
  let loadSequence=0;
  async function load(force=false) {
    const value = select.value||'vehicle',sequence=++loadSequence;
    const cached=tables.find(table=>table.key===value);
    if(!force&&cached?.rows&&Date.now()-cached.loadedAt<30000){render();status.textContent='';return;}
    status.textContent = 'Paraméterek betöltése…';
    body.innerHTML='';form.hidden=true;
    const result = await api('/api/hub/invoice/parameters?'+new URLSearchParams({table:value,offset:0}));
    if(sequence!==loadSequence)return;
    tables = result.tables.map(table=>table.rows?{...table,loadedAt:Date.now(),offset:table.rows.length,hasMore:table.rows.length===300}:{...table,...tables.find(item=>item.key===table.key)});
    select.replaceChildren(...tables.map(table=>new Option(table.label,table.key)));
    if (tables.some(table=>table.key===value)) select.value=value;
    render();
    status.textContent = '';
  }
  async function loadMore(){
    const table=tables.find(item=>item.key===select.value);if(!table?.hasMore||saving)return;
    status.textContent='További szabályok betöltése…';
    const result=await api('/api/hub/invoice/parameters?'+new URLSearchParams({table:table.key,offset:table.offset}));
    const page=result.tables.find(item=>item.key===table.key)?.rows||[];
    table.rows.push(...page);table.offset+=page.length;table.hasMore=page.length===300;renderRows();
    status.textContent=table.hasMore?'További 300 sor betöltve.':'Minden szabály betöltve.';
  }
  button.onclick = async () => {
    dialog.showModal();if(jobId)poll();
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
    const edited={...selected.row,...changes.get(rowKey(selected.table,selected.row.id))?.values};
    fields.replaceChildren();
    for(const [key,labelText] of Object.entries(labels)){
      if(!(key in edited))continue;
      const label=document.createElement('label');
      label.textContent=labelText+' ';
      const input=document.createElement('input');
      input.name=key;
      input.type=typeof edited[key]==='boolean'?'checkbox':key.startsWith('valid_')?'date':key==='note'?'text':'number';
      if(input.type==='checkbox')input.checked=edited[key];
      else input.value=edited[key]??'';
      if(input.type==='number')input.step=key.includes('amount')||key==='priority'||key==='vehicle_fee_huf'?'1':'any';
      label.append(input);
      fields.append(label);
    }
    form.hidden=false;
  };
  form.onsubmit=event=>{event.preventDefault();if(!form.reportValidity())return;stage();form.hidden=true;status.textContent='Változtatás felvéve. További sorokat is módosíthatsz, majd mentsd együtt.';};
  saveAll.onclick=async()=>{
    if(saving||!changes.size)return;
    if(!form.hidden&&!form.reportValidity())return;
    saving=true;updateCount();select.disabled=true;dialog.querySelector('[data-sync-vehicles]').disabled=true;
    status.textContent='Módosítások közös mentése…';
    const submitted=[...changes.values()];
    if(!requestId)requestId=crypto.randomUUID();
    try{
      const result=await api('/api/hub/invoice/parameters/batch',{method:'POST',body:JSON.stringify({request_id:requestId,changes:submitted})});
      for(const change of submitted)saved.add(rowKey(change.table,change.id));
      changes.clear();requestId=null;jobId=result.jobId;tables=[];selected=null;await load(true);updateCount();
      status.textContent=result.saved+' módosított sor mentve. Az érintett elszámolások újraszámítása elindult.';
      await onSave();if(jobId)poll();
    }catch(error){status.textContent=error.message;}finally{saving=false;updateCount();select.disabled=false;dialog.querySelector('[data-sync-vehicles]').disabled=false;}
  };
  return () => dialog.close();
}
