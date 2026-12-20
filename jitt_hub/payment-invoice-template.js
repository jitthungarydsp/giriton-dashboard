// Apply an existing Hub template to the courier/month before uploading a PDF.
document.addEventListener('click',event=>{
  if(!event.target.closest('[data-payment-template]'))return;
  const p=statusDialogPayload;if(!p?.courier?.id||!p.periodStart)return;
  const host=event.target.closest('.payment-view')?.querySelector('[data-payment-template-panel]');
  if(!host||host.firstElementChild)return;
  const courier=String(p.courier.id),month=p.periodStart.slice(0,7);
  const endpoint='/api/courier360-expense-invoices?'+new URLSearchParams({courier,month});
  const dialog=document.createElement('div');dialog.className='payment-template-panel';
  dialog.innerHTML=`<header><h3>Számlasablon alkalmazása</h3><button class="c360-button" type="button" data-pit-close>Bezárás</button></header>
    <p>${esc(p.courier.name||courier)} · ${esc(month)}</p><p>Válaszd ki vagy húzd a sablont a futárra, majd töltsd fel a hozzá tartozó számlát.</p>
    <h4>1. Válassz számlasablont</h4><div data-pit-list class="pit-template-list" aria-label="Számlasablonok">Sablonok betöltése…</div>
    <section data-pit-target class="pit-preview" aria-label="Kiválasztott futár és számlasablon"><strong>${esc(p.courier.name||courier)}</strong><p data-pit-selection>Még nincs kiválasztva sablon.</p><div data-pit-parties>Vevő adatainak betöltése…</div><div data-pit-lines></div></section>
    <form data-pit-form novalidate><fieldset><legend>Számlaadatok az előnézethez</legend>
    <div class="pit-fields">
    <label>Fizetési mód<select name="payment_method"><option value="transfer">Átutalás</option><option value="cash">Készpénz</option><option value="card">Bankkártya</option><option value="other">Egyéb</option></select></label>
    <label>Kiállítás várható dátuma<input type="date" name="issue_date" readonly></label>
    <label>Teljesítés dátuma<input type="date" name="fulfillment_date" required></label>
    <label>Fizetési határidő<input type="date" name="due_date" required></label></div>
    <p>A kiállítás dátumát a Billingo határozza meg. A teljesítés és a fizetési határidő alapértelmezésben 8 naptári nappal későbbi, és módosítható.</p>
    </fieldset><div class="pit-fields"><label>Betöltött sablon<select name="template_choice"><option value="">Egyedi feltöltés sablon nélkül</option></select></label><label>Számla típusa<select name="invoice_type"><option value="expense">Kiadási számla</option><option value="device">Eszközhasználati díj számla</option></select></label></div><details class="pit-upload"><summary>Már meglévő PDF feltöltése</summary><p>A feltöltött PDF tartalma nem módosul. Feltöltés előtt ellenőrizd a számlát.</p>
    <label>Számla sorszáma<input type="text" name="invoice_number" maxlength="120" required></label><label>Számlafájl (PDF, legfeljebb 10 MB)<input type="file" name="invoice_file" accept="application/pdf,.pdf" required></label>
    <details data-pit-pdf hidden><summary>Kiválasztott PDF előnézete</summary><iframe title="A feltöltendő számla előnézete" style="width:100%;height:420px;border:1px solid #d5dce7"></iframe></details><button class="c360-button" type="submit">Számla feltöltése a futárnak</button><p data-pit-upload-status role="status" aria-live="polite"></p></details></form>
    <section class="pit-billing"><h3>2. Számlakiállítás Billingóval</h3><p>A mentett kiadási összegek bruttó összegek. A Billingo a kiválasztott áfát ezekből számítja vissza.</p>
    <label>Billingo-partner<select data-pit-partner><option value="">Partnerek betöltése…</option></select></label>
    <details data-pit-new-partner><summary>Új Billingo-partner létrehozása a futár adatlapjából</summary><p>Ellenőrizd a futár nevét, adószámát és székhelyét. A partner a céges Billingo-fiókba kerül.</p><p data-pit-address-source></p><label>Irányítószám<input data-pit-postcode inputmode="numeric" maxlength="4"></label><label>Település<input data-pit-city maxlength="100"></label><label>Utca, házszám<input data-pit-street maxlength="200"></label><button class="c360-button" type="button" data-pit-create-partner>Partner létrehozása</button></details>
    <label>Billingo-számlatömb<select data-pit-block><option value="">Számlatömbök betöltése…</option></select></label>
    <div data-pit-vat></div><button class="c360-button" type="button" data-pit-issue disabled>Számla kiállítása és feltöltése</button><p data-pit-issue-status role="status" aria-live="polite"></p><div data-pit-issued></div></section><p data-pit-status role="status" aria-live="polite"></p><div data-pit-files></div>`;
  host.append(dialog);
  const list=dialog.querySelector('[data-pit-list]'),target=dialog.querySelector('[data-pit-target]'),selection=dialog.querySelector('[data-pit-selection]'),lines=dialog.querySelector('[data-pit-lines]'),status=dialog.querySelector('[data-pit-upload-status]'),form=dialog.querySelector('form'),submit=form.querySelector('button[type=submit]');
  const labels={vehicle_fee:'Autóhasználati díj',device_fee:'Eszközhasználati díj',atm_effect:'ATM hatás',malus:'Körmalusz',salary_advance:'Fizetéselőleg',reserve:'Céltartalék',insurance_fee:'Biztosítási díj',correction_deduction:'Korrekció −'};
  const items=new Map((p.financeSnapshot?.items||[]).filter(item=>item.section==='finance').map(item=>[item.item_key,item]));
  let templates=[],loaded=new Map(),closed=false,busy=false,pdfUrl=null,issuanceRows=[],uploadedTemplateIds=new Set();
  function updateTemplateIndicators(){
    for(const button of list.querySelectorAll('[data-pit-id]')){
      const id=button.dataset.pitId,issued=issuanceRows.some(row=>String(row.template_id)===id&&['issued','archived'].includes(row.state)&&row.billingo_document_id),uploaded=uploadedTemplateIds.has(id);
      button.querySelector('.pit-invoice-check')?.remove();
      button.removeAttribute('title');
      if(!issued&&!uploaded)continue;
      const label=issued&&uploaded?'Számla kiállítva és feltöltve':issued?'Számla kiállítva a Billingóban':'Számla feltöltve a futárnak';
      const mark=document.createElement('span');mark.className='pit-invoice-check';mark.setAttribute('aria-label',label);mark.setAttribute('role','img');mark.textContent='✓';button.append(' ',mark);button.title=label;
    }
  }
  const billingEndpoint='/api/hub/billingo-template-invoice?'+new URLSearchParams({courier,month}),issue=dialog.querySelector('[data-pit-issue]'),issueStatus=dialog.querySelector('[data-pit-issue-status]'),partner=dialog.querySelector('[data-pit-partner]'),block=dialog.querySelector('[data-pit-block]'),vat=dialog.querySelector('[data-pit-vat]');
  let billingReady=false,historyReady=false;
  function prefillAddress(raw){
    const text=String(raw||'').trim(),source=dialog.querySelector('[data-pit-address-source]');
    if(!text){source.textContent='A futár adatlapján nincs székhely; add meg a címet.';return;}
    source.textContent='Az adatlap szerinti cím: '+text+' · Ellenőrizd az automatikusan szétválasztott adatokat.';
    const match=text.match(/(?:^|\D)(\d{4})\s+(.+)$/u);if(!match)return;
    const post=dialog.querySelector('[data-pit-postcode]'),city=dialog.querySelector('[data-pit-city]'),street=dialog.querySelector('[data-pit-street]');
    if(!post.value)post.value=match[1];
    const tail=match[2].trim().replace(/\s+/gu,' '),comma=tail.match(/^([^,]+),\s*(.+)$/u);
    const split=comma||tail.match(/^(\S+)\s+(.+\s+(?:utca|u\.|út|útja|tér|körút|köz|sor|rakpart|sétány|fasor|dűlő|dűlőút|tanya|telep)(?:\s|$).*)$/iu);
    if(split){if(!city.value)city.value=split[1].trim();if(!street.value)street.value=split[2].trim();}
  }
  function showIssued(rows){issuanceRows=rows||[];updateTemplateIndicators();const visible=issuanceRows.filter(row=>['issued','archived'].includes(row.state)&&row.billingo_document_id);dialog.querySelector('[data-pit-issued]').innerHTML=visible.length?'<h4>Billingóban elkészült számlák</h4>'+visible.map(row=>{const template=templates.find(t=>t.id===row.template_id),query=new URLSearchParams({courier,month,action:'downloadIssued',templateId:row.template_id,...(row.historical?{historical:'1',documentId:String(row.billingo_document_id)}:{})});return `<p>${esc(template?.name||'Számlasablon')} · ${row.invoice_number?'Számla sorszáma: '+esc(row.invoice_number):'Billingo-azonosító: '+esc(row.billingo_document_id)} · <a target="_blank" rel="noopener" href="/api/hub/billingo-template-invoice?${esc(query.toString())}">Számla megnyitása (PDF)</a> · ${row.historical?'Korábbi számla':row.state==='archived'?'Futárhoz feltöltve':`Feltöltés még nem sikerült · <button type="button" class="c360-button" data-pit-retry="${esc(row.template_id)}">Feltöltés újrapróbálása</button>`}${!row.historical?` · <button type="button" class="c360-button" data-pit-allow-new="${esc(row.template_id)}" data-document-id="${esc(row.billingo_document_id)}" ${historyReady?'':'disabled'}>Új számla engedélyezése</button>`:''}</p>`;}).join('')+(historyReady?'':'<p>Az új számla engedélyezéséhez az adatbázis-frissítés szükséges.</p>'):'';}
  async function refreshIssued(){const result=await api(billingEndpoint);if(!closed){historyReady=result.historyAvailable===true;showIssued(result.issuances);}}
  dialog.querySelector('[data-pit-issued]').addEventListener('click',async e=>{const button=e.target.closest('[data-pit-retry]');if(!button||busy)return;busy=true;button.disabled=true;issueStatus.textContent='A meglévő számla feltöltése…';try{await api('/api/hub/billingo-template-invoice',{method:'POST',body:JSON.stringify({action:'retryArchive',courier,month,templateId:button.dataset.pitRetry,invoiceType:form.elements.invoice_type.value})});document.dispatchEvent(new CustomEvent('hub-company-invoice-uploaded',{detail:{courier,month}}));issueStatus.textContent='A meglévő számla feltöltve a futárnak.';await refreshIssued();await reloadFiles();}catch(error){issueStatus.textContent=error.message||'A feltöltés nem sikerült.';}finally{busy=false;button.disabled=false;}});
  dialog.querySelector('[data-pit-issued]').addEventListener('click',async e=>{const button=e.target.closest('[data-pit-allow-new]');if(!button||busy)return;if(!confirm('Az új számla engedélyezése nem sztornózza a korábbi Billingo-számlát. Ellenőrizd és szükség esetén rendezd a korábbi számlát. Engedélyezed egy új számla külön kiállítását?'))return;busy=true;button.disabled=true;issueStatus.textContent='Új számla engedélyezése…';try{await api('/api/hub/billingo-template-invoice',{method:'POST',body:JSON.stringify({action:'allowNewInvoice',courier,month,templateId:button.dataset.pitAllowNew,documentId:button.dataset.documentId})});issueStatus.textContent='Új számla engedélyezve. A korábbi számla a Billingóban továbbra is létezik; az új számlát külön kell kiállítani.';await refreshIssued();}catch(error){issueStatus.textContent=error.message||'Az új számla nem engedélyezhető.';}finally{busy=false;button.disabled=false;}});
  function updateVatPreview(){const item=loaded.get(form.elements.template_choice.value);if(!item)return;for(const [i,line] of (item.lines||[]).entries()){const values=line.sources.map(amountFor),gross=values.length&&values.every(v=>v!==null)?values.reduce((a,b)=>a+b,0):null,rate=vat.querySelector(`[data-pit-vat-line="${i}"]`)?.value,output=vat.querySelector(`[data-pit-vat-preview="${i}"]`);if(!output)continue;if(gross===null){output.textContent='Bruttó összeg nem érhető el.';continue;}if(gross===0){output.textContent='Bruttó: 0 Ft · ez a tétel nem kerül a számlára.';continue;}if(!rate){output.textContent='Bruttó: '+huf(gross)+' · Válassz áfát.';continue;}const percentage=rate.endsWith('%')?Number(rate.slice(0,-1)):0,net=Math.round(gross*100/(100+percentage)),amount=gross-net;output.textContent='Nettó: '+huf(net)+' · ÁFA: '+huf(amount)+' · Bruttó: '+huf(gross)+' (tájékoztató előnézet; a végleges összegeket a Billingo számítja)';}}
  function renderInvoiceFields(){const item=loaded.get(form.elements.template_choice.value);vat.innerHTML=item?(item.lines||[]).map((line,i)=>`<label>${esc(line.name)} · ÁFA<select data-pit-vat-line="${i}" required><option value="">Válassz áfát</option><option>27%</option><option>18%</option><option>5%</option><option>0%</option><option>AAM</option><option>TAM</option><option value="ÁKK">ÁKK / ATK – áfa tárgyi hatályán kívül</option></select></label><p data-pit-vat-preview="${i}"></p>`).join(''):'';issue.disabled=!billingReady||!item;updateVatPreview();}
  vat.addEventListener('change',updateVatPreview);
  form.elements.template_choice.addEventListener('change',renderInvoiceFields);
  api(billingEndpoint).then(result=>{if(closed)return;partner.innerHTML='<option value="">Válassz partnert</option>'+(result.partners||[]).map(x=>`<option value="${esc(x.id)}">${esc(x.name)} · ${esc(x.taxcode||'')}</option>`).join('');block.innerHTML='<option value="">Válassz számlatömböt</option>'+(result.blocks||[]).map(x=>`<option value="${esc(x.id)}">${esc(x.name||x.prefix||x.id)}</option>`).join('');prefillAddress(result.profile?.company_address);billingReady=true;historyReady=result.historyAvailable===true;renderInvoiceFields();showIssued(result.issuances);if(!(result.partners||[]).length){issueStatus.textContent='Nincs az adószámhoz illeszkedő Billingo-partner. Hozd létre lent a futár adataival.';dialog.querySelector('[data-pit-new-partner]').open=true;}}).catch(error=>{if(!closed)issueStatus.textContent=error.message||'A Billingo adatai nem tölthetők be.';});
  dialog.querySelector('[data-pit-create-partner]').onclick=async e=>{
    if(busy)return;const address={postCode:dialog.querySelector('[data-pit-postcode]').value.trim(),city:dialog.querySelector('[data-pit-city]').value.trim(),street:dialog.querySelector('[data-pit-street]').value.trim()};
    if(!/^\d{4}$/.test(address.postCode)||!address.city||!address.street){issueStatus.textContent='Add meg az irányítószámot, a települést és az utcát, házszámot.';return;}
    const createButton=e.currentTarget;busy=true;createButton.disabled=true;issueStatus.textContent='Billingo-partner létrehozása…';
    try{const result=await api('/api/hub/billingo-template-invoice',{method:'POST',body:JSON.stringify({action:'createPartner',courier,month,address})});const option=document.createElement('option');option.value=String(result.partner.id);option.textContent=result.partner.name+' · '+result.partner.taxcode;partner.append(option);partner.value=option.value;dialog.querySelector('[data-pit-new-partner]').open=false;issueStatus.textContent='A Billingo-partner elkészült és ki van választva.';}
    catch(error){issueStatus.textContent=error.message||'A Billingo-partner nem hozható létre.';}finally{busy=false;createButton.disabled=false;}
  };
  const dateInput=form.elements.issue_date,fulfillmentInput=form.elements.fulfillment_date,dueInput=form.elements.due_date;
  const localToday=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
  const plusEight=value=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return '';const d=new Date(value+'T12:00:00Z');if(Number.isNaN(d.getTime()))return '';d.setUTCDate(d.getUTCDate()+8);return d.toISOString().slice(0,10);};
  dateInput.value=localToday();fulfillmentInput.value=dueInput.value=plusEight(dateInput.value);
  dateInput.addEventListener('change',()=>{fulfillmentInput.value=dueInput.value=plusEight(dateInput.value);});
  api('/api/courier360-profile?'+new URLSearchParams({courier})).then(({profile})=>{if(closed)return;dialog.querySelector('[data-pit-parties]').textContent='Eladó: Just in Time Transport Hungary Kft. · Vevő: '+[profile?.company_name||profile?.courier_name,profile?.company_address,profile?.tax_number?'Adószám: '+profile.tax_number:'Adószám nincs megadva'].filter(Boolean).join(' · ');}).catch(()=>{if(!closed)dialog.querySelector('[data-pit-parties]').textContent='A vevő adatai nem tölthetők be.';});
  function amountFor(key){const item=items.get(key)||(key==='malus'?items.get('manual_malus'):null),v=item?.amount_value;if(v===null||v===undefined||v===''||!Number.isFinite(Number(v)))return null;return key==='atm_effect'?Math.max(0,-Number(v)):Math.abs(Number(v));}
  function renderLoaded(selectedId){
    const previous=form.elements.template_choice.value;
    selection.textContent=loaded.size?'Betöltött sablonok: '+loaded.size:'Még nincs kiválasztva sablon.';
    lines.innerHTML=[...loaded.values()].map(item=>`<div class="pit-loaded-template"><div class="pit-loaded-header"><h3>${esc(item.block_name||'Számlatömb')} / ${esc(item.name)}</h3><button type="button" class="c360-button" data-pit-remove="${esc(item.id)}" aria-label="${esc(item.name)} sablon eltávolítása">Eltávolítás</button></div>${(item.lines||[]).map(line=>{const values=line.sources.map(amountFor),value=values.length&&values.every(v=>v!==null)?values.reduce((a,b)=>a+b,0):null;return `<p><strong>${esc(line.name)}</strong> · ${esc(line.sources.map(key=>labels[key]||key).join(' + '))} · ${value===null?'A mentett összeg nem érhető el':'Bruttó: '+huf(value)}</p>`;}).join('')}</div>`).join('');
    form.elements.template_choice.innerHTML='<option value="">Egyedi feltöltés sablon nélkül</option>'+[...loaded.values()].map(item=>`<option value="${esc(item.id)}">${esc(item.block_name||'Számlatömb')} / ${esc(item.name)}</option>`).join('');
    form.elements.template_choice.value=loaded.has(selectedId)?selectedId:'';
    submit.disabled=busy;
    if(previous!==form.elements.template_choice.value)renderInvoiceFields();
    status.textContent=loaded.size?'Ellenőrizd az előnézetet és válaszd ki a számlához tartozó sablont.':'Válassz számlasablont a folytatáshoz.';
  }
  function select(id){
    const template=templates.find(item=>item.id===id);if(!template)return;
    if(busy)return;loaded.set(template.id,template);renderLoaded(template.id);
  }
  lines.addEventListener('click',e=>{const button=e.target.closest('[data-pit-remove]');if(!button||busy)return;const id=button.dataset.pitRemove,current=form.elements.template_choice.value;if(!loaded.delete(id))return;const next=current!==id&&loaded.has(current)?current:loaded.size===1?[...loaded.keys()][0]:'';renderLoaded(next);});
  async function reloadFiles(){
    const data=await api(endpoint);if(closed)return;
    const matched=(data.files||[]).filter(file=>file.templateId);
    uploadedTemplateIds=new Set(matched.map(file=>String(file.templateId)));updateTemplateIndicators();
    dialog.querySelector('[data-pit-files]').innerHTML=(data.files||[]).length?'<h3>Korábbi feltöltések</h3>'+(data.files||[]).map(file=>{const template=templates.find(t=>t.id===file.templateId);return `<p><a href="${esc(endpoint+'&file='+encodeURIComponent(file.file))}" target="_blank" rel="noopener">${esc(file.name)} ↗</a> · ${esc(template?.name||(file.templateId?'Korábbi sablon':'Egyedi feltöltés'))} · ${file.type==='device'?'Eszközhasználati':'Kiadási'} számla</p>`;}).join(''):'';
  }
  list.addEventListener('click',e=>{const button=e.target.closest('[data-pit-id]');if(button)select(button.dataset.pitId);});
  list.addEventListener('dragstart',e=>{const button=e.target.closest('[data-pit-id]');if(button)e.dataTransfer.setData('text/plain',button.dataset.pitId);});
  target.addEventListener('dragover',e=>e.preventDefault());
  target.addEventListener('drop',e=>{e.preventDefault();select(e.dataTransfer.getData('text/plain'));});
  dialog.querySelector('[data-pit-close]').onclick=()=>{if(!busy){closed=true;if(pdfUrl)URL.revokeObjectURL(pdfUrl);dialog.remove();}};
  form.elements.invoice_file.addEventListener('change',()=>{if(pdfUrl)URL.revokeObjectURL(pdfUrl);pdfUrl=null;const file=form.elements.invoice_file.files[0],preview=dialog.querySelector('[data-pit-pdf]');preview.hidden=!file;if(file){pdfUrl=URL.createObjectURL(file);preview.querySelector('iframe').src=pdfUrl;preview.open=true;}});
  issue.onclick=async()=>{
    const selected=loaded.get(form.elements.template_choice.value),vatByLine=[...vat.querySelectorAll('select')].map(x=>x.value);
    if(!selected||!partner.value||!block.value||vatByLine.some((x,i)=>!x&&(selected.lines[i].sources.some(key=>amountFor(key)===null)||selected.lines[i].sources.reduce((sum,key)=>sum+(amountFor(key)||0),0)!==0))||!form.elements.fulfillment_date.value||!form.elements.due_date.value){issueStatus.textContent='Válassz partnert, számlatömböt és minden tételhez áfát, majd add meg a dátumokat.';return;}
    const paymentMethods={transfer:'wire_transfer',cash:'cash',card:'bankcard'};const paymentMethod=paymentMethods[form.elements.payment_method.value];
    if(!paymentMethod){issueStatus.textContent='Válassz támogatott fizetési módot.';return;}
    if(!confirm('A Billingóban végleges számla készül a kiválasztott futárnak. Ellenőrizted a sablont, az összegeket, a partnert és az áfát?'))return;
    busy=true;issue.disabled=true;issueStatus.textContent='Számla kiállítása és mentése…';
    try {const result=await api('/api/hub/billingo-template-invoice',{method:'POST',body:JSON.stringify({courier,month,templateId:selected.id,snapshotId:p.financeSnapshot?.id,partnerId:partner.value,blockId:block.value,fulfillmentDate:form.elements.fulfillment_date.value,dueDate:form.elements.due_date.value,paymentMethod,vatByLine,invoiceType:form.elements.invoice_type.value})});document.dispatchEvent(new CustomEvent('hub-company-invoice-uploaded',{detail:{courier,month}}));issueStatus.textContent=result.duplicate?'A korábban elkészült számla már a futárnál van.':'A számla elkészült és a futárhoz került. Billingo azonosító: '+result.documentId;await Promise.all([refreshIssued(),reloadFiles()]);}
    catch(error){issueStatus.textContent=error.message||'A számla állapota nem igazolható.';await refreshIssued().catch(()=>{});}finally{busy=false;renderInvoiceFields();}
  };
  form.onsubmit=async e=>{
    e.preventDefault();if(busy)return;const selected=loaded.get(form.elements.template_choice.value);
    const number=form.elements.invoice_number.value.trim();if(!number){status.textContent='Add meg a számla sorszámát.';form.elements.invoice_number.focus();return;}
    const file=form.elements.invoice_file.files[0];if(!file||file.size<5||file.size>10*1024*1024||!file.name.toLowerCase().endsWith('.pdf')){status.textContent='Válassz legfeljebb 10 MB-os PDF-et.';return;}
    busy=true;submit.disabled=true;status.textContent='Számla feltöltése…';
    try {const body=new FormData(form);if(selected)body.set('template_id',selected.id);await api(endpoint,{method:'POST',body});document.dispatchEvent(new CustomEvent('hub-company-invoice-uploaded',{detail:{courier,month}}));form.elements.invoice_file.value='';if(pdfUrl)URL.revokeObjectURL(pdfUrl);pdfUrl=null;dialog.querySelector('[data-pit-pdf]').hidden=true;status.textContent='A számlát feltöltöttük a futárnak.';try{await reloadFiles();}catch{status.textContent+=' A számlalista frissítése nem sikerült.';}}
    catch(error){status.textContent=error.message||'A feltöltés nem sikerült.';}finally{busy=false;submit.disabled=false;}
  };
  api('/api/hub/invoice-templates').then(result=>{
    if(closed)return;templates=Array.isArray(result.templates)?result.templates:[];showIssued(issuanceRows);
    list.innerHTML=templates.length?templates.map(t=>`<button class="c360-button" type="button" draggable="true" data-pit-id="${esc(t.id)}">${esc(t.block_name||'Számlatömb')} / ${esc(t.name)}</button>`).join(' '):'Még nincs mentett számlasablon.';
    updateTemplateIndicators();
    reloadFiles().catch(()=>{if(!closed)status.textContent='A feltöltött számlák listája nem tölthető be.';});
  }).catch(error=>{if(!closed)list.textContent=error.message||'A sablonok nem tölthetők be.';});
},true);
