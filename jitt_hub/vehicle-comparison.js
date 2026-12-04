const car360Labels={
  match:'Egyezik',different:'Eltérő autó','no-plan':'Nincs beosztás','no-actual':'Nincs rögzített túra',
  'no-plate':'Hiányzó rendszám',unlinked:'Futár nem azonosítható',
};
let car360Rows=[],car360Sequence=0,car360DateAscending=false;

function renderCar360(){
  const query=$('#car360-query').value.trim().toLocaleLowerCase('hu');
  const hubId=c360HubId(query);
  const plateQuery=query.replace(/[\s-]/g,'');
  const selected=$('#car360-filter').value;
  const rows=car360Rows.filter(row=>
    (!selected||row.status===selected)&&(hubId?String(row.courierId)===hubId:!query||
      `${row.courierName} ${row.courierId} ${row.warehouse||''}`.toLocaleLowerCase('hu').includes(query)||
      (plateQuery&&[...row.planned,...row.actual].some(item=>item.plate?.toLowerCase().includes(plateQuery)))));
  rows.sort((a,b)=>car360DateAscending?a.date.localeCompare(b.date):b.date.localeCompare(a.date));
  const planned=row=>row.planned.length?[...new Set(row.planned.map(item=>item.plate||item.label||'Rendszám nélkül'))].map(esc).join(', '):'—';
  const actual=row=>row.actual.length?[...new Set(row.actual.map(item=>item.plate||'Rendszám nélkül'))].map(esc).join(', '):'—';
  $('#car360-results').innerHTML=rows.length?c360Table(['Nap','Raktár','Futár','MűszakPro szerint','Rögzített túraautó','Egyezés'],rows.map(row=>[
    esc(row.date),esc(row.warehouse||'—'),row.courierId
      ? `<button type="button" class="c360-button" data-car360-courier="${esc(row.courierId)}" data-car360-day="${esc(row.date)}">${esc(row.courierName)} · #${esc(row.courierId)}</button>`
      : esc(row.courierName),planned(row),actual(row),esc(car360Labels[row.status]),
  ])):c360Missing('Nincs találat a kiválasztott szűrőkkel.');
  const dayHeader=$('#car360-results th');
  if(dayHeader){
    dayHeader.setAttribute('aria-sort',car360DateAscending?'ascending':'descending');
    const button=document.createElement('button');
    button.type='button';
    button.className='column-sort';
    button.dataset.car360Sort='';
    button.textContent=car360DateAscending?'Nap ↑':'Nap ↓';
    button.setAttribute('aria-label',car360DateAscending?'Nap rendezése csökkenő sorrendbe':'Nap rendezése növekvő sorrendbe');
    dayHeader.replaceChildren(button);
  }
  $('#car360-status').textContent=`${nf.format(rows.length)} sor · ${nf.format(rows.filter(row=>row.status==='different').length)} eltérő autó`;
}

async function loadCar360(){
  const sequence=++car360Sequence;
  const params=new URLSearchParams({from:$('#car360-from').value,to:$('#car360-to').value});
  $('#car360-status').textContent='Beosztások és túraautók betöltése…';
  $('#car360-results').replaceChildren();
  car360Rows=[];
  try{
    const {rows}=await api('/api/vehicle-comparison?'+params);
    if(sequence!==car360Sequence)return;
    car360Rows=rows;
    renderCar360();
  }catch(error){
    if(sequence===car360Sequence)$('#car360-status').textContent=error.message;
  }
}
function openCar360(){
  if(!$('#car360-from').value){
    const yesterday=new Date(c360Today()+'T12:00:00Z');
    yesterday.setUTCDate(yesterday.getUTCDate()-1);
    $('#car360-from').value=$('#car360-to').value=yesterday.toISOString().slice(0,10);
  }
  openCar360Calendar();
}
function clearCar360(){
  car360Sequence++;
  car360Rows=[];
  car360DateAscending=false;
  $('#car360-results').replaceChildren();
  $('#car360-status').textContent='';
  clearCar360Calendar();
}
document.addEventListener('DOMContentLoaded',()=>{
  $('#car360-form').onsubmit=event=>{event.preventDefault();loadCar360()};
  $('#car360-query').oninput=renderCar360;
  $('#car360-filter').onchange=renderCar360;
  $('#car360-results').onclick=event=>{
    if(event.target.closest('[data-car360-sort]')){
      car360DateAscending=!car360DateAscending;
      renderCar360();
      $('#car360-results [data-car360-sort]')?.focus();
      return;
    }
    const button=event.target.closest('[data-car360-courier]');
    if(button)openCourier360(button.dataset.car360Courier,{date:button.dataset.car360Day,backLabel:'Vissza a 360 Car nézethez'});
  };
});
