{
 let data={rows:[],fleet:[]},selected='',sequence=0,page=0;
 const pageSize=8;
 const byId=()=>data.rows.find(r=>r.id===selected);
 const time=row=>[row.from,row.to].filter(Boolean).join('–')||'Időpont nem ismert';
 const actualSource=row=>row.actualSource==='live'?'Élő Hub · '+new Date(row.actualObservedAt).toLocaleTimeString('hu-HU',{timeZone:'Europe/Budapest',hour:'2-digit',minute:'2-digit'}):row.actualSource==='route_statistics'?'Túrastatisztika':'';
 const pendingSelection=()=>{const select=$('#car360-hub-plate'),row=byId(),form=select?.closest('form');return Boolean(document.activeElement?.closest('#car360-hub-rows,.car360-pagination')||select&&row&&(select.value!==select.dataset.initialValue||form?.contains(document.activeElement)||form?.dataset.saving==='true'));};
 function filtered(){const q=$('#car360-hub-search').value.trim().toLocaleLowerCase('hu'),wh=$('#car360-hub-warehouse').value;return data.rows.filter(r=>(!wh||r.warehouse===wh)&&(!q||[r.name,r.courierId,r.plate,...r.actual].join(' ').toLocaleLowerCase('hu').includes(q)))}
 function state(row){if(row.sheetConflict)return ['different','Táblázat és Hub eltér'];if(row.sheetAmbiguous)return ['waiting','Egyezés ellenőrzendő'];if(!row.plate&&row.identityUnknown)return ['waiting','Nem azonosítható'];if(!row.plate)return ['missing','Nincs ismert beosztás'];if(!row.actual.length)return ['waiting','Nincs túraadat'];return row.actual.includes(row.plate)?['match','Napi autó egyezik'] : ['different','Eltérő napi autó']}
 function render(){
  const rows=filtered(),missing=rows.filter(r=>!r.plate).length,different=rows.filter(r=>state(r)[0]==='different').length;
  rows.sort((a,b)=>$('#car360-sort').value==='time'?a.from.localeCompare(b.from)||a.name.localeCompare(b.name,'hu'):a.name.localeCompare(b.name,'hu')||a.from.localeCompare(b.from));
  page=Math.min(page,Math.max(0,Math.ceil(rows.length/pageSize)-1));const visible=rows.slice(page*pageSize,(page+1)*pageSize);
  $('#car360-row-count').textContent=`(${rows.length} sor)`;$('#car360-page-info').textContent=rows.length?`${page*pageSize+1}–${Math.min((page+1)*pageSize,rows.length)} / ${rows.length}`:'0 / 0';$('#car360-page-number').textContent=String(page+1);$('#car360-prev').disabled=page===0;$('#car360-next').disabled=(page+1)*pageSize>=rows.length;
  $('#car360-hub-summary').innerHTML=[['▦','Hub-műszakok',rows.length],['▰','Autó hozzárendelve',rows.length-missing],['!','Autó nélkül',missing],['⇄','Eltérő autó',different]].map(([icon,label,count])=>`<div><i aria-hidden="true">${icon}</i><span>${esc(label)}<strong>${count}</strong></span></div>`).join('');
  $('#car360-hub-rows').innerHTML=visible.length?visible.map(r=>{const [kind,label]=state(r);return `<tr data-car360-id="${esc(r.id)}" tabindex="0" role="button" aria-label="${esc(r.name)} műszakának kiválasztása" aria-selected="${r.id===selected}"><td><strong>${esc(r.name)}</strong><small>#${esc(r.courierId)}</small></td><td>${esc(time(r))}</td><td>${esc(r.warehouse)}</td><td>${esc(r.plate||'Nincs ismert beosztás')}${r.plateSource?`<small>${r.plateSource==='sheet'?(data.boxSource==='muszakpro'?'MűszakPróból':'Korábbi importból'):'Hubban rögzítve'}</small>`:''}</td><td>${esc(r.actual.join(', ')||'—')}${r.actualSource?`<small>${esc(actualSource(r))}</small>`:''}</td><td><span class="car360-hub-badge" data-state="${kind}">${label}</span></td></tr>`}).join(''):'<tr><td colspan="6">Nincs a szűrőknek megfelelő aktív Hub-műszak.</td></tr>';
  renderDetail();
 }
 function renderDetail(){
  const row=byId(),target=$('#car360-hub-detail');
  if(!row){target.innerHTML='<h3>Kiválasztott futár</h3><p>Válassz egy Hub-műszakot a listából.</p>';return}
  const cars=data.fleet.filter(car=>car.warehouse===row.warehouse);
  const minutes=t=>{const m=/^(\d{2}):(\d{2})$/.exec(t);return m?+m[1]*60+(+m[2]):null};
  const overlaps=(a,b)=>{let a1=minutes(a.from),a2=minutes(a.to),b1=minutes(b.from),b2=minutes(b.to);if([a1,a2,b1,b2].includes(null))return false;if(a2<=a1)a2+=1440;if(b2<=b1)b2+=1440;return a1<b2&&b1<a2};
  const options=cars.map(car=>{const busy=data.rows.some(other=>other.id!==row.id&&other.plate===car.plate&&overlaps(row,other));return `<option value="${esc(car.plate)}" ${car.plate===row.plate?'selected':''} ${busy?'disabled':''}>${esc(car.label)} · ${esc(car.warehouse)}${busy?' · Már kiosztva':''}</option>`}).join('');
  target.innerHTML=`<h3>♙ &nbsp; Kiválasztott futár</h3><div class="car360-person"><span aria-hidden="true">♙</span><div><h2>${esc(row.name)}</h2><p>#${esc(row.courierId)} · ${esc(row.warehouse)}</p></div></div><div class="car360-hub-detail-card"><span>Hub-műszak</span><strong>${esc(time(row))}</strong></div><form id="car360-hub-assign"><label>Autó kiválasztása<select id="car360-hub-plate" required><option value="">Válassz autót</option>${options}</select></label><p>A Hubban mentett kiosztások ütközését ellenőrizzük; a táblázat összes foglaltsága külön ellenőrzést igényel.</p><button class="c360-button" type="submit" ${cars.length?'':'disabled'}>Autó hozzárendelése</button><p id="car360-hub-save-status" role="status"></p></form><div class="car360-hub-detail-card"><span>MűszakPro ${data.boxSource==='import'?'· korábbi import':''}</span><strong>${esc(row.sheetPlate||'Nincs adat')}</strong></div><div class="car360-hub-detail-card"><span>Hub</span><strong>${esc(row.plateSource==='hub'?row.plate:'Nincs külön hozzárendelés')}</strong></div>${row.sheetConflict?`<p>Eltérés: a táblázat szerint ${esc(row.sheetPlate)}, a Hubban más autó van mentve.</p>`:''}${row.sheetAmbiguous?'<p>A táblázatban több vagy bizonytalan egyezés található; ellenőrizd a beosztást.</p>':''}<div class="car360-hub-detail-card"><span>Napi túraautó</span><strong>${esc(row.actual.join(', ')||'Nincs adat')}</strong>${row.actualSource?`<small>${esc(actualSource(row))}</small>`:''}</div>`;
  $('#car360-hub-plate').dataset.initialValue=$('#car360-hub-plate').value;
  $('#car360-hub-assign').onsubmit=save;
 }
 async function load({background=false}={}){
  const date=$('#car360-hub-date').value;if(!date||background&&pendingSelection())return;const n=++sequence;if(!background)$('#car360-hub-status').textContent='Hub-műszakok betöltése…';
  try{const response=await api('/api/hub-vehicle-day?'+new URLSearchParams({date}));if(n!==sequence||background&&pendingSelection())return;data=response;if(!byId())selected='';render();$('#car360-hub-status').textContent=(data.sheetAvailable===false?'Hub · aktív műszakok. A táblázatos beosztások nem azonosíthatók, mert egy futárazonosító-forrás nem érhető el.':(data.boxSource==='muszakpro'?'Hub-műszakok · MűszakPro autóbeosztások':'Hub-műszakok · korábbi táblázatimport (MűszakPro pillanatkép nem érhető el)')+(data.sheetSyncedAt?' · Beosztás frissítve: '+new Date(data.sheetSyncedAt).toLocaleString('hu-HU',{timeZone:'Europe/Budapest'}):' · A beosztás frissítési ideje nem ismert'))+(data.liveAvailable===false?' · Az élő túraautók most nem érhetők el.':'');}
  catch(error){if(n!==sequence)return;if(background){$('#car360-hub-status').textContent='Az automatikus frissítés nem sikerült; a korábbi adatok láthatók.';return;}data={rows:[],fleet:[]};selected='';render();$('#car360-hub-status').textContent=error.message;}
 }
 async function save(event){event.preventDefault();const row=byId(),form=event.currentTarget;if(!row||!form.reportValidity())return;const status=$('#car360-hub-save-status'),button=form.querySelector('button');form.dataset.saving='true';button.disabled=true;status.textContent='Mentés…';
  try{await api('/api/hub-vehicle-day',{method:'POST',body:JSON.stringify({bookingId:row.id,plate:$('#car360-hub-plate').value})});await load();const result=$('#car360-hub-save-status');if(result)result.textContent='Az autót hozzárendeltük a műszakhoz.';}
  catch(error){status.textContent=error.message;button.disabled=false;delete form.dataset.saving;}
 }
 function open(){if(!$('#car360-hub-date').value)$('#car360-hub-date').value=c360Today();load()}
 document.addEventListener('DOMContentLoaded',()=>{
  $('#car360-hub-form').onsubmit=e=>{e.preventDefault();load()};$('#car360-hub-date').onchange=()=>{page=0;load()};$('#car360-hub-search').oninput=()=>{page=0;render()};$('#car360-hub-warehouse').onchange=()=>{page=0;render()};$('#car360-sort').onchange=()=>{page=0;render()};$('#car360-prev').onclick=()=>{page=Math.max(0,page-1);render()};$('#car360-next').onclick=()=>{page++;render()};
  const choose=e=>{const tr=e.target.closest('[data-car360-id]');if(!tr)return;selected=tr.dataset.car360Id;render()};
  $('#car360-hub-rows').onclick=choose;$('#car360-hub-rows').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose(e)}};
  setInterval(()=>{if(!document.hidden&&!$('#car360-board').hidden&&$('#car360-hub-date').value===c360Today())load({background:true})},120000);
 });
 window.openCar360Calendar=open;window.openCar360Daily=open;window.openCar360=open;window.clearCar360=()=>{sequence++;data={rows:[],fleet:[]};selected='';page=0;$('#car360-hub-rows').replaceChildren();$('#car360-hub-detail').replaceChildren();$('#car360-hub-summary').replaceChildren();$('#car360-hub-status').textContent=''};window.clearCar360Calendar=window.clearCar360;
}
