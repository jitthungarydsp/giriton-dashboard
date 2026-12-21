let dailyPublishDialog;
function financeWorkbenchState(target){
  return target.financeWorkbench||(target.matches('[data-c360-hub-excel-finance]')?courier360State.payload?.hubExcelFinance:null);
}
function dailyWorkbenchMarkup(result,includeTotal=true,grouped=false,efo=false){
  const {month,courier}=result;
  return result.row?`<header class="daily-inline-finance-head"><div>${grouped?'<h3>Havi összegek</h3>':''}<p class="crumb">${esc(month)} · ${esc(result.row.source)} · ${result.hasChanges?'Munkapéldány – még nincs publikálva':result.state==='snapshot'?'Mentett snapshot':result.state==='prepared'?'Előkészített snapshot – nem publikált':'Számítási előnézet'}</p><h3>${esc(result.row.courierName||courier)} · havi elszámolás</h3>${result.reference?`<p class="c360-source">Elszámolás azonosítója · ${esc(result.reference)}</p>`:''}</div><div class="daily-workbench-actions"><button type="button" class="c360-button" data-workbench-action="recalculate">Újraszámítás</button>${result.hasChanges?'<button type="button" class="c360-button" data-workbench-action="discard">Elvetés</button>':''}<button type="button" class="c360-button daily-publish-button" data-daily-publish="${esc(courier)}" data-courier-name="${esc(result.row.courierName||courier)}">Mentés és Publikálás</button></div></header>${result.row.expenseOnly?`<p class="c360-source">Csak kiadást tartalmazó elszámolás: a havi Excelben nincs túra vagy elszámolási sor; a rögzített előlegtartozás szerepel benne.</p>`:""}<p role="status" data-workbench-status></p>${renderHubExcelFinanceCards(result.row,month,{esc,huf,efo},includeTotal,true,grouped)}`:'<p>Ehhez a hónaphoz nincs elszámolási adat ennél a futárnál.</p>';
}
function renderDailyWorkbench(target,result){
  target.financeWorkbench=result;
  if(target.matches('[data-c360-hub-excel-finance]')){c360ApplyWorkbench(result);return;}
  target.innerHTML=dailyWorkbenchMarkup(result,false,true);
  dailyLoadInvoiceLabel(target,result);
}
async function dailyLoadInvoiceLabel(target,result){
  const button=target.querySelector('[data-finance-group="income"] [data-c360-finance-step="invoice_submit"]');
  if(!button)return;
  try{
    const p=await api('/api/courier360?'+new URLSearchParams({courier:result.courier,month:result.month,date:result.month+'-01'}));
    if(!target.isConnected||target.financeWorkbench!==result||String(p.courier?.id)!==String(result.courier)||p.periodStart!==result.month+'-01')return;
    if(p.payment?.efo){
      button.dataset.c360FinanceStep='invoice_payment';
      button.textContent='EFO · Kifizetés';
      target.querySelector('[data-c360-finance-step="invoice_check"]')?.remove();
      return;
    }
    if(result.month!=='2026-11')return;
    const doc=p.payment?.transfer?.document;
    if(!doc)return;
    button.textContent=doc.file_name||doc.title||'Feltöltött számla';
    button.dataset.c360InvoiceReview='';
    delete button.dataset.c360FinanceStep;
  }catch(error){button.title='A feltöltött számla neve nem tölthető be: '+error.message;}
}
async function dailyWorkbenchAction(target,action,item,phase){
  const state=financeWorkbenchState(target);
  const result=await api('/api/hub-finance-workbench',{method:'POST',body:JSON.stringify({month:state.month,courier:state.courier,revision:state.revision,action,item,phase})});
  renderDailyWorkbench(target,result);return result;
}
function dailyItemForm(root,key){
  const state=financeWorkbenchState(root),month=state.defaultMonth||state.month;
  const end=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10);
  const count=['orders','routes','normal_routes','highlighted_routes','express_normal_routes','express_highlighted_routes'].includes(key),text=key==='reserve_status';
  const form=document.createElement('form');form.className='daily-card-item-form';
  form.innerHTML=`<h3>Új tétel hozzáadása</h3><p>${count?'A mennyiség a darabszámot módosítja, a végösszeget nem.':text?'A szöveg a CT státuszát módosítja.':'Az összeg hozzáadódik a kártyához. Levonási kártyán a pozitív összeg levonást jelent.'} Mentéskor még csak a munkapéldány változik.</p><div class="daily-publication-fields"><label>${count?'Mennyiség':'Összeg (Ft)'}<input name="amount" type="number" step="${count?'1':'0.01'}" required ${text?'value="0" readonly':''}></label><label>Szöveges rész<textarea name="note" required maxlength="2000"></textarea></label><label>Érvényes ettől<input name="validFrom" type="date" value="${month}-01" required></label><label>Érvényes eddig<input name="validTo" type="date" value="${end}" required></label></div>${!count&&!text&&state.installmentsAvailable?'<label><input type="checkbox" name="split"> Havi részletekre bontás</label><label data-installment-options hidden>Havi részletek száma <input name="installments" type="number" min="2" max="24" step="1" value="2"></label>':''}<p data-validity-explanation>Az összeg minden érintett hónapban egyszer számít, időarányosítás nélkül.</p><p role="status"></p><footer><button type="submit" class="c360-button">Mentés</button></footer>`;
  const split=form.elements.split, options=form.querySelector('[data-installment-options]');
  if(split)split.onchange=()=>{options.hidden=!split.checked;form.elements.validTo.disabled=split.checked;form.querySelector('[data-validity-explanation]').textContent=split.checked?'Az összeg egyenlő havi részletekre oszlik; a forintmaradék az első hónapokra kerül. A kezdő dátum hónapja az első részlet.':'Az összeg minden érintett hónapban egyszer számít, időarányosítás nélkül.';};
  form.onsubmit=async event=>{
    event.preventDefault();const button=form.querySelector('button'),status=form.querySelector('[role="status"]');
    if(!split?.checked&&form.elements.validTo.value<form.elements.validFrom.value){status.textContent='A záró dátum nem lehet korábbi a kezdő dátumnál.';return;}
    const item={key,amount:Number(form.elements.amount.value),note:form.elements.note.value,validFrom:form.elements.validFrom.value,validTo:form.elements.validTo.value};
    if(split?.checked){item.installments=Number(form.elements.installments.value);if(!Number.isInteger(item.amount)||item.amount<=0||!Number.isInteger(item.installments)||item.installments<2||item.installments>24){status.textContent='Pozitív, egész forintösszeget és 2–24 havi részletet adj meg.';return;}}
    button.disabled=true;status.textContent='Tétel mentése…';
    try{await dailyWorkbenchAction(root,'add',item);document.querySelector('#daily-finance-detail-dialog')?.close();root.querySelector('[data-workbench-status]').textContent='Tétel mentve és újraszámolva a munkapéldányban. A futár még a korábbi snapshotot látja.';}
    catch(error){status.textContent=error.message;}finally{button.disabled=false;}
  };return form;
}
function dailySplitExistingForm(root,key){
  const state=financeWorkbenchState(root);
  if(!state.installmentsAvailable)return null;
  const choices=(state.row?.manualCardItems||[]).filter(item=>item.key===key&&item.id&&item.amountKind!=='count'&&Number(item.amount)!==0);
  if(!choices.length)return null;
  const form=document.createElement('form');form.className='daily-card-item-form';
  form.innerHTML=`<h3>Meglévő kézi tétel bontása</h3><p>Az eredeti tétel helyett havi részletek készülnek. Publikálásig a futár a korábbi elszámolást látja.</p><div class="daily-publication-fields"><label>Bontandó tétel<select name="itemId" required>${choices.map(item=>`<option value="${esc(item.id)}">${esc(item.label)} · ${esc(huf(item.amount))}</option>`).join('')}</select></label><label>Havi részletek száma<input name="installments" type="number" min="2" max="24" step="1" value="2" required></label></div><p>A bontás az elszámolási hónapban kezdődik, a forintmaradék az első hónapokra jut.</p><p role="status"></p><footer><button type="submit" class="c360-button">Tétel bontása</button></footer>`;
  form.onsubmit=async event=>{event.preventDefault();const button=form.querySelector('button'),status=form.querySelector('[role="status"]');
    button.disabled=true;status.textContent='Bontás mentése…';
    try{await dailyWorkbenchAction(root,'split_existing',{key,id:form.elements.itemId.value,installments:Number(form.elements.installments.value),validFrom:state.month+'-01'});document.querySelector('#daily-finance-detail-dialog')?.close();root.querySelector('[data-workbench-status]').textContent='A bontás a munkapéldányban van; publikálásig a futár a korábbi adatokat látja.';}
    catch(error){status.textContent=error.message;}finally{button.disabled=false;}
  };return form;
}
function dailyRemoveExistingForm(root,key){
  const state=financeWorkbenchState(root);
  const choices=(state.row?.manualCardItems||[]).filter(item=>item.key===key&&item.id);
  if(!choices.length)return null;
  const form=document.createElement('form');form.className='daily-card-item-form';
  form.innerHTML=`<h3>Kézi tétel törlése</h3><p>Az erre a hónapra érvényes kézi tétel törölhető. A változás először a munkapéldányban jelenik meg; a futár publikálásig a korábbi elszámolást látja.</p><label>Törlendő tétel<select name="itemId" required>${choices.map(item=>`<option value="${esc(item.id)}">${esc(item.label)} · ${item.amountKind==='count'?esc(item.quantity)+' db':esc(huf(item.amount))}</option>`).join('')}</select></label><p role="status"></p><footer><button type="submit" class="c360-button">Tétel törlése</button></footer>`;
  form.onsubmit=async event=>{event.preventDefault();const button=form.querySelector('button'),status=form.querySelector('[role="status"]');
    button.disabled=true;status.textContent='Tétel törlése…';
    try{await dailyWorkbenchAction(root,'remove_existing',{key,id:form.elements.itemId.value});document.querySelector('#daily-finance-detail-dialog')?.close();root.querySelector('[data-workbench-status]').textContent='A tétel a munkapéldányból törölve. A futár még a korábbi snapshotot látja.';}
    catch(error){status.textContent=error.message;}finally{button.disabled=false;}
  };return form;
}
function dailyPublicationDialog(){
  if(dailyPublishDialog)return dailyPublishDialog;
  dailyPublishDialog=document.createElement('dialog');
  dailyPublishDialog.className='c360-profile-dialog daily-publication-dialog';
  dailyPublishDialog.innerHTML=`<header><div><p class="crumb">PWA · PUBLIKÁLÁS</p><h2 data-publish-title></h2></div><button type="button" class="c360-button" data-publish-close>Bezárás</button></header>
    <form><p data-publish-month></p><div class="daily-publication-fields">
      <label>Elszámolás forrása<select name="source"><option value="excel">Hub Excel</option><option value="api">Hub API</option><option value="devtest">DevTest mentett elszámolás</option></select></label>
      <label>Megjelenítési fázis<select name="phase"><option value="hidden">Rejtett a futár elől</option><option value="settlement_only">Csak megtekintés – elfogadás nélkül</option><option value="original">Elszámolás elfogadása, majd TIG</option><option value="settlement_and_tig">Elszámolás és TIG egyszerre</option></select></label>
    </div><p class="daily-publish-explanation">Csak ennek a futárnak az adott havi elszámolását állítod. Megjelenítéskor előbb mentjük a teljes snapshotot és a részleteket.</p>
    <p role="status" data-publish-result></p><footer><button type="submit" class="c360-button daily-publish-button">Mentés és Publikálás</button></footer></form>`;
  document.body.append(dailyPublishDialog);
  dailyPublishDialog.querySelector('[data-publish-close]').onclick=()=>dailyPublishDialog.close();
  dailyPublishDialog.querySelector('form').onsubmit=async event=>{
    event.preventDefault();const form=event.target,button=form.querySelector('[type="submit"]'),status=form.querySelector('[data-publish-result]');
    if(button.disabled)return;
    const dialog=dailyPublishDialog,session=dialog.session;
    const {month,courier}=dialog.dataset,targetView=dialog.workbenchTarget;
    const {phase,source}=form.elements,locked=source.disabled;
    const state=dialog.workbench;
    if(state?.hasChanges&&phase.value==='hidden'){
      status.textContent='Publikáláshoz válassz látható megjelenítési fázist.';
      phase.focus();return;
    }
    button.disabled=phase.disabled=source.disabled=true;
    status.textContent='Snapshot mentése…';
    let saved=false;
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),60000);
    try{
      const draft=state?.hasChanges;
      const payload=draft
        ?{month,courier,action:'publish',revision:state.revision,phase:phase.value}
        :{month,courier,source:source.value,phase:phase.value};
      const result=await api(draft?'/api/hub-finance-workbench':'/api/pwa-finance-source',{
        method:'POST',body:JSON.stringify(payload),signal:controller.signal
      });
      saved=true;
      if(dialog.session!==session)return;
      dialog.workbench=null;
      status.textContent=phase.value==='hidden'?'Rejtve marad a futár előtt.':'Az elszámolás publikálva. A PWA a mentett snapshotot olvassa.';
      if(draft){
        const target=targetView||document.querySelector(`[data-daily-finance-preview="${courier}"]`);
        if(target?.isConnected)renderDailyWorkbench(target,result);
      }
      if(targetView?.matches('[data-c360-hub-excel-finance]')){
        const p=courier360State.payload;
        if(String(p?.courier.id)===dailyPublishDialog.dataset.courier&&p.periodStart.slice(0,7)===dailyPublishDialog.dataset.month)await loadCourier360();
      }else if(typeof loadDailyTasks==='function'){
        const expanded=[...document.querySelectorAll('[data-daily-finance-preview]')].filter(el=>el.closest('tr')?.hidden===false&&el.financeWorkbench).map(el=>el.financeWorkbench);
        await loadDailyTasks();
        for(const entry of expanded){
          if(dailyTasksPayload?.settlementMonth!==entry.month)continue;
          const target=document.querySelector(`[data-daily-finance-preview="${entry.courier}"]`);if(!target)continue;
          const latest=await api('/api/hub-finance-workbench?'+new URLSearchParams({month:entry.month,courier:entry.courier}));
          const row=target.closest('tr');if(!row)continue;
          row.hidden=false;renderDailyWorkbench(target,latest);
          document.querySelector(`[data-daily-finance-toggle="${entry.courier}"]`)?.setAttribute('aria-expanded','true');
        }
      }
    }catch(error){
      if(dialog.session!==session)return;
      if(saved)status.textContent+=' A nézet frissítése sikertelen. Töltsd újra az oldalt.';
      else if(controller.signal.aborted||error instanceof TypeError){
        status.textContent='A mentés eredménye bizonytalan. Újrapróbálás előtt töltsd újra az oldalt és ellenőrizd az elszámolást.';
      }else{
        status.textContent='Mentési hiba – '+error.message;
        button.disabled=phase.disabled=false;source.disabled=locked;
      }
    }finally{clearTimeout(timer);}
  };
  return dailyPublishDialog;
}
async function openDailyPublication(id,name,month=dailyTasksPayload?.settlementMonth,target=null){
  if(!month)return;
  const dialog=dailyPublicationDialog(),form=dialog.querySelector('form'),status=dialog.querySelector('[data-publish-result]');
  const session=dialog.session=Symbol();
  form.elements.phase.disabled=false;
  dialog.dataset.courier=id;dialog.dataset.month=month;
  dialog.workbenchTarget=target;
  dialog.querySelector('[data-publish-title]').textContent=name+' · #'+id;
  dialog.querySelector('[data-publish-month]').textContent=month+' · egyéni publikálás';
  dialog.workbench=null;form.elements.phase.value='hidden';form.elements.source.value='excel';form.elements.source.disabled=false;
  const submit=form.querySelector('[type="submit"]');submit.disabled=true;status.textContent='Beállítások betöltése…';dialog.showModal();
  try{const [result,state]=await Promise.all([api('/api/pwa-finance-source?'+new URLSearchParams({month,courier:id})),api('/api/hub-finance-workbench?'+new URLSearchParams({month,courier:id}))]);
    if(dialog.session!==session)return;
    dialog.workbench=state;
    form.elements.phase.value=result.phase;form.elements.source.value=state.hasChanges?state.source:result.source;form.elements.source.disabled=!!state.hasChanges;status.textContent=state.hasChanges?'A munkapéldány új összege és részletei kerülnek a snapshotba. Válassz megjelenítési fázist.':result.phase==='hidden'?'Jelenleg rejtett a futár elől.':'Jelenlegi fázis betöltve.';submit.disabled=false;
  }catch(error){if(dialog.session===session)status.textContent=error.message;}
}
document.addEventListener('click',async event=>{
  const action=event.target.closest('[data-workbench-action]');
  if(action){const target=action.closest('[data-daily-finance-preview],[data-c360-hub-excel-finance]');if(!target)return;const status=target.querySelector('[data-workbench-status]');action.disabled=true;
    try{await dailyWorkbenchAction(target,action.dataset.workbenchAction);target.querySelector('[data-workbench-status]').textContent=action.dataset.workbenchAction==='discard'?'Módosítások elvetve. '+(target.financeWorkbench.state==='snapshot'?'Az utolsó mentett snapshot látható.':'Még nincs mentett snapshot; a számítási előnézet látható.'):'Az újraszámolt munkapéldány látható.';}catch(error){status.textContent=error.message;action.disabled=false;}return;}
  const publish=event.target.closest('[data-daily-publish]');
  if(publish){const target=publish.closest('[data-daily-finance-preview],[data-c360-hub-excel-finance]');openDailyPublication(publish.dataset.dailyPublish,publish.dataset.courierName,target?financeWorkbenchState(target).month:undefined,target);return;}
  const toggle=event.target.closest('[data-daily-finance-toggle]');
  if(toggle){
    const id=toggle.dataset.dailyFinanceToggle,month=dailyTasksPayload?.settlementMonth;
    const row=document.querySelector(`[data-daily-finance-row="${id}"]`),target=row?.querySelector('[data-daily-finance-preview]');
    if(!row||!target||!month)return;
    row.hidden=!row.hidden;toggle.setAttribute('aria-expanded',String(!row.hidden));if(row.hidden)return;
    target.innerHTML='<p class="daily-preview-loading">Elszámolás és részletek betöltése…</p>';
    try{const result=await api('/api/hub-finance-workbench?'+new URLSearchParams({month,courier:id}));
      if(!target.isConnected||dailyTasksPayload?.settlementMonth!==month)return;
      renderDailyWorkbench(target,result);
    }catch(error){if(target.isConnected)target.innerHTML=`<p role="alert">${esc(error.message)}</p>`;}
    return;
  }
  const card=event.target.closest('[data-daily-finance-card]');if(!card)return;
  const root=card.closest('[data-daily-finance-preview],[data-c360-hub-excel-finance]');if(!root)return;
  const key=card.dataset.dailyFinanceCard,template=[...root.querySelectorAll('template[data-daily-finance-template]')].find(item=>item.dataset.dailyFinanceTemplate===key);
  if(!template)return;
  let dialog=document.querySelector('#daily-finance-detail-dialog');
  if(!dialog){
    dialog=document.createElement('dialog');dialog.id='daily-finance-detail-dialog';
    dialog.className='c360-profile-dialog daily-finance-detail-dialog';dialog.setAttribute('aria-labelledby','daily-finance-detail-title');
    dialog.innerHTML='<header><h2 id="daily-finance-detail-title"></h2><form method="dialog"><button type="submit" class="c360-button" autofocus>Bezárás</button></form></header><div class="daily-finance-breakdown" data-daily-finance-modal-body></div>';
    document.body.append(dialog);
    dialog.addEventListener('close',()=>{const card=dialog.originCard,root=dialog.workbenchRoot;
      const replacement=[...(root?.querySelectorAll('[data-daily-finance-card]')||[])].find(button=>button.dataset.dailyFinanceCard===card?.dataset.dailyFinanceCard);
      (card?.isConnected?card:replacement)?.focus({preventScroll:true});});
  }
  dialog.originCard=card;
  dialog.workbenchRoot=root;
  dialog.querySelector('#daily-finance-detail-title').textContent=card.querySelector('span').textContent;
  const body=dialog.querySelector('[data-daily-finance-modal-body]');body.replaceChildren(template.content.cloneNode(true));
  body.querySelector('h4')?.remove();
  if(key==='salary_advance' && root.matches('[data-c360-hub-excel-finance]') && typeof c360OpenAdvance==='function'){
    const reschedule=document.createElement('button');reschedule.type='button';reschedule.className='c360-button';reschedule.textContent='Fizetési előleg átütemezése';
    reschedule.addEventListener('click',()=>{dialog.close();c360OpenAdvance();});body.append(reschedule);
  }
  const removeForm=dailyRemoveExistingForm(root,key);if(removeForm)body.append(removeForm);
  const splitForm=dailySplitExistingForm(root,key);if(splitForm)body.append(splitForm);body.append(dailyItemForm(root,key));if(!dialog.open)dialog.showModal();

});
