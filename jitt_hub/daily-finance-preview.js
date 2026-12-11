let dailyPublishDialog;
function dailyPublicationDialog(){
  if(dailyPublishDialog)return dailyPublishDialog;
  dailyPublishDialog=document.createElement('dialog');
  dailyPublishDialog.className='c360-profile-dialog daily-publication-dialog';
  dailyPublishDialog.innerHTML=`<header><div><p class="crumb">PWA · PUBLIKÁLÁS</p><h2 data-publish-title></h2></div><button type="button" class="c360-button" data-publish-close>Bezárás</button></header>
    <form><p data-publish-month></p><div class="daily-publication-fields">
      <label>Elszámolás forrása<select name="source"><option value="excel">Hub Excel</option><option value="api">Hub API</option><option value="devtest">DevTest mentett elszámolás</option></select></label>
      <label>Megjelenítési fázis<select name="phase"><option value="hidden">Rejtett a futár elől</option><option value="settlement_only">Csak megtekintés – elfogadás nélkül</option><option value="original">Elszámolás elfogadása, majd TIG</option><option value="settlement_and_tig">Elszámolás és TIG egyszerre</option></select></label>
    </div><p class="daily-publish-explanation">Csak ennek a futárnak az adott havi elszámolását állítod. Megjelenítéskor előbb mentjük a teljes snapshotot és a részleteket.</p>
    <p role="status" data-publish-result></p><footer><button type="submit" class="c360-button daily-publish-button">Snapshot mentése és beállítás alkalmazása</button></footer></form>`;
  document.body.append(dailyPublishDialog);
  dailyPublishDialog.querySelector('[data-publish-close]').onclick=()=>dailyPublishDialog.close();
  dailyPublishDialog.querySelector('form').onsubmit=async event=>{
    event.preventDefault();const form=event.target,button=form.querySelector('[type="submit"]'),status=form.querySelector('[data-publish-result]');
    button.disabled=true;status.textContent='Snapshot mentése…';
    try{await api('/api/pwa-finance-source',{method:'POST',body:JSON.stringify({month:dailyPublishDialog.dataset.month,courier:dailyPublishDialog.dataset.courier,source:form.elements.source.value,phase:form.elements.phase.value})});
      status.textContent=form.elements.phase.value==='hidden'?'Rejtve marad a futár előtt.':'Az elszámolás publikálva. A PWA a mentett snapshotot olvassa.';
      if(typeof loadDailyTasks==='function')await loadDailyTasks();
    }catch(error){status.textContent=error.message;}finally{button.disabled=false;}
  };
  return dailyPublishDialog;
}
async function openDailyPublication(id,name){
  const month=dailyTasksPayload?.settlementMonth;if(!month)return;
  const dialog=dailyPublicationDialog(),form=dialog.querySelector('form'),status=dialog.querySelector('[data-publish-result]');
  dialog.dataset.courier=id;dialog.dataset.month=month;
  dialog.querySelector('[data-publish-title]').textContent=name+' · #'+id;
  dialog.querySelector('[data-publish-month]').textContent=month+' · egyéni publikálás';
  form.elements.phase.value='hidden';form.elements.source.value='excel';
  const submit=form.querySelector('[type="submit"]');submit.disabled=true;status.textContent='Beállítások betöltése…';dialog.showModal();
  try{const result=await api('/api/pwa-finance-source?'+new URLSearchParams({month,courier:id}));
    if(dialog.dataset.courier!==id||dialog.dataset.month!==month)return;
    form.elements.phase.value=result.phase;form.elements.source.value=result.source;status.textContent=result.phase==='hidden'?'Jelenleg rejtett a futár elől.':'Jelenlegi fázis betöltve.';submit.disabled=false;
  }catch(error){status.textContent=error.message;}
}
document.addEventListener('click',async event=>{
  const publish=event.target.closest('[data-daily-publish]');
  if(publish){openDailyPublication(publish.dataset.dailyPublish,publish.dataset.courierName);return;}
  const toggle=event.target.closest('[data-daily-finance-toggle]');
  if(toggle){
    const id=toggle.dataset.dailyFinanceToggle,month=dailyTasksPayload?.settlementMonth;
    const row=document.querySelector(`[data-daily-finance-row="${id}"]`),target=row?.querySelector('[data-daily-finance-preview]');
    if(!row||!target||!month)return;
    row.hidden=!row.hidden;toggle.setAttribute('aria-expanded',String(!row.hidden));if(row.hidden)return;
    target.innerHTML='<p class="daily-preview-loading">Elszámolás és részletek betöltése…</p>';
    try{const result=await api('/api/pwa-finance-preview?'+new URLSearchParams({month,courier:id}));
      if(!target.isConnected||dailyTasksPayload?.settlementMonth!==month)return;
      target.innerHTML=result.row?`<header class="daily-inline-finance-head"><div><p class="crumb">${esc(month)} · ${esc(result.row.source)}</p><h3>${esc(result.row.courierName||id)} · havi elszámolás</h3></div><span class="tag">Admin előnézet</span></header>${renderHubExcelFinanceCards(result.row,month,{esc,huf},true,true)}`:'<p>Ehhez a hónaphoz nincs elszámolási adat ennél a futárnál.</p>';
    }catch(error){if(target.isConnected)target.innerHTML=`<p role="alert">${esc(error.message)}</p>`;}
    return;
  }
  const card=event.target.closest('[data-daily-finance-card]');if(!card)return;
  const root=card.closest('[data-daily-finance-preview]');if(!root)return;
  const key=card.dataset.dailyFinanceCard,template=[...root.querySelectorAll('template[data-daily-finance-template]')].find(item=>item.dataset.dailyFinanceTemplate===key);
  if(!template)return;
  let dialog=document.querySelector('#daily-finance-detail-dialog');
  if(!dialog){
    dialog=document.createElement('dialog');dialog.id='daily-finance-detail-dialog';
    dialog.className='c360-profile-dialog daily-finance-detail-dialog';dialog.setAttribute('aria-labelledby','daily-finance-detail-title');
    dialog.innerHTML='<header><h2 id="daily-finance-detail-title"></h2><form method="dialog"><button type="submit" class="c360-button" autofocus>Bezárás</button></form></header><div class="daily-finance-breakdown" data-daily-finance-modal-body></div>';
    document.body.append(dialog);
    dialog.addEventListener('close',()=>{dialog.originCard?.focus({preventScroll:true});});
  }
  dialog.originCard=card;
  dialog.querySelector('#daily-finance-detail-title').textContent=card.querySelector('span').textContent;
  const body=dialog.querySelector('[data-daily-finance-modal-body]');body.replaceChildren(template.content.cloneNode(true));
  body.querySelector('h4')?.remove();dialog.showModal();

});
