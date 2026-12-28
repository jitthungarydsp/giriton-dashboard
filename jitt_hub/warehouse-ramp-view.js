{
  const map=$('#warehouse-ramp-view'),select=$('#warehouse-ramp-select'),list=$('#attendance-list-view');
  let activeView='list',selected='',previousRamps=new Map(),previousWarehouse='';
  const van='<svg viewBox="0 0 120 62" class="warehouse-van" aria-hidden="true"><path d="M7 15 Q7 9 15 9 H72 Q76 9 80 15 L91 27 H103 Q111 27 113 37 V48 H7Z" fill="#e9eff4" stroke="#8591a5" stroke-width="2"/><path d="M7 35 Q38 45 80 29 L95 28 H105 Q112 28 113 38 V48 H7Z" fill="#4ca942"/><path d="M81 17 L91 29 H77 V17Z" fill="#8fa9bb"/><path d="M32 29 Q47 12 57 19 Q53 31 32 29Z" fill="#62b750"/><path d="M35 28 Q45 22 53 21" fill="none" stroke="#eef8e8" stroke-width="1"/><circle cx="27" cy="48" r="8" fill="#161c2c"/><circle cx="27" cy="48" r="4" fill="#a5adbb"/><circle cx="91" cy="48" r="8" fill="#161c2c"/><circle cx="91" cy="48" r="4" fill="#a5adbb"/></svg>';
  const packing=row=>row.live?.loadingDetails?.items?.length?row.live.loadingDetails.items.map(item=>item.label+': '+item.value).join(' · '):'Nincs adat';
  const cleanRamp=value=>{const match=String(value||'').trim().match(/^(?:(?:rámpa|rampa|dock)\s*[-:#]?\s*)?([1-4])$/i);return match?Number(match[1]):null;};
  function button(row,compact=false,arriving=false,waitingSignal=false){
    const live=row.live,id=String(row.courierId),label=waitingSignal&&!['Sorban vár','Túrára vár'].includes(live.status)?'Túrára vár · eltérő jelzés':live.status;
    return '<button type="button" class="warehouse-courier '+(compact?'compact ':'')+(arriving?'arriving':'')+'" data-warehouse-courier="'+esc(id)+'" aria-pressed="'+(selected===id)+'">'+van+'<span><strong>'+esc(row.courierName||'Futár')+'</strong><small>'+esc(compact?(live.vehiclePlate||'Rendszám nem ismert'):packing(row))+'</small></span><b data-state="'+(live.status==='Rakodik'?'loading':'waiting')+'">'+esc(label)+'</b></button>';
  }
  window.renderWarehouseMap=function(){
    if(activeView!=='map')return;
    const warehouse=select.value;
    if(previousWarehouse!==warehouse){previousRamps=new Map();previousWarehouse=warehouse;}
    const couriers=attendanceMerged().filter(row=>row.courierId&&row.live&&!row.live.stale&&(row.live.warehouse===warehouse||row.live.waitingWarehouse===warehouse));
    const loading=couriers.filter(row=>row.live.warehouse===warehouse&&row.live.status==='Rakodik'),waiting=couriers.filter(row=>(row.live.warehouse===warehouse&&['Sorban vár','Túrára vár'].includes(row.live.status))||(row.live.waitingForRoute&&row.live.waitingWarehouse===warehouse));
    const slots=[[],[],[],[]],other=[],unknown=[];
    for(const row of loading){const ramp=row.live.loadingDetails?.ramp;if(!ramp){unknown.push(row);continue;}const slot=cleanRamp(ramp);if(slot)slots[slot-1].push(row);else other.push(row);}
    if(selected&&!couriers.some(row=>String(row.courierId)===selected))selected='';
    map.querySelector('[data-warehouse-label]').textContent=warehouse;
    const stamp=couriers.map(row=>Date.parse(row.live.at)).filter(Number.isFinite).sort((a,b)=>b-a)[0];
    $('#warehouse-ramp-freshness').textContent=(stamp?'Hub frissítve '+attendanceClock.format(new Date(stamp)):'Nincs igazolt friss adat')+(attendanceLive?.partial?' · részleges forrás':'');
    const known=Boolean(attendanceLive);
    $('#warehouse-ramp-metrics').innerHTML=[['Rakodik',loading.length,'loading'],['Várakozik',waiting.length,'waiting'],['Rámpa nem ismert',unknown.length,'unknown']].map(([label,count,state])=>'<div data-state="'+state+'"><span>'+label+'</span><strong>'+(known?count:'—')+'</strong></div>').join('');
    $('#warehouse-docks').innerHTML=slots.map((rows,index)=>'<div class="warehouse-dock">'+(rows.length?'<strong class="warehouse-dock-title">Rámpa '+(index+1)+'</strong><div class="warehouse-dock-couriers">'+rows.map(row=>button(row,false,previousRamps.has(String(row.courierId))&&previousRamps.get(String(row.courierId))!==String(index+1))).join('')+'</div>':'<span class="warehouse-dock-empty">Nincs igazolt adat</span>')+'</div>').join('');
    $('#warehouse-waiting').innerHTML=waiting.length?waiting.map(row=>button(row,true,false,Boolean(row.live.waitingForRoute&&row.live.waitingWarehouse===warehouse))).join(''):'<p>Jelenleg nincs igazolt várakozó.</p>';
    $('#warehouse-unknown').innerHTML=unknown.length?unknown.map(row=>button(row,true)).join(''):'<p>Nincs rakodó futár ismeretlen rámpával.</p>';
    const extra=$('#warehouse-extra-docks');extra.hidden=!other.length;extra.innerHTML=other.length?'<h3>További igazolt rámpák</h3>'+other.map(row=>'<div><strong>Rámpa: '+esc(row.live.loadingDetails.ramp)+'</strong>'+button(row,true)+'</div>').join(''):'';
    previousRamps=new Map(couriers.map(row=>[String(row.courierId),String(cleanRamp(row.live.loadingDetails?.ramp)||'')]));
    const chosen=couriers.find(row=>String(row.courierId)===selected),detail=$('#warehouse-courier-detail');
    if(!chosen){detail.innerHTML='<h3>♙ &nbsp; Futár részletei</h3><p>Válassz futárt az autóra kattintva.</p>';return;}
    const live=chosen.live,ramp=live.loadingDetails?.ramp||'Nincs adat',updated=live.at?c360Date(live.at):'Nincs adat';
    const pair=(label,value)=>'<div class="warehouse-detail-row"><span>'+label+'</span><strong>'+esc(value)+'</strong></div>';
    detail.innerHTML='<h3>♙ &nbsp; Futár részletei</h3><div class="warehouse-selected">'+van+'<div><strong>'+esc(chosen.courierName)+'</strong><span>'+esc(live.status)+'</span></div></div>'+
      pair('Futár',chosen.courierName)+pair('Rendszám',live.vehiclePlate||'Nincs adat')+pair('Raktár',warehouse)+pair('Rámpa',ramp)+pair('Rakodnivaló',packing(chosen))+pair('Utolsó frissítés',updated)+
      '<button type="button" class="c360-button warehouse-open-profile" data-warehouse-open="'+esc(selected)+'">↗ &nbsp; Futár 360 megnyitása</button>';
  };
  document.querySelectorAll('[data-warehouse-view]').forEach(button=>button.addEventListener('click',()=>{
    activeView=button.dataset.warehouseView;list.hidden=activeView!=='list';map.hidden=activeView!=='map';
    document.querySelectorAll('[data-warehouse-view]').forEach(item=>item.setAttribute('aria-pressed',String(item===button)));
    if(activeView==='map')renderWarehouseMap();
  }));
  select.addEventListener('change',()=>{selected='';renderWarehouseMap();});
  $('#warehouse-ramp-refresh').addEventListener('click',()=>loadAttendance());
  map.addEventListener('click',event=>{
    const courier=event.target.closest('[data-warehouse-courier]');if(courier){selected=courier.dataset.warehouseCourier;renderWarehouseMap();return;}
    const open=event.target.closest('[data-warehouse-open]');if(open)openAttendanceCourier(open.dataset.warehouseOpen);
  });
}
