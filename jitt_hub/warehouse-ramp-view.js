{
  const map=$('#warehouse-ramp-view'),select=$('#warehouse-ramp-select'),list=$('#attendance-list-view');
  let activeView='list',selected='',previousRamps=new Map(),previousWarehouse='';
  const van='<svg viewBox="0 0 120 62" class="warehouse-van" aria-hidden="true"><path d="M7 15 Q7 9 15 9 H72 Q76 9 80 15 L91 27 H103 Q111 27 113 37 V48 H7Z" fill="#e9eff4" stroke="#8591a5" stroke-width="2"/><path d="M7 35 Q38 45 80 29 L95 28 H105 Q112 28 113 38 V48 H7Z" fill="#4ca942"/><path d="M81 17 L91 29 H77 V17Z" fill="#8fa9bb"/><path d="M32 29 Q47 12 57 19 Q53 31 32 29Z" fill="#62b750"/><path d="M35 28 Q45 22 53 21" fill="none" stroke="#eef8e8" stroke-width="1"/><circle cx="27" cy="48" r="8" fill="#161c2c"/><circle cx="27" cy="48" r="4" fill="#a5adbb"/><circle cx="91" cy="48" r="8" fill="#161c2c"/><circle cx="91" cy="48" r="4" fill="#a5adbb"/></svg>';
  const loadDetails=row=>row.live?.departureAssignment?.loadingDetails||row.live?.loadingDetails;
  const packing=row=>loadDetails(row)?.items?.length?loadDetails(row).items.map(item=>item.label+': '+item.value).join(' · '):'Nincs adat';
  function button(row,compact=false,arriving=false,waitingSignal=false){
    const live=row.live,id=String(row.courierId),label=waitingSignal&&!['Sorban vár','Túrára vár'].includes(live.status)?'Túrára vár · eltérő jelzés':!live.stale&&live.status==='Rakodik'?'Rakodik':live.departureAssignment?(!live.stale&&live.routeActive?'Túra kiosztva · eltérő jelzés':'Túra kiosztva'):live.status;
    if(!compact){
      const details=loadDetails(row),plate=live.departureAssignment?.vehiclePlate||live.vehiclePlate||'Nincs adat',ramp=details?.ramp||'Nem ismert';
      const items=(details?.items||[]).map(item=>'<span>'+esc(item.label)+': '+esc(item.value)+'</span>').join('');
      const numbers=[...(details?.counts||[]),...(details?.times||[])].map(item=>'<span>'+esc(item.label)+': '+esc(item.value)+'</span>').join('');
      return '<button type="button" class="warehouse-courier warehouse-scene-vehicle '+(arriving?'arriving':'')+'" data-warehouse-courier="'+esc(id)+'" aria-pressed="'+(selected===id)+'" aria-label="'+esc(row.courierName||'Futár')+' · '+esc(label)+' · részletek">'+
        '<img src="/warehouse-van.png" alt="" class="warehouse-scene-van">'+
        '<span class="warehouse-vehicle-tooltip" role="tooltip"><strong>'+esc(row.courierName||'Futár')+'</strong><span>Állapot: '+esc(label)+'</span><span>Rendszám: '+esc(plate)+'</span><span>Rámpaszakasz: '+esc(ramp)+'</span>'+
        (items||'<span>Rakodnivaló: Nincs adat</span>')+numbers+'<small>Kattints a részletes adatokhoz</small></span></button>';
    }
    return '<button type="button" class="warehouse-courier '+(compact?'compact ':'')+(arriving?'arriving':'')+'" data-warehouse-courier="'+esc(id)+'" aria-pressed="'+(selected===id)+'">'+van+'<span><strong>'+esc(row.courierName||'Futár')+'</strong><small>'+esc(compact?(live.departureAssignment?.vehiclePlate||live.vehiclePlate||'Rendszám nem ismert'):packing(row))+'</small></span><b data-state="'+(!live.stale&&live.status==='Rakodik'?'loading':'waiting')+'">'+esc(label)+'</b></button>';
  }
  window.renderWarehouseMap=function(){
    if(activeView!=='map')return;
    const warehouse=select.value;
    if(previousWarehouse!==warehouse){previousRamps=new Map();previousWarehouse=warehouse;}
    const couriers=attendanceMerged().filter(row=>row.courierId&&row.live&&(!row.live.stale||row.live.departureAssignment)&&(row.live.warehouse===warehouse||row.live.waitingWarehouse===warehouse||row.live.departureAssignment?.warehouse===warehouse));
    const loading=couriers.filter(row=>!row.live.stale&&row.live.warehouse===warehouse&&row.live.status==='Rakodik');
    const assigned=couriers.filter(row=>row.live.departureAssignment?.warehouse===warehouse&&!loading.includes(row));
    const waiting=couriers.filter(row=>!row.live.stale&&((row.live.warehouse===warehouse&&['Sorban vár','Túrára vár'].includes(row.live.status))||(row.live.waitingForRoute&&row.live.waitingWarehouse===warehouse)));
    const groups=new Map(),unknown=[];
    for(const row of [...loading,...assigned]){const ramp=loadDetails(row)?.ramp;if(!ramp){unknown.push(row);continue;}if(!groups.has(String(ramp)))groups.set(String(ramp),[]);groups.get(String(ramp)).push(row);}
    const ramps=[...groups.keys()].sort((a,b)=>a.localeCompare(b,'hu',{numeric:true})),shown=ramps.slice(0,4),other=ramps.slice(4),slots=Array.from({length:4},(_,i)=>shown[i]||null);
    if(selected&&!couriers.some(row=>String(row.courierId)===selected))selected='';
    map.querySelector('[data-warehouse-label]').textContent=warehouse;
    const stamp=couriers.map(row=>Date.parse(row.live.departureAssignment?.observedAt||row.live.at)).filter(Number.isFinite).sort((a,b)=>b-a)[0];
    $('#warehouse-ramp-freshness').textContent=(stamp?'Hub frissítve '+attendanceClock.format(new Date(stamp)):'Nincs igazolt friss adat')+(attendanceLive?.partial?' · részleges forrás':'');
    const known=Boolean(attendanceLive);
    $('#warehouse-ramp-metrics').innerHTML=[['Rakodik',loading.length,'loading'],['Túra kiosztva',assigned.length,'unknown'],['Várakozik',waiting.length,'waiting'],['Rámpa nem ismert',unknown.length,'unknown']].map(([label,count,state])=>'<div data-state="'+state+'"><span>'+label+'</span><strong>'+(known?count:'—')+'</strong></div>').join('');
    const unknownSlot=unknown.length?Math.min(shown.length,3):-1;
    $('#warehouse-docks').innerHTML=slots.map((ramp,index)=>'<div class="warehouse-dock">'+(ramp?'<strong class="warehouse-dock-title">Rámpaszakasz '+esc(ramp)+'</strong><div class="warehouse-dock-couriers">'+groups.get(ramp).map(row=>button(row,false,previousRamps.has(String(row.courierId))&&previousRamps.get(String(row.courierId))!==ramp)).join('')+'</div>':index!==unknownSlot?'<span class="warehouse-dock-empty">Nincs igazolt adat</span>':'')+(index===unknownSlot?'<strong class="warehouse-dock-title warehouse-dock-unknown">Rámpa nem ismert · szemléltető hely</strong><div class="warehouse-dock-couriers">'+unknown.map(row=>button(row,false)).join('')+'</div>':'')+'</div>').join('');
    $('#warehouse-waiting').innerHTML=waiting.length?waiting.map(row=>button(row,true,false,Boolean(row.live.waitingForRoute&&row.live.waitingWarehouse===warehouse))).join(''):'<p>Jelenleg nincs igazolt várakozó.</p>';
    $('#warehouse-unknown').innerHTML=unknown.length?unknown.map(row=>button(row,true)).join(''):'<p>Nincs ismert kiosztás hiányzó rámpaszakasszal.</p>';
    const extra=$('#warehouse-extra-docks');extra.hidden=!other.length;extra.innerHTML=other.length?'<h3>További kiosztott rámpaszakaszok</h3>'+other.map(ramp=>'<div><strong>Rámpaszakasz: '+esc(ramp)+'</strong>'+groups.get(ramp).map(row=>button(row,true)).join('')+'</div>').join(''):'';
    previousRamps=new Map(couriers.map(row=>[String(row.courierId),String(loadDetails(row)?.ramp||'')]));
    const chosen=couriers.find(row=>String(row.courierId)===selected),detail=$('#warehouse-courier-detail');
    if(!chosen){detail.innerHTML='<h3>♙ &nbsp; Futár részletei</h3><p>Válassz futárt az autóra kattintva.</p>';return;}
    const live=chosen.live,details=loadDetails(chosen),ramp=details?.ramp||'Nincs adat',updated=live.departureAssignment?.observedAt?c360Date(live.departureAssignment.observedAt):live.at?c360Date(live.at):'Nincs adat';
    const pair=(label,value)=>'<div class="warehouse-detail-row"><span>'+label+'</span><strong>'+esc(value)+'</strong></div>';
    const displayStatus=!live.stale&&live.status==='Rakodik'?'Rakodik':live.departureAssignment?(!live.stale&&live.routeActive?'Túra kiosztva · eltérő jelzés':'Túra kiosztva'):live.status;
    detail.innerHTML='<h3>♙ &nbsp; Futár részletei</h3><div class="warehouse-selected">'+van+'<div><strong>'+esc(chosen.courierName)+'</strong><span>'+esc(displayStatus)+'</span></div></div>'+
      pair('Futár',chosen.courierName)+pair('Túra',live.departureAssignment?.routeId?'#'+live.departureAssignment.routeId:'Nincs adat')+pair('Rendszám',live.departureAssignment?.vehiclePlate||live.vehiclePlate||'Nincs adat')+pair('Raktár',warehouse)+pair('Kiosztott rámpaszakasz',ramp)+pair('Rakodnivaló',packing(chosen))+(details?.counts||[]).map(item=>pair(item.label,item.value)).join('')+(details?.times||[]).map(item=>pair(item.label,item.value)).join('')+pair('Utolsó frissítés',updated)+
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
