(function(root){
  const numeric=value=>value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value))?Number(value):null;
  const sum=(rows,key)=>rows.some(row=>numeric(row[key])===null)?null:rows.reduce((n,row)=>n+numeric(row[key]),0);
  function summary(rows){
    const shifts=sum(rows,'shiftCount'),orders=sum(rows,'orderCount'),delayed=sum(rows,'delayedOrderCount'),late=sum(rows,'lateCount'),noShow=sum(rows,'didNotComeCount');
    const ratio=(numerator,denominator)=>numerator===null||denominator===null?null:denominator?numerator/denominator:0;
    return {couriers:rows.length,shifts,orders,delayed,delayRate:ratio(delayed,orders),lateRate:ratio(late,shifts),noShowRate:ratio(noShow,shifts)};
  }
  function compareBookings(bookings,hub){const byId=new Map(hub.map(row=>[String(row.courierId),row]));return bookings.map(row=>{const h=byId.get(String(row.courierId)),booked=numeric(row.bookingCount),routes=h?numeric(h.routeCount):null;return {...row,courierName:row.courierName||h?.courierName,routeCount:routes,ratio:booked&&routes!==null?routes/booked:null,difference:routes===null||booked===null?null:booked-routes};});}
  root.JittPerformance={summary,numeric,compareBookings};
  if(typeof document==='undefined')return;
  const $=s=>document.querySelector(s),esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const number=new Intl.NumberFormat('hu-HU',{maximumFractionDigits:0}),decimal=new Intl.NumberFormat('hu-HU',{minimumFractionDigits:1,maximumFractionDigits:1});
  const fmt=value=>numeric(value)===null?'—':number.format(Number(value)),pct=value=>numeric(value)===null?'—':decimal.format(Number(value)*100)+'%';
  const directPct=value=>numeric(value)===null?'—':decimal.format(Number(value))+'%';
  const time=value=>{if(!value)return '—';const s=String(value);if(!/(?:Z|[+-]\d\d:\d\d)$/.test(s))return s.match(/(?:T|^)(\d\d:\d\d)/)?.[1]||s;const d=new Date(s);return Number.isNaN(d.getTime())?'—':new Intl.DateTimeFormat('hu-HU',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Budapest'}).format(d)};
  const duration=value=>numeric(value)===null?'—':(Number(value)>0?'+':'')+decimal.format(Number(value))+' perc';
  const shiftDate=(value,days)=>{const d=new Date(value+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10)};
  let state={bookings:null,rows:[],selected:null,tab:'overview',details:{},request:0,detailRequest:0,loadedQuery:'',sort:'courierName',ascending:true};
  const query=()=>{const f=$('#cp-form');return {from:f.elements.from.value,to:f.elements.to.value,warehouse:f.elements.warehouse.value}};
  const params=(type,courier)=>new URLSearchParams({...query(),type,...(courier?{courier}: {})});
  const cell=value=>`<td>${esc(value)}</td>`;
  function metrics(rows){const s=rows?summary(rows):{couriers:null,shifts:null,orders:null,delayed:null,delayRate:null,lateRate:null,noShowRate:null},cards=[['Futárok',fmt(s.couriers)],['Műszakok',fmt(s.shifts)],['Rendelések',fmt(s.orders)],['Késett rendelések',fmt(s.delayed)],['Címkésés',pct(s.delayRate)],['Műszakkésés',pct(s.lateRate)],['No-show',pct(s.noShowRate)],['Compliance','—']];
    $('#cp-metrics').innerHTML=cards.map(([label,value])=>`<div class="cp-metric"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join('');}
  function renderRows(){
    const search=$('#cp-search').value.trim().toLocaleLowerCase('hu'),key=state.sort,dir=state.ascending?1:-1;
    const rows=state.rows.filter(row=>[row.courierName,row.courierId].join(' ').toLocaleLowerCase('hu').includes(search)).sort((a,b)=>{const av=a[key],bv=b[key];return dir*(typeof av==='number'&&typeof bv==='number'?av-bv:String(av??'').localeCompare(String(bv??''),'hu',{numeric:true}));});
    $('#cp-count').textContent=`${rows.length} futár`;
    $('#cp-rows').innerHTML=rows.length?rows.map(row=>`<tr data-cp-row="${esc(row.courierId)}" tabindex="0"><td><strong>${esc(row.courierName||'Ismeretlen futár')}</strong><small>#${esc(row.courierId)}</small></td>${cell(fmt(row.shiftCount))}${cell(fmt(row.routeCount))}${cell(fmt(row.orderCount))}${cell(fmt(row.delayedOrderCount))}${cell(pct(row.pctOfDelayedOrders))}${cell(pct(row.pctLateEvaluation))}${cell(pct(row.pctDidNotComeEvaluation))}<td>—</td><td><button class="c360-button" type="button" data-cp-open="${esc(row.courierId)}">Megtekintés</button></td></tr>`).join(''):'<tr><td colspan="10" class="cp-empty">Nincs a keresésnek megfelelő futár.</td></tr>';
  }
  function renderBookings(){
    const target=$('#cp-mp-rows'),box=$('#cp-mp-metrics');if(!state.bookings){target.innerHTML='';box.innerHTML='';return;}
    const search=$('#cp-search').value.trim().toLocaleLowerCase('hu');
    const rows=compareBookings(state.bookings.couriers,state.rows).filter(row=>[row.courierName,row.courierId].join(' ').toLocaleLowerCase('hu').includes(search));
    const complete=rows.every(row=>row.routeCount!==null),booked=rows.reduce((n,row)=>n+row.bookingCount,0),routes=complete?rows.reduce((n,row)=>n+row.routeCount,0):null;
    box.innerHTML=[['Foglalások',fmt(booked)],['Hub-körök',fmt(routes)],['Arány',routes!==null&&booked?pct(routes/booked):'—'],['Különbözet',routes!==null?fmt(booked-routes):'—']].map(([label,value])=>`<div class="cp-metric"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join('');
    target.innerHTML=rows.map(row=>`<tr><td><strong>${esc(row.courierName||'Ismeretlen futár')}</strong><small>#${esc(row.courierId)}</small></td>${cell(fmt(row.bookingCount))}${cell(fmt(row.routeCount))}${cell(pct(row.ratio))}${cell(fmt(row.difference))}</tr>`).join('')||'<tr><td colspan="5" class="cp-empty">Nincs foglalás a kiválasztott időszakban.</td></tr>';
  }
  function displayDateRange(payload){const q=query(),actual=(payload.dateFrom&&payload.dateTo)?`${payload.dateFrom} – ${payload.dateTo}`:'nem ismert';return `Adatbázis · ${q.warehouse==='1'?'BUD1':'BUD2'} · időszak: ${actual} · forrás legutóbbi frissítése: ${payload.sourceUpdatedAt?new Date(payload.sourceUpdatedAt).toLocaleString('hu-HU',{timeZone:'Europe/Budapest'}):'nem ismert'}`;}
  async function load({background=false}={}){
    const f=$('#cp-form');if(!f.reportValidity())return;
    const current=++state.request,q=String(params('summary'));state.detailRequest++;state.selected=null;$('#cp-overview').hidden=false;$('#cp-detail').hidden=true;
    if(!background){state.rows=[];state.bookings=null;state.loadedQuery='';metrics(null);renderRows();renderBookings();$('#cp-mp-status').textContent='Foglalások betöltése…';$('#cp-status').textContent='Adatbázis betöltése…';}
    try{const [data,bookingResult]=await Promise.all([api('/api/courier-performance?'+q),api('/api/courier-performance?'+params('bookings')).then(value=>({value}),error=>({error}))]);if(current!==state.request||q!==String(params('summary')))return;
      state.rows=data.couriers||[];state.loadedQuery=q;metrics(state.rows);renderRows();$('#cp-status').textContent=displayDateRange(data);
      if(bookingResult.error){state.bookings=null;$('#cp-mp-status').textContent='A MűszakPro-foglalások nem érhetők el.';}else if(data.dateFrom!==query().from||data.dateTo!==query().to){state.bookings=null;$('#cp-mp-status').textContent='A Courier Hub eltérő időszakot adott vissza, ezért az összevetés nem jeleníthető meg.';}else{state.bookings=bookingResult.value;$('#cp-mp-status').textContent='Frissítve: '+new Date(state.bookings.fetchedAt).toLocaleString('hu-HU',{timeZone:'Europe/Budapest'})+(state.bookings.unmatched?' · Nem azonosított vagy hiányos foglalás: '+state.bookings.unmatched:'');}renderBookings();
    }catch(error){if(current!==state.request)return;$('#cp-status').textContent=background?'A frissítés nem sikerült; a korábbi adatok láthatók.':error.message;if(!background){state.rows=[];state.bookings=null;metrics(null);renderRows();renderBookings();$('#cp-mp-status').textContent='Az összevetés nem érhető el.';}}
  }
  function tabButton(){document.querySelectorAll('[data-cp-tab]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.cpTab===state.tab)));}
  function table(headers,rows){return `<div class="cp-table-wrap"><table class="cp-table"><thead><tr>${headers.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.join('')||`<tr><td colspan="${headers.length}" class="cp-empty">Nincs adat a kiválasztott időszakban.</td></tr>`}</tbody></table></div>`;}
  function chart(points,key,label){
    const items=points.filter(row=>numeric(row[key])!==null);if(!items.length)return '<p class="cp-empty">Nincs idősoradat.</p>';
    const max=Math.max(1,...items.map(row=>Number(row[key]))),width=860,height=160,coords=items.map((row,i)=>({x:items.length===1?0:i*width/(items.length-1),y:height-Math.max(0,Number(row[key]))/max*(height-15),row}));
    return `<svg viewBox="0 0 860 190" width="100%" role="img" aria-label="${esc(label)}"><path d="${coords.map((p,i)=>(i?'L':'M')+p.x.toFixed(1)+' '+p.y.toFixed(1)).join(' ')}" fill="none" stroke="#b879ff" stroke-width="3" vector-effect="non-scaling-stroke"/>${coords.map(p=>`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3" fill="#d5b5ff"><title>${esc(p.row.date)} · ${esc(directPct(p.row[key]))}</title></circle>`).join('')}<text x="0" y="185" fill="#b4adcb" font-size="13">${esc(items[0].date)}</text><text x="860" y="185" text-anchor="end" fill="#b4adcb" font-size="13">${esc(items.at(-1).date)}</text></svg>`;
  }
  function renderProfile(){
    const row=state.selected;if(!row)return;const booking=state.bookings?.couriers?.find(item=>String(item.courierId)===String(row.courierId));const booked=booking?numeric(booking.bookingCount):null,routes=numeric(row.routeCount),difference=booked===null||routes===null?null:booked-routes;
    const cards=[['MűszakPro foglalások',fmt(booked)],['Hub-körök',fmt(routes)],['Arány',booked&&routes!==null?pct(routes/booked):'—'],['Különbözet',fmt(difference)]];
    const performance=[['Műszakok',fmt(row.shiftCount)],['Rendelések',fmt(row.orderCount)],['Késett címek',fmt(row.delayedOrderCount)],['Címkésés',pct(row.pctOfDelayedOrders)],['Műszakkésés',pct(row.pctLateEvaluation)],['No-show',pct(row.pctDidNotComeEvaluation)]];
    const build=items=>items.map(([label,value])=>`<div class="cp-metric"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join('');
    $('#cp-profile-summary').innerHTML=`<section class="cp-profile-card"><div class="cp-profile-period">${esc(query().warehouse==='1'?'BUD1':'BUD2')} · ${esc(query().from)} – ${esc(query().to)}</div><div class="cp-metrics">${build(cards)}</div><p class="cp-note">Összesített különbözet, nem foglalásonként igazolt teljesülés.${!state.bookings?' A MűszakPro-adatok nem érhetők el.':!booking?' A futárhoz nem található azonosított foglalás.':''}</p></section><section class="cp-profile-card"><h3>Futár teljesítménye</h3><div class="cp-metrics cp-performance-metrics">${build(performance)}</div></section>`;
  }
  function renderDetail(){
    tabButton();const target=$('#cp-detail-content'),part=state.details[state.tab];
    if(state.tab==='overview'){const data=state.details.routes;target.innerHTML='<div class="cp-tools"><strong>Útvonalak áttekintése</strong></div>'+(data?.routes?table(['Dátum','Rendszám','Megállók','Kézbesítve','Késett címek'],data.routes.slice(0,8).map(row=>`<tr>${cell(row.date)}${cell(row.vehiclePlate||'—')}${cell(fmt(row.stopsTotal))}${cell(fmt(row.deliveredCount))}${cell(fmt(row.delayedCount))}</tr>`)):`<p class="cp-empty">${esc(data?.error||'Útvonalak betöltése…')}</p>`);return;}
    if(!part){target.innerHTML='<p class="cp-empty">Adatok betöltése…</p>';return;}
    if(part.error){target.innerHTML=`<p class="cp-empty cp-error">${esc(part.error)}</p>`;return;}
    if(state.tab==='routes'){
      target.innerHTML=`<div class="cp-tools"><strong>Útvonalak · ${fmt(part.routes.length)}</strong><button class="c360-button" data-cp-export="routes">Exportálás CSV</button></div>`+table(['Dátum','Rendszám','Megállók','Kézbesítve','Késés','Átlagos késés','Raktári indulás','Raktári visszatérés'],part.routes.map(row=>`<tr>${cell(row.date)}${cell(row.vehiclePlate||'—')}${cell(fmt(row.stopsTotal))}${cell(fmt(row.deliveredCount))}<td class="${Number(row.finalDelayMinutes)>0?'cp-positive':'cp-negative'}">${esc(duration(row.finalDelayMinutes))}</td>${cell(duration(row.avgDelayMinutes))}${cell(time(row.warehouseDepartureActual))}${cell(time(row.warehouseArrivalActual))}</tr>`));
    }else if(state.tab==='shifts'){
      target.innerHTML=`<div class="cp-tools"><strong>Műszakok · ${fmt(part.totalShifts)} értékelt</strong><button class="c360-button" data-cp-export="shifts">Exportálás CSV</button></div><p class="cp-note" style="padding:0 16px">A lista a nem értékelt idősávokat is tartalmazza; az értékelt műszakok számát a Courier Hub adja.</p>`+table(['Dátum','Tervezett kezdés','Tervezett befejezés','Tényleges kezdés','Értékelés'],part.shifts.map(row=>`<tr>${cell(row.date)}${cell(time(row.plannedStart))}${cell(time(row.plannedEnd))}${cell(time(row.actualStart))}${cell(({OK:'Rendben',NOT_EVALUATED:'Nem értékelt',LATE:'Késés',NO_SHOW:'Nem jelent meg'})[row.evaluation]||row.evaluation||'—')}</tr>`));
    }else{
      const s=part.summary||{},cards=[['Túrák',fmt(part.totalRoutes)],['Kézbesített rendelések',fmt(part.totalDeliveredOrders)],['Címkésés',directPct(s.delayedOrderPct)],['Pontszám',numeric(s.compositeScore)===null?'—':String(s.compositeScore)],['No-show',directPct(s.noShowRate)],['Műszakkésés',directPct(s.lateLoginRate)],['No-show esetek',fmt(s.noShowCount)],['Késő belépések',fmt(s.lateLoginCount)]];
      target.innerHTML=`<p class="cp-note" style="padding:0 16px">Compliance és kategorizálás az utolsó ${esc(part.evaluationDays??'—')} napra · kiértékelés: ${esc(part.calculationDate||'—')}. Ez az időszak eltérhet a listanézet szűrőjétől.</p><div class="cp-metrics" style="padding:0 16px">${cards.map(([label,value])=>`<div class="cp-metric"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join('')}</div><div style="padding:16px"><h3>Címkésés alakulása</h3>${chart(part.kpiTimeSeries||[],'delayedOrderPct','Címkésés százalékos idősora')}<h3>No-show alakulása</h3>${chart(part.kpiTimeSeries||[],'noShowRate','No-show százalékos idősora')}<h3>Műszakkésés alakulása</h3>${chart(part.kpiTimeSeries||[],'lateLoginRate','Műszakkésés százalékos idősora')}<h3>Heti pontszámok</h3>${table(['Dátum','Késés percentilis','Compliance percentilis'],(part.scoreHistory||[]).map(row=>`<tr>${cell(row.date)}${cell(directPct(row.delayScorePercentile))}${cell(directPct(row.complianceScorePercentile))}</tr>`))}</div>`;
    }
  }
  async function loadDetail(tab,{background=false}={}){
    state.tab=tab;const selected=state.selected;if(!selected)return;const seq=++state.detailRequest;renderDetail();
    if(tab==='overview'){
      if(!background&&state.details.routes&&!state.details.routes.error)return;
      try{const payload=await api('/api/courier-performance?'+params('routes',selected.courierId));if(seq!==state.detailRequest||state.selected!==selected)return;state.details.routes=payload;renderDetail();}
      catch(error){if(seq!==state.detailRequest||state.selected!==selected)return;if(!background||!state.details.routes)state.details.routes={error:error.message};renderDetail();}return;
    }
    if(!background&&state.details[tab]&&!state.details[tab].error)return;
    try{const payload=await api('/api/courier-performance?'+params(tab==='compliance'?'detail':tab,selected.courierId));if(seq!==state.detailRequest||state.selected!==selected)return;state.details[tab]=payload;$('#cp-detail-status').textContent='Frissítve: '+new Date(payload.fetchedAt).toLocaleString('hu-HU',{timeZone:'Europe/Budapest'});renderDetail();}
    catch(error){if(seq!==state.detailRequest||state.selected!==selected)return;if(background&&state.details[tab]&&!state.details[tab].error){$('#cp-detail-status').textContent='A frissítés nem sikerült; a korábbi adatok láthatók.';return;}state.details[tab]={error:error.message};renderDetail();}
  }
  function openDetail(id){const row=state.rows.find(item=>String(item.courierId)===id);if(!row)return;state.selected=row;state.details={};$('#cp-detail-status').textContent='';$('#cp-overview').hidden=true;$('#cp-detail').hidden=false;$('#cp-detail-name').textContent=row.courierName||'Futár';$('#cp-detail-id').textContent='#'+row.courierId;renderProfile();loadDetail('overview');}
  function csv(rows,headers){const safe=value=>{let s=String(value??'');if(/^[\s\u0000-\u001f]*[=+@-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'};const text='\ufeff'+[headers.map(([label])=>safe(label)).join(';'),...rows.map(row=>headers.map(([,field])=>safe(row[field])).join(';'))].join('\r\n');const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'}));link.download='futar360-statisztika.csv';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);}
  root.clearCourierPerformance=()=>{state.request++;state.detailRequest++;state.rows=[];state.bookings=null;state.details={};state.selected=null;state.loadedQuery='';metrics(null);renderRows();renderBookings();};
  root.openCourierPerformance=()=>{if(!$('#cp-form').elements.to.value){const today=c360Today();$('#cp-form').elements.to.value=today;$('#cp-form').elements.from.value=shiftDate(today,-29);}load();};
  document.addEventListener('DOMContentLoaded',()=>{
    const f=$('#cp-form');if(!f)return;
    f.onsubmit=event=>{event.preventDefault();load();};
    f.elements.warehouse.onchange=()=>load();
    document.querySelectorAll('[data-cp-days]').forEach(button=>button.onclick=()=>{const end=c360Today();f.elements.to.value=end;f.elements.from.value=shiftDate(end,1-Number(button.dataset.cpDays));load();});
    $('#cp-search').oninput=()=>{renderRows();renderBookings();};
    $('#cp-rows').onclick=event=>{const button=event.target.closest('[data-cp-open]'),row=event.target.closest('[data-cp-row]');if(button||row)openDetail(button?.dataset.cpOpen||row.dataset.cpRow);};
    $('#cp-rows').onkeydown=event=>{const row=event.target.closest('[data-cp-row]');if(row&&(event.key==='Enter'||event.key===' ')){event.preventDefault();openDetail(row.dataset.cpRow);}};
    $('#cp-back').onclick=()=>{state.detailRequest++;state.selected=null;$('#cp-detail').hidden=true;$('#cp-overview').hidden=false;};
    document.querySelectorAll('[data-cp-tab]').forEach(button=>button.onclick=()=>loadDetail(button.dataset.cpTab));
    document.querySelectorAll('[data-cp-sort]').forEach(button=>button.onclick=()=>{const key=button.dataset.cpSort;state.ascending=state.sort===key?!state.ascending:true;state.sort=key;renderRows();});
    $('#cp-export').onclick=()=>csv(state.rows,[['Futár','courierName'],['Futár ID','courierId'],['Műszakok','shiftCount'],['Útvonalak','routeCount'],['Rendelések','orderCount'],['Késett','delayedOrderCount'],['Késési arány','pctOfDelayedOrders'],['Műszakkésési arány','pctLateEvaluation'],['No-show arány','pctDidNotComeEvaluation']]);
    $('#cp-detail-content').onclick=event=>{const button=event.target.closest('[data-cp-export]');if(!button)return;const tab=button.dataset.cpExport,part=state.details[tab];if(tab==='routes')csv(part.routes,[['Dátum','date'],['Rendszám','vehiclePlate'],['Megállók','stopsTotal'],['Kézbesítve','deliveredCount'],['Késés perc','finalDelayMinutes'],['Átlagos késés perc','avgDelayMinutes'],['Indulás','warehouseDepartureActual'],['Visszatérés','warehouseArrivalActual']]);else csv(part.shifts,[['Dátum','date'],['Kezdés','plannedStart'],['Befejezés','plannedEnd'],['Tényleges','actualStart'],['Értékelés','evaluation']]);};
    setInterval(()=>{if(!document.hidden&&!$('[data-view="courier-performance"]').hidden&&state.loadedQuery===String(params('summary'))){if(state.selected)loadDetail(state.tab,{background:true});else load({background:true});}},120000);
  });
})(globalThis);
