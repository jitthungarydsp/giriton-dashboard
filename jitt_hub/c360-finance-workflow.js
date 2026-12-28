function c360FinanceContext(p){return String(p.courier.id)+':'+p.periodStart;}
function c360ActiveFinanceStep(p){return courier360State.financeStepContext===c360FinanceContext(p)?courier360State.financeStep||'settlement':'settlement';}
function c360FinanceDocument(p,d){return `<a class="c360-button" href="/api/courier360-document?${new URLSearchParams({courier:p.courier.id,id:d.id})}" target="_blank" rel="noopener">${esc(d.title||d.file_name||'Dokumentum')} ↗</a>`;}
function c360FinanceWorkflowMarkup(p,step){
  if(p.payment?.efo&&['invoice_submit','invoice_check'].includes(step))step='invoice_payment';
  if(step==='pwa_settlement')return c360PwaSettlementMarkup(p);
  const data=p.financeWorkflow||{snapshotId:p.financeSnapshot?.id,hasDraft:!!p.hubExcelFinance?.hasChanges},payment=p.payment||{},closed=payment.closed||p.workflowStates?.invoice_payment?.status==='done';
  const heading={tig:'TIG – Teljesítésigazolás',invoice_submit:'Számlafeltöltés',invoice_check:'Számlaellenőrzés',invoice_payment:'Kifizetés'}[step];
  const context=`<p class="c360-source">${esc(p.courier.name||p.courier.id)} · #${esc(p.courier.id)} · ${esc(p.periodStart.slice(0,7))}</p>`;
  const status='<p role="status" data-c360-workflow-status></p>';
  if(p.financeWorkflowError&&step==='tig')return `<article class="panel"><h3>${heading}</h3>${context}<p role="alert">${esc(p.financeWorkflowError)}</p><button class="c360-button" data-c360-workflow-action="overview">Újratöltés</button>${status}</article>`;
  if(!p.financeWorkflow&&step==='tig')return `<article class="panel"><h3>${heading}</h3>${context}<p role="status">A havi folyamat adatainak betöltése…</p></article>`;
  const changed=!!p.hubExcelFinance?.snapshotId&&p.hubExcelFinance.snapshotId!==p.financeSnapshot?.id;
  const ready=(!!p.financeWorkflow||step==='invoice_payment')&&!!data.snapshotId&&data.snapshotId===p.financeSnapshot?.id&&!changed&&!data.hasDraft&&!p.hubExcelFinance?.hasChanges&&!closed;
  const warning=data.hasDraft||p.hubExcelFinance?.hasChanges?'Előbb publikáld vagy vesd el a munkapéldány módosításait.':!data.snapshotId?'Előbb ments és publikálj egy teljes elszámolást.':changed||data.snapshotId!==p.financeSnapshot?.id?'Új snapshot érkezett. Frissítsd az adatlapot.':closed?'A kifizetés lezárva; a dokumentumok megtekinthetők.':'';
  const intro=`<h3>${heading}</h3>${context}${!p.financeWorkflow&&step!=='invoice_payment'?'<p class="c360-source">A mentett adatok láthatók; a számlázási feltételek ellenőrzése folyamatban…</p>':''}${p.financeWorkflowError&&step!=='tig'?`<p role="alert">${esc(p.financeWorkflowError)}</p><button class="c360-button" data-c360-workflow-action="overview">Újratöltés</button>`:''}${warning?`<p class="notice">${warning}</p>`:''}`;
  const requirements=data.invoiceRequirements||{transferGrossHuf:payment.transfer?.expectedHuf,cashGrossHuf:payment.cash?.expectedHuf,requiresCashInvoice:Number(payment.cash?.expectedHuf)>1000};
  if(step==='tig'){
    const docs=(p.documents||[]).filter(d=>['tig','performance_certificate'].includes(d.document_type));
    return `<article class="panel">${intro}<p>Elfogadás: ${p.workflowStates?.tig?.status==='done'?'Elfogadva':'Elfogadásra vár'}</p>${docs.map(d=>c360FinanceDocument(p,d)).join(' ')}${data.tigPreviewHtml?'<iframe class="c360-tig-preview" data-c360-tig-preview title="A futár Teljesítés-összesítő nézete" sandbox="allow-scripts allow-same-origin allow-downloads" referrerpolicy="no-referrer"></iframe>':'<p>A futár TIG-előnézetéhez a PWA-kiszolgálót frissíteni kell.</p>'}<p>A TIG a mentett elszámolásból készül. A generálás nem jelenti a futár elfogadását.</p><button type="button" class="c360-button" data-c360-workflow-action="generate_tig" ${!ready||p.workflowStates?.settlement?.status!=='done'?'disabled':''}>TIG generálása</button>${status}</article>`;
  }
  if(step==='invoice_submit'){
    const docs=(p.documents||[]).filter(d=>['invoice','cash_invoice','kp_invoice'].includes(d.document_type)||String(d.document_type).endsWith(':invoice'));
    return `<article class="panel">${intro}<p>Bevételi számla: ${requirements.transferGrossHuf==null?'—':huf(requirements.transferGrossHuf)}${p.periodStart==='2026-11-01'?'':(' · KP-s számla: '+(requirements.requiresCashInvoice?huf(requirements.cashGrossHuf):'Nem szükséges'))}</p><div class="c360-finance-document-list">${docs.map(d=>c360FinanceDocument(p,d)).join(' ')||'<p>Még nincs feltöltött számla.</p>'}</div><form data-c360-invoice-upload><fieldset ${!ready?'disabled':''}><div class="daily-publication-fields"><label>Számla típusa<select name="invoiceMode"><option value="transfer">Átutalásos számla</option>${p.periodStart==='2026-11-01'?'':('<option value="cash" '+(requirements.requiresCashInvoice?'':'disabled')+'>KP-s számla</option>')}</select></label><label>Számlaszám<input name="invoiceNumber" required maxlength="120"></label><label>Bruttó összeg (Ft)<input name="grossAmount" type="number" min="1" step="1" required></label><label>Számlafájl (legfeljebb 10 MB)<input name="invoice_file" type="file" accept=".pdf,.xml,.png,.jpg,.jpeg" required></label></div><label>Feltöltés indoka<textarea name="note" required maxlength="500"></textarea></label><p>A feltöltést a futár nevében, adminisztrátorként rögzítjük. A számla külön ellenőrzésre kerül.</p><button type="submit" class="c360-button">Számla feltöltése</button></fieldset>${status}</form></article>`;
  }
  if(step==='invoice_check'){
    const validation=courier360State.financeValidation;
    const checks=validation?.context===c360FinanceContext(p)&&validation.snapshotId===data.snapshotId?validation.result?.validation:null;
    const compare=(item={},expected)=>{const actual=item.actualHuf,difference=actual!=null&&expected!=null?actual-expected:null;return {...item,expectedHuf:expected,differenceHuf:difference,result:!item.document?(expected===0?'not_required':'missing'):difference==null?'unknown':Math.abs(difference)<=1?'match':'mismatch'};};
    return `<article class="panel">${intro}<div class="c360-two">${paymentInvoiceCard(p,p.periodStart==='2026-11-01'?'Bevételi számla':'Átutalásos számla',compare(payment.transfer,requirements.transferGrossHuf))}${p.periodStart==='2026-11-01'?'':paymentInvoiceCard(p,'KP-s számla',compare(payment.cash,requirements.requiresCashInvoice?requirements.cashGrossHuf:0))}</div><button type="button" class="c360-button" data-c360-workflow-action="recheck_invoice" ${!ready||!payment.transfer?.document?'disabled':''}>${p.periodStart==='2026-11-01'?'Ellenőrzés és jóváhagyás':'Legújabb számlák ellenőrzése'}</button>${p.periodStart==='2026-11-01' ? `<form data-c360-invoice-reject><label>Javítás indoka<textarea name="note" required maxlength="1000"></textarea></label><button type="submit" class="c360-button" ${!ready||!payment.transfer?.document?'disabled':''}>Javítást kérek</button>${status}</form>` : ''}${checks?`<h4>${checks.ok?'Az ellenőrzés sikeres':'Javítandó számlaadatok'}</h4>${c360Table(['Ellenőrzés','Eredmény','Részletek'],(checks.checks||[]).map(r=>[esc(r.title),esc(r.status),esc(r.detail||'')]))}`:''}${status}</article>`;
  }
  return `<article class="panel">${intro}<dl class="payment-values">${[['Kifizetendő',payment.amountHuf==null?'—':huf(payment.amountHuf)],['Kedvezményezett',payment.recipientName],['Bankszámlaszám',payment.bankAccount],['Számlaszám',payment.efo?'EFO – nem szükséges':payment.invoiceNumber],['Közlemény',payment.paymentNote],['Rögzítve',payment.closedAt?c360Date(payment.closedAt):'Nincs rögzítve']].map(([label,value])=>`<div><dt>${label}</dt><dd>${esc(value||'Nincs megadva')}</dd></div>`).join('')}</dl>${(payment.blockingReasons||[]).length?`<ul>${payment.blockingReasons.map(reason=>`<li>${esc(reason)}</li>`).join('')}</ul>`:''}<form data-c360-payment-record><label>Rögzítés megjegyzése (tartalmazza a kifizetendő összeget)<textarea name="note" required maxlength="2000" ${!ready||!payment.canClose?'disabled':''}></textarea></label><p>A gomb az elvégzett kifizetést rögzíti az elszámolási folyamatban.</p><button type="submit" class="c360-button" ${!ready||!payment.canClose?'disabled':''}>Kifizetés rögzítése</button>${status}</form>${paymentHistory(payment)}</article>`;
}
function c360RenderWorkflowPanel(p){
  if(courier360State.payload!==p||(courier360State.tab!=='finance'&&!document.querySelector('#c360-section-finance[data-loaded=true]')))return;
  const panel=document.querySelector('[data-c360-workflow-panel]');if(panel)panel.innerHTML=c360FinanceWorkflowMarkup(p,c360ActiveFinanceStep(p));
  c360MountTigPreview(p);
  c360MountSettlementPreview(p);
}
function c360PwaSettlementMarkup(p){
  const data=p.pwaSettlementPreview;
  return `<article class="panel"><header class="daily-inline-finance-head"><div><h3>PWA – Elszámolás</h3><p class="c360-source">${esc(p.courier.name||p.courier.id)} · #${esc(p.courier.id)} · ${esc(p.periodStart.slice(0,7))}</p></div><button type="button" class="c360-button" data-c360-pwa-settlement-refresh>Frissítés</button></header>${p.pwaSettlementError?`<p role="alert">${esc(p.pwaSettlementError)}</p>`:!data?'<p role="status">A PWA elszámolás betöltése…</p>':`${data.phase==='hidden'?'<p class="notice">Ez a hónap jelenleg rejtett a futár előtt.</p>':''}<p class="c360-source">A PWA mentett elszámolásának előnézete. A megtekintés nem módosít elfogadást vagy publikálást.</p><iframe class="c360-tig-preview" data-c360-settlement-preview title="A futár PWA elszámolása" sandbox="allow-scripts allow-same-origin" referrerpolicy="no-referrer"></iframe>`}</article>`;
}
function c360MountSettlementPreview(p){
  if(courier360State.payload!==p||(courier360State.tab!=='finance'&&!document.querySelector('#c360-section-finance[data-loaded=true]'))||c360ActiveFinanceStep(p)!=='pwa_settlement')return;
  const frame=document.querySelector('[data-c360-settlement-preview]');if(frame&&p.pwaSettlementPreview?.settlementPreviewHtml&&!frame.srcdoc)frame.srcdoc=p.pwaSettlementPreview.settlementPreviewHtml;
}
async function c360LoadPwaSettlement(p,force=false){
  if(p.pwaSettlementLoading)return p.pwaSettlementPending;
  if(!force&&p.pwaSettlementPreview){c360MountSettlementPreview(p);return;}
  p.pwaSettlementLoading=true;
  return p.pwaSettlementPending=(async()=>{
    try{p.pwaSettlementPreview=await api('/api/courier360-finance-workflow',{method:'POST',body:JSON.stringify({action:'settlement_preview',courierId:String(p.courier.id),month:p.periodStart.slice(0,7)})});p.pwaSettlementError='';}
    catch(error){p.pwaSettlementError=error.message;}finally{p.pwaSettlementLoading=false;}
    c360RenderWorkflowPanel(p);
  })();
}
function c360MountTigPreview(p){
  if(courier360State.payload!==p||(courier360State.tab!=='finance'&&!document.querySelector('#c360-section-finance[data-loaded=true]'))||c360ActiveFinanceStep(p)!=='tig')return;
  const frame=document.querySelector('[data-c360-tig-preview]');if(frame&&p.financeWorkflow?.tigPreviewHtml&&!frame.srcdoc)frame.srcdoc=p.financeWorkflow.tigPreviewHtml;
}
async function c360LoadFinanceWorkflow(p,force=false){
  if((courier360State.tab==='finance'||!!document.querySelector('#c360-section-finance[data-loaded=true]'))&&c360ActiveFinanceStep(p)==='pwa_settlement')return c360LoadPwaSettlement(p,force);
  if(p.financeWorkflowLoading){await p.financeWorkflowPending;if(c360ActiveFinanceStep(p)==='tig'&&p.financeWorkflow&&!p.financeWorkflow.tigPreviewHtml)return c360LoadFinanceWorkflow(p);return;}
  if((courier360State.tab!=='finance'&&!document.querySelector('#c360-section-finance[data-loaded=true]'))||c360ActiveFinanceStep(p)==='settlement')return;
  if(c360ActiveFinanceStep(p)==='invoice_payment')return;
  const needPreview=c360ActiveFinanceStep(p)==='tig';
  if(!force&&p.financeWorkflow&&(!needPreview||p.financeWorkflow.tigPreviewHtml)){c360MountTigPreview(p);return;}
  p.financeWorkflowLoading=true;
  return p.financeWorkflowPending=(async()=>{
  try{p.financeWorkflow={...p.financeWorkflow,...await api('/api/courier360-finance-workflow',{method:'POST',body:JSON.stringify({action:'overview',includeTigPreview:needPreview,courierId:String(p.courier.id),month:p.periodStart.slice(0,7)})})};p.financeWorkflowError='';}
  catch(error){p.financeWorkflowError=error.message;}finally{p.financeWorkflowLoading=false;}
  c360RenderWorkflowPanel(p);
  })();
}
async function c360RunWorkflowAction(action,form,button){
  const p=courier360State.payload;if(!p)return;
  const status=(form||button.closest('[data-c360-workflow-panel]')).querySelector('[data-c360-workflow-status]');
  button.disabled=true;status.textContent='Művelet folyamatban…';
  try{
    const payload={action,courierId:String(p.courier.id),month:p.periodStart.slice(0,7),snapshotId:p.financeWorkflow?.snapshotId};let options;
    if(action==='upload_invoice'){
      const file=form.elements.invoice_file.files[0];if(!file||file.size>10*1024*1024)throw Error('Legfeljebb 10 MB méretű számlát válassz.');
      Object.assign(payload,{invoiceMode:form.elements.invoiceMode.value,invoiceNumber:form.elements.invoiceNumber.value,grossAmount:form.elements.grossAmount.value,note:form.elements.note.value});
      const body=new FormData();body.set('payload',JSON.stringify(payload));body.set('invoice_file',file);options={method:'POST',body};
    }else{
      if(action==='reject_invoice')payload.note=form.elements.note.value;
      options={method:'POST',body:JSON.stringify(payload)};
    }
    const result=action==='record_payment'?await api('/api/courier360-payment-close',{method:'POST',body:JSON.stringify({courierId:payload.courierId,month:payload.month,snapshotId:p.payment.snapshotId,note:form.elements.note.value})}):await api('/api/courier360-finance-workflow',options);
    if(result.validation)courier360State.financeValidation={context:c360FinanceContext(p),snapshotId:payload.snapshotId,result};
    if(courier360State.payload!==p)return;
    await loadCourier360();
    await c360LoadFinanceWorkflow(courier360State.payload);
    const output=document.querySelector('[data-c360-workflow-status]');if(output)output.textContent=result.message||(result.validation?(result.validation.ok?'A számlaellenőrzés sikeres.':'A számlán javítandó tételek vannak.'):'A művelet mentve.');
  }catch(error){status.textContent=error.message;button.disabled=false;}
}
function c360OpenExpenseInvoices(p, type = 'expense') {
  type = type === 'device' ? 'device' : 'expense';
  const heading = type === 'device' ? 'Eszközhasználati díj számlái' : 'Kiadási számlák';
  const params = new URLSearchParams({courier:p.courier.id,month:p.periodStart.slice(0,7)});
  const url = '/api/courier360-expense-invoices?' + params;
  const dialog = document.createElement('dialog');
  dialog.className = 'c360-profile-dialog c360-expense-invoice-dialog';
  dialog.setAttribute('aria-labelledby','c360-expense-invoice-title');
  dialog.innerHTML = `<header><h2 id="c360-expense-invoice-title">${heading}</h2>
      <button type="button" class="c360-button" data-expense-close>Bezárás</button></header>
    <p class="c360-source">${esc(p.courier.name||p.courier.id)} · ${esc(monthLabel(p.periodStart.slice(0,7)))}</p>
    <form><label>Számla sorszáma<input name="invoice_number" maxlength="120" required></label><label>Számlafájl (PDF, legfeljebb 10 MB)
      <input type="file" name="invoice_file" accept="application/pdf,.pdf" required>
    </label><div><button type="submit" class="c360-button">Számla feltöltése</button></div></form>
    <p role="status"></p><div data-expense-files></div>`;
  const form = dialog.querySelector('form');
  const status = dialog.querySelector('[role="status"]');
  const close = dialog.querySelector('[data-expense-close]');
  const submit = form.querySelector('button');
  const files = dialog.querySelector('[data-expense-files]');
  const reload = async () => {
    try {
      const result = await api(url);
      const list = document.createElement('ul');
      const selected = result.files.filter(invoice => (invoice.type || 'expense') === type);
      for (const invoice of selected) {
        const row = list.appendChild(document.createElement('li'));
        const link = row.appendChild(document.createElement('a'));
        link.href = url + '&file=' + encodeURIComponent(invoice.file);
        link.textContent = invoice.name;
        const field=row.appendChild(document.createElement('input'));field.value=invoice.invoiceNumber||'';field.placeholder='Számla sorszáma';field.maxLength=120;field.setAttribute('aria-label','Számla sorszáma: '+invoice.name);
        const save=row.appendChild(document.createElement('button'));save.type='button';save.textContent='Sorszám mentése';save.onclick=async()=>{save.disabled=true;try{await api(url,{method:'POST',body:JSON.stringify({action:'saveInvoiceNumber',file:invoice.file,invoiceNumber:field.value})});status.textContent='A számlaszám mentve.';}catch(error){status.textContent=error.message;}finally{save.disabled=false;}};
      }
      files.replaceChildren(list);
      if (!selected.length) files.textContent = 'Ehhez a típushoz még nincs feltöltött számla.';
    } catch (error) {
      files.textContent = error.message;
    }
  };
  form.onsubmit = async event => {
    event.preventDefault();
    close.disabled = submit.disabled = true;
    status.textContent = 'Feltöltés…';
    try {
      const data = new FormData(form);
      data.set('invoice_type', type);
      const result = await api(url,{method:'POST',body:data});
      form.reset();
      status.textContent = result.emailWarning || 'A számla feltöltve; az értesítés sorba állítva.';
      await reload();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      close.disabled = submit.disabled = false;
    }
  };
  close.onclick = () => dialog.close();
  dialog.addEventListener('cancel', event => { if (submit.disabled) event.preventDefault(); });
  dialog.addEventListener('close', () => dialog.remove(), {once:true});
  document.body.append(dialog);
  dialog.showModal();
  reload();
}

