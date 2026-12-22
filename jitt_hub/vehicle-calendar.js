{
 let data={rows:[],fleet:[]},selected='',sequence=0;
 const byId=()=>data.rows.find(r=>r.id===selected);
 const time=row=>[row.from,row.to].filter(Boolean).join('–')||'Időpont nem ismert';
 function filtered(){const q=$('#car360-hub-search').value.trim().toLocaleLowerCase('hu'),wh=$('#car360-hub-warehouse').value;return data.rows.filter(r=>(!wh||r.warehouse===wh)&&(!q||[r.name,r.courierId,r.plate,...r.actual].join(' ').toLocaleLowerCase('hu').includes(q)))}
 function state(row){if(row.sheetConflict)return ['different','Táblázat és Hub eltér'];if(row.sheetAmbiguous)return ['waiting','Egyezés ellenőrzendő'];if(!row.plate&&row.identityUnknown)return ['waiting','Nem azonosítható'];if(!row.plate)return ['missing','Nincs ismert beosztás'];if(!row.actual.length)return ['waiting','Nincs túraadat'];return row.actual.includes(row.plate)?['match','Napi autó egyezik'] : ['different','Eltérő napi autó']}
 function render(){
  const rows=filtered(),missing=rows.filter(r=>!r.plate).length,different=rows.filter(r=>state(r)[0]==='different').length;
  $('#car360-hub-summary').innerHTML=[['Hub-műszakok',rows.length],['Autó hozzárendelve',rows.length-missing],['Autó nélkül',missing],['Eltérő autó',different]].map(([label,count])=>`<div><span>${esc(label)}</span><strong>${count}</strong></div>`).join('');
  $('#car360-hub-rows').innerHTML=rows.length?rows.map(r=>{const [kind,label]=state(r);return `<tr data-car360-id="${esc(r.id)}" tabindex="0" role="button" aria-label="${esc(r.name)} műszakának kiválasztása" aria-selected="${r.id===selected}"><td><strong>${esc(r.name)}</strong><small>#${esc(r.courierId)}</small></td><td>${esc(time(r))}</td><td>${esc(r.warehouse)}</td><td>${esc(r.plate||'Nincs ismert beosztás')}${r.plateSource?`<small>${r.plateSource==='sheet'?(data.boxSource==='muszakpro'?'MűszakPróból':'Korábbi importból'):'Hubban rögzítve'}</small>`:''}</td><td>${esc(r.actual.join(', ')||'—')}</td><td><span class="car360-hub-badge" data-state="${kind}">${label}</span></td></tr>`}).join(''):'<tr><td colspan="6">Nincs a szűrőknek megfelelő aktív Hub-műszak.</td></tr>';
  renderDetail();
 }
 function renderDetail(){
  const row=byId(),target=$('#car360-hub-detail');
  if(!row){target.innerHTML='<h3>Kiválasztott futár</h3><p>Válassz egy Hub-műszakot a listából.</p>';return}
  const cars=data.fleet.filter(car=>car.warehouse===row.warehouse);
  const minutes=t=>{const m=/^(\d{2}):(\d{2})$/.exec(t);return m?+m[1]*60+(+m[2]):null};
  const overlaps=(a,b)=>{let a1=minutes(a.from),a2=minutes(a.to),b1=minutes(b.from),b2=minutes(b.to);if([a1,a2,b1,b2].includes(null))return false;if(a2<=a1)a2+=1440;if(b2<=b1)b2+=1440;return a1<b2&&b1<a2};
  const options=cars.map(car=>{const busy=data.rows.some(other=>other.id!==row.id&&other.plate===car.plate&&overlaps(row,other));return `<option value="${esc(car.plate)}" ${car.plate===row.plate?'selected':''} ${busy?'disabled':''}>${esc(car.label)} · ${esc(car.warehouse)}${busy?' · Már kiosztva':''}</option>`}).join('');
  target.innerHTML=`<h3>Kiválasztott futár</h3><h2>${esc(row.name)}</h2><p>#${esc(row.courierId)} · ${esc(row.warehouse)}</p><div class="car360-hub-detail-card"><span>Hub-műszak</span><strong>${esc(time(row))}</strong></div><form id="car360-hub-assign"><label>Autó kiválasztása<select id="car360-hub-plate" required><option value="">Válassz autót</option>${options}</select></label><p>A Hubban mentett kiosztások ütközését ellenőrizzük; a táblázat összes foglaltsága külön ellenőrzést igényel.</p><button class="c360-button" type="submit" ${cars.length?'':'disabled'}>Autó hozzárendelése</button><p id="car360-hub-save-status" role="status"></p></form><div class="car360-hub-detail-card"><span>Beosztott autó ${row.plateSource==='sheet'?(data.boxSource==='muszakpro'?'· MűszakPro':'· Korábbi import'):row.plateSource==='hub'?'· Hub':''}</span><strong>${esc(row.plate||'Nincs ismert beosztás')}</strong></div>${row.sheetConflict?`<p>Eltérés: a táblázat szerint ${esc(row.sheetPlate)}, a Hubban más autó van mentve.</p>`:''}${row.sheetAmbiguous?'<p>A táblázatban több vagy bizonytalan egyezés található; ellenőrizd a beosztást.</p>':''}<div class="car360-hub-detail-card"><span>Napi túraautó</span><strong>${esc(row.actual.join(', ')||'Nincs adat')}</strong></div>`;
  $('#car360-hub-assign').onsubmit=save;
 }
 async function load(){
  const date=$('#car360-hub-date').value;if(!date)return;const n=++sequence;$('#car360-hub-status').textContent='Hub-műszakok betöltése…';
  try{const response=await api('/api/hub-vehicle-day?'+new URLSearchParams({date}));if(n!==sequence)return;data=response;if(!byId())selected='';render();$('#car360-hub-status').textContent=data.sheetAvailable===false?'Hub · aktív műszakok. A táblázatos beosztások nem azonosíthatók, mert egy futárazonosító-forrás nem érhető el.':(data.boxSource==='muszakpro'?'Hub-műszakok · MűszakPro autóbeosztások':'Hub-műszakok · korábbi táblázatimport (MűszakPro pillanatkép nem érhető el)')+(data.sheetSyncedAt?' · Forrás frissítve: '+new Date(data.sheetSyncedAt).toLocaleString('hu-HU',{timeZone:'Europe/Budapest'}):' · A forrás frissítési ideje nem ismert');}
  catch(error){if(n!==sequence)return;data={rows:[],fleet:[]};selected='';render();$('#car360-hub-status').textContent=error.message;}
 }
 async function save(event){event.preventDefault();const row=byId(),form=event.currentTarget;if(!row||!form.reportValidity())return;const status=$('#car360-hub-save-status'),button=form.querySelector('button');button.disabled=true;status.textContent='Mentés…';
  try{await api('/api/hub-vehicle-day',{method:'POST',body:JSON.stringify({bookingId:row.id,plate:$('#car360-hub-plate').value})});await load();const result=$('#car360-hub-save-status');if(result)result.textContent='Az autót hozzárendeltük a műszakhoz.';}
  catch(error){status.textContent=error.message;button.disabled=false;}
 }
 function open(){if(!$('#car360-hub-date').value)$('#car360-hub-date').value=c360Today();load()}
 document.addEventListener('DOMContentLoaded',()=>{
  $('#car360-hub-form').onsubmit=e=>{e.preventDefault();load()};$('#car360-hub-date').onchange=load;$('#car360-hub-search').oninput=render;$('#car360-hub-warehouse').onchange=render;
  const choose=e=>{const tr=e.target.closest('[data-car360-id]');if(!tr)return;selected=tr.dataset.car360Id;render()};
  $('#car360-hub-rows').onclick=choose;$('#car360-hub-rows').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose(e)}};
 });
 window.openCar360Calendar=open;window.openCar360Daily=open;window.openCar360=open;window.clearCar360=()=>{sequence++;data={rows:[],fleet:[]};selected='';$('#car360-hub-rows').replaceChildren();$('#car360-hub-detail').replaceChildren();$('#car360-hub-summary').replaceChildren();$('#car360-hub-status').textContent=''};window.clearCar360Calendar=window.clearCar360;
}
