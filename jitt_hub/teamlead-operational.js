(function(){
  let state=null,sequence=0;
  const safe=value=>esc(String(value??''));
  const time=value=>safe(String(value||'').slice(0,5)||'—');
  function render(){
    for(const root of document.querySelectorAll('[data-teamlead-operational]')){
      const mode=root.dataset.teamleadOperational,query=(root.querySelector('[data-teamlead-search]')?.value||'').trim().toLocaleLowerCase('hu');
      const list=root.querySelector('[data-teamlead-content]');if(!list)continue;
      if(!state){list.innerHTML='<p>Adatok betöltése…</p>';continue;}
      const matches=row=>!query||`${row.courier_name||''} ${row.courier_id||''}`.toLocaleLowerCase('hu').includes(query);
      const rows=(state.roster?.rows||[]).filter(matches);
      if(mode==='couriers'){
        list.innerHTML=state.roster?.error?'<p role="alert">A futárnévsor nem érhető el.</p>':`<div class="table-wrap"><table class="attendance-table"><thead><tr><th>Futár</th><th>Azonosító</th><th>Állapot</th><th></th></tr></thead><tbody>${rows.map(row=>`<tr><td>${safe(row.courier_name||'Ismeretlen')}</td><td>#${safe(row.courier_id)}</td><td>${row.hub_profile_active===false?'Inaktív':'Aktív'}</td><td><button class="c360-button" type="button" data-teamlead-courier="${safe(row.courier_id)}">Futár 360 megnyitása</button></td></tr>`).join('')||'<tr><td colspan="4">Nincs találat.</td></tr>'}</tbody></table></div>`;
        continue;
      }
      const shifts=(state.shifts?.rows||[]).filter(matches),absences=(state.absences?.rows||[]).filter(matches);
      list.innerHTML=`<div class="teamlead-task-grid"><article class="panel"><h3>Hub–MűszakPro eltérések · ${state.shifts?.error?'—':shifts.length}</h3>${state.shifts?.error?'<p role="alert">Az eltérések nem érhetők el.</p>':shifts.map(row=>`<p><strong>${safe(row.courier_name)} #${safe(row.courier_id)}</strong><br>${safe(row.warehouse_code)} · MűszakPro ${time(row.muszakpro_shift_start_time)} · Hub ${time(row.hub_booking_shift_start_time)}<br>${safe(row.comparison_reason)}</p>`).join('')||'<p>Nincs jelzett eltérés.</p>'}</article><article class="panel"><h3>Nem jelentek meg · ${state.absences?.error?'—':absences.length}</h3>${state.absences?.note?`<p role="status">${safe(state.absences.note)}</p>`:''}${state.absences?.error?'<p role="alert">A hiányzások nem érhetők el.</p>':absences.map(row=>`<p><strong>${safe(row.courier_name)} #${safe(row.courier_id)}</strong><br>${safe((row.attendance||[]).map(item=>[item.warehouse,item.start].filter(Boolean).join(' · ')).join(', '))}</p>`).join('')||'<p>Nincs jelzett hiányzás.</p>'}</article></div>`;
    }
  }
  async function load(){const request=++sequence;try{const data=await api('/api/teamlead-daily');if(request!==sequence)return;state=data;render();}catch(error){if(request!==sequence)return;document.querySelectorAll('[data-teamlead-content]').forEach(node=>node.textContent=error.message||'Az adatok nem tölthetők be.');}}
  window.openTeamleadOperational=()=>{render();load();};
  document.addEventListener('input',event=>{if(event.target.matches('[data-teamlead-search]'))render();});
  document.addEventListener('click',event=>{if(event.target.closest('[data-teamlead-refresh]'))load();const button=event.target.closest('[data-teamlead-courier]');if(button&&/^\d{1,12}$/.test(button.dataset.teamleadCourier))openAttendanceCourier(button.dataset.teamleadCourier);});
})();