document.addEventListener('click',async event=>{
  const dailyRoot=event.target.closest('[data-daily-finance-preview]');
  const invoiceReview=event.target.closest('[data-c360-invoice-review]');
  if(dailyRoot&&invoiceReview){
    const state=financeWorkbenchState(dailyRoot);
    if(!state?.courier||!state.month)return;
    await openStatusDialog(String(state.courier),'Számla ellenőrzésre vár',null,state.month);
    return;
  }
  const expenseButton=event.target.closest('[data-c360-expense-invoices]');
  const financeButton=event.target.closest('[data-c360-finance-step]');
  if(dailyRoot&&(expenseButton||financeButton)){
    const state=financeWorkbenchState(dailyRoot);
    if(!state?.courier||!state.month)return;
    const courier=String(state.courier),periodStart=state.month+'-01';
    if(expenseButton){
      c360OpenExpenseInvoices({courier:{id:courier,name:state.row?.courierName},periodStart}, expenseButton.dataset.c360ExpenseInvoices);
    }else{
      courier360State.financeStep=financeButton.dataset.c360FinanceStep;
      courier360State.financeStepContext=courier+':'+periodStart;
      await openCourier360(courier,{month:state.month,tab:'finance',backLabel:'Vissza a futár státuszokhoz'});
    }
    return;
  }
  if(expenseButton){
    const p = courier360State.payload;
    if(p){c360OpenExpenseInvoices(p, expenseButton.dataset.c360ExpenseInvoices);}
    return;
  }
  if(event.target.closest('[data-c360-pwa-settlement-refresh]')){c360LoadPwaSettlement(courier360State.payload,true);return;}
  const tab=event.target.closest('[data-c360-finance-step]');
  if(tab){const p=courier360State.payload;if(!p)return;courier360State.financeStep=tab.dataset.c360FinanceStep;courier360State.financeStepContext=c360FinanceContext(p);document.querySelector('#courier360-page .c360-content').innerHTML=c360Finance(p);c360ObserveFinanceSticky();c360LoadHubExcelFinance(p);c360LoadFinanceWorkflow(p);return;}
  const button=event.target.closest('[data-c360-workflow-action]');if(!button)return;
  if(button.dataset.c360WorkflowAction==='overview'){c360LoadFinanceWorkflow(courier360State.payload,true);return;}
  c360RunWorkflowAction(button.dataset.c360WorkflowAction,null,button);
});
document.addEventListener('submit',event=>{
  const form=event.target.closest('[data-c360-invoice-upload],[data-c360-payment-record],[data-c360-invoice-reject]');if(!form)return;event.preventDefault();
  c360RunWorkflowAction(form.matches('[data-c360-invoice-upload]')?'upload_invoice':form.matches('[data-c360-invoice-reject]')?'reject_invoice':'record_payment',form,form.querySelector('[type="submit"]'));
});
window.addEventListener('message',event=>{
  const frame=[...document.querySelectorAll('[data-c360-tig-preview],[data-c360-settlement-preview]')].find(item=>event.source===item.contentWindow);
  if(!frame||!['jitt-tig-preview-height','jitt-settlement-preview-height'].includes(event.data?.type))return;
  const height=Number(event.data.height);if(Number.isFinite(height)&&height>0&&height<20000)frame.style.height=Math.ceil(height)+'px';
});
