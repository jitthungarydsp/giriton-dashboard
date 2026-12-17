/* Monthly saved finance and attendance coverage. */
let financeImpactAttendanceCache = new Map(), financeImpactPending = new Map();
function financeImpactGroups(rows, mode) {
  const sum=field=>rows.reduce((n,r)=>n+Math.max(0,Number(r[field])||0),0);
  return mode==='income' ? [
    ['Alapdíj',sum('base'),'#4263eb'],['Borravaló',sum('tip'),'#3fa8bd'],
    ['Bónuszok',sum('bonus'),'#8a6cdb'],['Pozitív korrekció',sum('correctionIncome'),'#49ae78'],
  ] : [
    ['Autóhasználat',sum('vehicleFee'),'#4263eb'],['Telefon / eszköz',sum('deviceFee'),'#38aab8'],
    ['ATM / KP',sum('atm'),'#7566dc'],['Fizetéselőleg',sum('salaryAdvance'),'#e56762'],
    ['JITT malusz',sum('jittMalus'),'#d88851'],['Kifli malusz',sum('importedMalus'),'#e5b64e'],
    ['Korrekció / egyéb',sum('otherDeduction'),'#9aa4b6'],['Céltartalék',sum('reserve'),'#49ae78'],['Biztosítás',sum('insurance'),'#b06a95'],
  ];
}
function financeImpactDonut(id,legend,note,rows,mode,total,format,short) {
  const groups=financeImpactGroups(rows,mode),known=groups.reduce((n,x)=>n+x[1],0),difference=Number(total)-known;
  if(difference>0)groups.push(['Nem részletezett',difference,'#b7becc']);
  const sum=groups.reduce((n,x)=>n+x[1],0);let progress=0;
  document.querySelector(id).style.background=`conic-gradient(${sum?groups.map(([,v,color])=>{const from=progress;progress+=100*v/sum;return `${color} ${from}% ${progress}%`}).join(','):'#e9edf4 0 100%'})`;
  document.querySelector(id).dataset.total=sum?short(sum).replace(' ','\n'):'Nincs\nadat';
  document.querySelector(legend).innerHTML=groups.filter(x=>x[1]>0).map(([label,value,color])=>`<div class="legend-row"><i style="background:${color}"></i><span>${label}</span><b>${format(value)}</b></div>`).join('')||'<p>Nincs részletezhető tétel.</p>';
  const missing=mode==='expense'?rows.filter(r=>r.snapshotIsPublished&&(r.vehicleFee==null||r.deviceFee==null)).length:0;
  document.querySelector(note).textContent=[difference<0?`A részletezett tételek ${format(-difference)} összeggel meghaladják az összesítőt; egyeztetés szükséges.`:'',missing?`${missing} mentésben az autó vagy telefon díja nem szerepel külön; a nem részletezett összegben is lehet ilyen tétel.`:''].filter(Boolean).join(' ');
}
async function renderFinanceImpactHours(data,month,api,huf,nf) {
  const target=document.querySelector('#finance-impact-hourly');if(!target||!data||data.periodStart!==month+'-01')return;
  const selectedData=data;target.textContent='Jelenléti adatok betöltése…';
  try{
    const cached=financeImpactAttendanceCache.get(month);let payload=cached&&Date.now()-cached.at<60000?cached.payload:null;
    if(!payload){let pending=financeImpactPending.get(month);if(!pending){pending=api('/api/finance-attendance?month='+encodeURIComponent(month)).finally(()=>financeImpactPending.delete(month));financeImpactPending.set(month,pending);}payload=await pending;financeImpactAttendanceCache.set(month,{payload,at:Date.now()});}
    if(document.querySelector('#month').value!==month||selectedData!==window.financeImpactCurrentData)return;
    if(payload.periodStart!==month+'-01'||!Array.isArray(payload.rows))throw Error('Eltérő hónap vagy hiányos válasz.');
    const times=new Map(payload.rows.map(row=>[String(row.courierId),row]));
    const saved=(data.couriers||[]).filter(row=>row.snapshotIsPublished);
    const matched=saved.filter(row=>{const t=times.get(String(row.courierId));return row.financeIncomeAvailable&&t&&t.seconds>0&&!t.incomplete;});
    const seconds=matched.reduce((n,row)=>n+times.get(String(row.courierId)).seconds,0),income=matched.reduce((n,row)=>n+Number(row.income||0),0);
    target.innerHTML=seconds?`<strong>${huf(Math.round(income*3600/seconds))} / óra</strong><p>${huf(income)} bevétel ÷ ${nf.format(seconds/3600)} jelenléti óra · ${matched.length} / ${saved.length} mentett elszámolással rendelkező futár.</p><p>Becsekkolástól kicsekkolásig; a szünetek benne lehetnek. Hiányos vagy nem azonosítható jelenlétnél a futár nem szerepel az átlagban.</p>`:'<p>Nem áll rendelkezésre megfelelő pénzügyi és jelenléti adat az átlaghoz.</p>';
  }catch{if(document.querySelector('#month').value===month&&selectedData===window.financeImpactCurrentData)target.textContent='A jelenléti adatok most nem tölthetők be.';}
}
function renderFinanceImpact(data,month,api,huf,nf,short,visible) {
  if(!data)return;window.financeImpactCurrentData=data;
  const rows=data.couriers||[];
  financeImpactDonut('#finance-expense-all','#finance-expense-all-legend','#finance-expense-all-note',rows,'expense',data.totals?.deductions||0,huf,short);
  financeImpactDonut('#finance-income-all','#finance-income-all-legend','#finance-income-all-note',rows,'income',data.totals?.income||0,huf,short);
  if(visible)renderFinanceImpactHours(data,month,api,huf,nf);
}
