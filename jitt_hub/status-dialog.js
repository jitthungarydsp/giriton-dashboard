/* Monthly status details. Opening the dialog never changes financial/workflow data. */
let statusDialogSequence=0;
let statusDialogPayload=null;
let statusDialogComplaintId=null;
function complaintOperationId(){
  const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const hex=[...bytes].map(value=>value.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
const statusDialogTabs=[['workflow','Elszámolási folyamat'],['complaints','Reklamáció'],['finance','Pénzügyi hatás'],['payment','Ellenőrzés és utalás'],['profile','Profil'],['history','Előzmények'],['documents','Dokumentumok']];
function statusDialogKind(status){
  if(String(status||'').startsWith('Reklamáció'))return 'complaints';
  if(/számla.*ellenőrz/i.test(status))return 'invoice';
  if(/kifizet/i.test(status))return 'payment';
  return 'workflow';
}
function statusDialogDocuments(p,invoiceOnly=false){
  const documents=(p.documents||[]).filter(d=>!invoiceOnly||['invoice','cash_invoice','kp_invoice'].includes(d.document_type));
  return `<h3>${invoiceOnly?'Feltöltött számlák':'Havi dokumentumok'}</h3>${c360Table(['Dokumentum','Feltöltés','Megnyitás'],documents.map(d=>[
    esc(d.title||d.file_name||d.document_type),c360Date(d.uploaded_at),
    `<a class="c360-button" href="/api/courier360-document?courier=${encodeURIComponent(p.courier.id)}&id=${encodeURIComponent(d.id)}" target="_blank" rel="noopener">Megnyitás ↗</a>`]))}`;
}
function statusDialogWorkflow(p,keys){
  const labels={settlement:'Elszámolás elfogadása',tig:'Teljesítés-összesítő',invoice_submit:'Számlafeltöltés',invoice_check:'Számlaellenőrzés',invoice_payment:'Kifizetés'};
  return c360Table(['Lépés','Állapot','Időpont','Megjegyzés'],keys.map(key=>{
    const row=(p.workflowStates||{})[key];
    return [labels[key],row?esc(row.status==='done'?'Kész':row.status==='open'?'Folyamatban':row.status):'Nincs rögzítve',c360Date(row?.updated_at),esc(row?.status_note||'—')];
  }));
}
function paymentDocumentLink(p,document){
  return document?`<a class="payment-document" href="/api/courier360-document?courier=${encodeURIComponent(p.courier.id)}&id=${encodeURIComponent(document.id)}" target="_blank" rel="noopener">${esc(document.title||document.file_name||'Dokumentum')} ↗</a>`:'<span class="payment-muted">Nincs feltöltött számla</span>';
}
function paymentInvoiceCard(p,title,item={}){
  const known=value=>value!==null&&value!==undefined;
  const messages={match:'✓ Az összegek egyeznek',mismatch:'Eltér a teljesítésigazolástól',missing:'Hiányzik a számla',unknown:'Az összeg nem ellenőrizhető',not_required:'KP-s számla nem szükséges'};
  return `<section class="payment-invoice"><h3>${esc(title)}</h3>
    <dl class="payment-values"><div><dt>Igazolás szerinti összeg</dt><dd>${known(item.expectedHuf)?huf(item.expectedHuf):'Nincs mentett bontás'}</dd></div>
    <div><dt>Rögzített számlaösszeg</dt><dd>${known(item.actualHuf)?huf(item.actualHuf):'Nincs rögzítve'}</dd></div></dl>
    <div class="payment-match ${esc(item.result||'unknown')}"><span>${messages[item.result]||messages.unknown}</span>${known(item.differenceHuf)?`<span>${huf(item.differenceHuf)} eltérés</span>`:''}</div>
    <div class="payment-file">${paymentDocumentLink(p,item.document)}${item.document?`<small>Feltöltve: ${c360Date(item.document.uploaded_at)} · ${esc(item.document.uploaded_by||'Ismeretlen feltöltő')}</small>`:''}</div>
    <p class="payment-meta">${item.check?`${item.check.status==='done'?'Jóváhagyva':'Ellenőrzés nyitott'}: ${esc(item.check.updated_by||'Ismeretlen')} · ${c360Date(item.check.updated_at)}`:item.result==='not_required'?'A mentett KP-s rész 0 Ft.':'Az aktuális számla jóváhagyása nincs rögzítve.'}</p></section>`;
}
function paymentHistory(payment){
  return `<p class="payment-muted payment-caption">A rögzített események és az állapotok utolsó módosításai. Korábbi állapotváltásokat a rendszer nem következtet ki.</p><ol class="payment-timeline">${(payment.events||[]).map(row=>`<li class="${row.kind==='complaint'?'is-complaint':''}"><div class="payment-event-title">${esc(row.label)}${row.kind==='current_state'?'<span class="payment-state-tag">Utolsó állapotmódosítás</span>':''}</div><div class="payment-meta">${c360Date(row.at)} · ${esc(row.actor||'Nincs rögzített felhasználó')}</div>${row.detail?`<p>${esc(row.detail)}</p>`:''}</li>`).join('')||'<li>Nincs rögzített esemény.</li>'}</ol>`;
}
function statusDialogPayment(p){
  const payment=p.payment||{amountHuf:p.finance?.payable,transfer:{},cash:{},blockingReasons:['A kifizetési részletek nem érhetők el.'],events:[]},states=p.workflowStates||{};
  const steps=payment.efo?[['settlement','Elszámolás'],['tig','Teljesítésigazolás'],['invoice_payment','Kifizetés']]:[['settlement','Elszámolás'],['tig','Teljesítésigazolás'],['invoice_check','Számlák'],['invoice_payment','Kifizetés']];
  const amount=payment.amountHuf!==null&&payment.amountHuf!==undefined?huf(payment.amountHuf):'Nincs mentett összeg';
  const field=(label,value,copy=false)=>`<div><dt>${label}</dt><dd>${esc(value||'Nincs rögzítve')}${copy&&value?`<button type="button" class="payment-copy" data-payment-copy="${esc(value)}" aria-label="${label} másolása">Másolás</button>`:''}</dd></div>`;
  return `<section class="payment-view" aria-label="Havi kifizetési ellenőrzőlap">
    <div class="payment-heading"><span class="payment-state ${payment.closed?'is-paid':''}">${payment.closed?'✓ Kifizetve':'Kifizetésre vár'}</span><span class="payment-meta">${payment.snapshotVersion!==null&&payment.snapshotVersion!==undefined?`Pénzügyi mentés: ${esc(payment.snapshotVersion)}. verzió`:'Nincs pénzügyi mentés'}</span></div>
    <ol class="payment-steps">${steps.map(([action,label])=>`<li class="${states[action]?.status==='done'?'is-done':''}"><span>${states[action]?.status==='done'?'✓':'○'}</span> ${label}</li>`).join('')}</ol>
    <div id="payment-overview">
      <section class="payment-bank"><div class="payment-section-heading"><h3>Céges számla készítése</h3><button type="button" class="c360-button" data-payment-template>Számlasablonok betöltése</button></div><p>Válassz sablont, ellenőrizd a futár adatait és az összegeket, majd állítsd be az áfát a Billingo-s számlához.</p><div data-payment-template-panel></div></section>
      ${payment.efo?'<p>EFO – a futártól nem szükséges számla.</p>':`
      <div class="payment-section-heading"><h3>Teljesítésigazolás és számlák</h3></div>
      <div class="payment-invoices">${paymentInvoiceCard(p,'Átutalásos számla',payment.transfer)}${paymentInvoiceCard(p,'KP-s számla',payment.cash)}</div>
      ${p.periodStart==='2026-11-01'&&payment.transfer?.document?`<section class="payment-bank"><h3>Számla ellenőrzése és kezelése</h3><p style="white-space:pre-wrap">${esc(states.invoice_check?.status_note||'Nincs rögzített ellenőrzési megjegyzés.')}</p><button type="button" class="c360-button" data-invoice-dialog-recheck ${payment.closed?'disabled':''}>Számla újraellenőrzése</button><p role="status" data-invoice-dialog-result></p>${!payment.closed&&states.invoice_submit?.status==='done'&&states.invoice_check?.status!=='done'?`<form data-invoice-dialog-decision><label>Döntés indoka<textarea name="note" maxlength="1000" required></textarea></label><button class="c360-button" name="decision" value="reject_invoice">Vissza számlafeltöltésre</button> <button class="c360-button" name="decision" value="approve_invoice">Számla jóváhagyása</button></form>`:''}</section>`:''}
      <p class="payment-caption payment-muted">Az összevetés a feltöltéskor rögzített számlaösszeget használja; nem végez új PDF-ellenőrzést. A számlák a fenti hivatkozásokkal nyithatók meg.</p>`}
      <details class="payment-tig"><summary>Teljesítésigazolás részletei</summary>${(payment.tigDocuments||[]).map(d=>paymentDocumentLink(p,d)).join('<br>')}${c360Table(['Tétel','Nettó','ÁFA','Bruttó'],(payment.tigBreakdown?.rows||[]).map(row=>[esc(row.label||row.key),row.netHuf==null?'—':huf(row.netHuf),row.vatHuf==null?'—':huf(row.vatHuf),row.grossHuf==null?'—':huf(row.grossHuf)]))}</details>
      <section class="payment-bank"><div class="payment-section-heading"><h3>Utalási adatok</h3><span class="payment-meta">${payment.closed?'Lezáráskor rögzített adatok':'Aktuális számlázási adatok'}</span></div><dl class="payment-bank-grid">${field('Kedvezményezett',payment.recipientName,true)}${field('Bankszámlaszám',payment.bankAccount,true)}${field('Közlemény',payment.paymentNote,true)}${field('Számla sorszáma',payment.invoiceNumber||(payment.efo?'EFO esetén nem szükséges':''))}</dl>
      ${!payment.bankAccount&&!payment.closed?`<form class="payment-bank-form"><label for="payment-bank-account">Hiányzó bankszámlaszám megadása</label><div class="payment-bank-input"><input id="payment-bank-account" name="bankAccount" type="text" inputmode="numeric" autocomplete="off" maxlength="40" required placeholder="12345678-12345678-12345678"><button type="submit" class="payment-primary">Bankszámlaszám mentése</button></div><p class="payment-meta">16, 24 vagy 32 számjegy. A futár törzsadatába mentjük, a későbbi kifizetésekhez is. Ez nem rögzít kifizetést.</p><p class="payment-save-message" role="alert"></p></form>`:''}
      <div class="payment-transfer-total"><div><h3>${payment.closed?'Rögzített kifizetés':Number(payment.amountHuf)<0?'Elszámolási egyenleg':'Átutalandó összeg'}</h3>${payment.efo?'':'<p>A KP-s számla külön elszámolva</p>'}</div><strong>${amount}</strong></div>
      <p class="payment-meta">Kifizetendő a havi pénzügyi mentés szerint: ${p.finance?huf(p.finance.payable):'Nincs rögzítve'}</p></section>
      ${payment.closed?`<div class="payment-ready is-paid">✓ Kifizetés rögzítve: ${c360Date(payment.closedAt)} · ${esc(payment.closedBy||'Ismeretlen rögzítő')}<small>Adminisztrátori rögzítés; banki visszaigazolást nem tartalmaz.</small></div>`:payment.blockingReasons?.length?`<ul class="payment-blockers">${payment.blockingReasons.map(reason=>`<li>${esc(reason)}</li>`).join('')}</ul>`:'<p class="payment-ready">✓ Az előzetes feltételek rendelkezésre állnak. A céges számlát a rendszer a véglegesítéskor ellenőrzi.</p>'}
      <div class="payment-footer"><span class="payment-muted">A rögzítés nem indít banki utalást. Az elszámolási értesítőt küldésre sorba állítja.</span>${!payment.closed?`<button type="button" class="payment-primary" data-payment-record ${payment.canClose?'':'disabled'}>${payment.amountHuf!=null&&Number(payment.amountHuf)<=0?'Havi folyamat lezárása':'Kifizetés rögzítése'}</button>`:'<button type="button" class="c360-button" data-payment-reopen>Vissza kifizetésre vár státuszba</button>'}</div>
      <section class="payment-workflow-return"><h3>Visszahelyezés korábbi státuszba</h3><p class="payment-meta">A kiválasztott és az azt követő lépések újra nyitottak lesznek. A feltöltött dokumentumok megmaradnak.</p>
      ${payment.closed?'<p class="payment-meta">A lezárt kifizetést előbb külön vissza kell nyitni.</p>':`<form class="payment-return-form"><label>Célstátusz<select name="target" required><option value="">Válassz státuszt</option><option value="settlement">Elszámolás elfogadására vár</option><option value="tig">Teljesítés-összesítő elfogadására vár</option>${payment.efo?'':'<option value="invoice_submit">Számlafeltöltésre vár</option><option value="invoice_check">Számlaellenőrzésre vár</option>'}<option value="invoice_payment">Kifizetésre vár</option></select></label><label>Visszahelyezés indoka<textarea name="note" rows="2" maxlength="1000" required></textarea></label><button type="submit" class="c360-button">Visszahelyezés</button><p class="payment-meta">A művelet nem von vissza banki utalást és nem módosítja a pénzügyi összegeket.</p><p class="payment-save-message" role="alert"></p></form>`}</section>
      <form class="payment-reopen-form" hidden><h3>Kifizetés visszanyitása</h3><p>A státusz visszaállítása nem vonja vissza a banki utalást.</p><label>Visszanyitás indoka<textarea name="note" maxlength="1000" required></textarea></label><div class="payment-form-actions"><button type="button" class="c360-button" data-payment-reopen-cancel>Mégse</button><button type="submit" class="payment-primary">Visszaállítás</button></div><p class="payment-save-message" role="alert"></p></form>
      <form class="payment-record-form" hidden><h3>Kifizetés rögzítése</h3><p>${amount} · ${esc(payment.recipientName||'Hiányzó kedvezményezett')}</p><label for="payment-close-note">Lezárási megjegyzés (kötelező, az összeggel)</label><textarea id="payment-close-note" name="note" rows="3" maxlength="2000" required>${esc(`Kifizetve: ${amount}`)}</textarea><label><input type="checkbox" name="noCompanyInvoice"> Ehhez az elszámoláshoz nem szükséges céges kiadási számla</label><label>Indoklás, ha nincs szükség céges számlára<input name="companyInvoiceReason" maxlength="500" placeholder="Miért nem szükséges?"></label><p class="payment-meta">A rögzítés időpontját és a bejelentkezett felhasználót a rendszer automatikusan menti. Az utalás dátumát és hivatkozását a megjegyzésben adhatod meg.</p><div class="payment-form-actions"><button type="button" class="c360-button" data-payment-cancel>Mégse</button><button type="submit" class="payment-primary">Rögzítés véglegesítése</button></div><p class="payment-save-message" role="alert"></p></form>
    </div>
    <p id="payment-copy-result" class="payment-meta" aria-live="polite"></p>
  </section>`;
}
function complaintStatusLabel(row){return ({new:'Új',open:row?.admin_response?'Megválaszolt · nyitott':'Nyitott',in_progress:'Vizsgálat alatt',resolved:'Megoldva',closed:'Lezárva'})[row?.status]||row?.status||'Ismeretlen';}
function complaintActionLabel(type){return ({settlement:'Elszámolás',tig:'Teljesítésigazolás',invoice:'Számla',invoice_submit:'Számlafeltöltés',invoice_check:'Számlaellenőrzés',invoice_payment:'Kifizetés'})[String(type||'').split(':').at(-1)]||type||'Nincs rögzítve';}
function statusDialogAssignment(p,row,closed){
  const assignment=p.complaintAssignments?.[row.id],assignees=p.complaintAssignees||[];
  const notification=assignment?.notification||{},labels={pending:'Küldésre vár',sending:'Küldés folyamatban',sent:'Elküldve',failed:'Sikertelen küldés',uncertain:'A küldés eredménye nem igazolt'};
  return `<section class="complaint-assignment"><h4>Reklamáció felelőse</h4>${assignment?`<p><strong>${esc(assignment.assignee?.name)}</strong><br><span class="payment-meta">${esc(assignment.assignee?.email)}<br>Kijelölte: ${esc(assignment.assignedBy)} · ${c360Date(assignment.assignedAt)}</span></p><p class="payment-meta">E-mail-értesítés: <strong>${esc(labels[notification.status]||'Nem ismert')}</strong>${notification.sentAt?' · '+c360Date(notification.sentAt):''}</p>${notification.error?`<p class="payment-meta">${esc(notification.error)}</p>`:''}`:'<p class="payment-meta">Még nincs kijelölt felelős.</p>'}
    ${!closed&&assignees.length&&/^[0-9a-f-]{36}$/i.test(row.id||'')?`<form class="complaint-assignment-form"><label for="complaint-assignee">Felelős kiválasztása</label><select id="complaint-assignee" name="assigneeKey" required ${notification.status==='sending'?'disabled':''}><option value="">Válassz felelőst</option>${assignees.map(person=>`<option value="${esc(person.key)}" ${assignment?.assignee?.key===person.key?'selected':''} ${!person.email?'disabled':''}>${esc(person.name)}${person.email?' · '+esc(person.email):' · nincs ellenőrzött e-mail-cím'}</option>`).join('')}</select><button class="c360-button" type="submit" ${notification.status==='sending'?'disabled':''}>${['failed','uncertain'].includes(notification.status)?'Értesítés újrapróbálása':'Felelős mentése és értesítése'}</button><p class="payment-meta">A kijelölt munkatárs e-mailt kap a reklamáció adataival és a megnyitási hivatkozással.</p><p class="complaint-feedback" role="alert"></p></form>`:''}</section>`;
}
function statusDialogComplaintCase(p){
  const rows=p.complaints||[],row=rows.find((r,i)=>String(r.id||i)===String(statusDialogComplaintId))||rows[0];
  if(!row)return '<div class="empty">Ehhez a futárhoz és hónaphoz nincs rögzített reklamáció.</div>';
  statusDialogComplaintId=String(row.id||rows.indexOf(row));
  const closed=['resolved','closed'].includes(row.status),noteAvailable=!(p.sources||[]).some(s=>s.table==='peopleforce_complaint_notes'&&!s.available),editable=/^[0-9a-f-]{36}$/i.test(row.id||'')&&noteAvailable;
  const related=(p.documents||[]).filter(d=>row.id&&(d.note||'').includes(row.id)||(row.id&&(d.title||'').includes(row.id)));
  return `<div class="complaint-case" data-complaint-id="${esc(row.id||'')}"><div class="complaint-context"><span class="complaint-badge ${closed?'is-closed':''}">${esc(complaintStatusLabel(row))}</span><span class="payment-meta">Ügy: ${esc(row.id||'Azonosító nem érhető el')} · ${c360Date(row.created_at)}</span></div>
    <div class="complaint-grid"><article class="complaint-card"><h3>Futár bejelentése</h3><p class="payment-meta">${esc(row.created_by||p.courier.name)} · ${c360Date(row.created_at)}</p><blockquote>${esc(row.message||'Nincs rögzített bejelentésszöveg.')}</blockquote><h4>Az ügyhöz kapcsolt dokumentumok</h4>${related.length?related.map(d=>paymentDocumentLink(p,d)).join('<br>'):'<p class="payment-meta">Nincs az ügyazonosítóhoz kapcsolt dokumentum. Az összes havi irat a Dokumentumok fülön elérhető.</p>'}</article>
    <article class="complaint-card"><h3>Adminisztrátori vizsgálat</h3><dl class="complaint-facts"><div><dt>Érintett lépés</dt><dd>${esc(complaintActionLabel(row.document_type))}</dd></div><div><dt>Utolsó válaszadó</dt><dd>${esc(row.responded_by||'Még nincs rögzítve')}</dd></div><div><dt>Válasz időpontja</dt><dd>${c360Date(row.responded_at)}</dd></div><div><dt>Havi pénzügyi mentés</dt><dd>${p.financeSnapshot?`${esc(p.financeSnapshot.version)}. verzió`:'Nincs rögzítve'}</dd></div></dl>${statusDialogAssignment(p,row,closed)}<button type="button" class="complaint-link" data-status-open="finance">Mentett pénzügyi változások megtekintése →</button></article></div>
    ${row.admin_response?`<article class="complaint-answer"><h3>Legutóbbi rögzített válasz</h3><p>${esc(row.admin_response)}</p></article>`:''}
    ${editable?`<div class="complaint-controls">${closed?'<button type="button" class="c360-button" data-complaint-action="reopen">Ügy visszanyitása</button>':`${row.status!=='in_progress'?'<button type="button" class="c360-button" data-complaint-action="start">Vizsgálat megkezdése</button>':''}<button type="button" class="c360-button" data-complaint-action="respond">Válasz megadása</button><button type="button" class="payment-primary" data-complaint-action="close">Válasz és lezárás</button>`}</div>
    <form class="complaint-response-form" hidden><h3 class="complaint-form-title">Válasz</h3><input type="hidden" name="action" value="respond"><div class="complaint-close-fields" hidden><label>Eredmény<select name="decision"><option value="accepted">Elfogadva</option><option value="partial">Részben elfogadva</option><option value="rejected">Elutasítva</option></select></label><label class="complaint-review"><input type="checkbox" name="financeReviewed">Ellenőriztem a pénzügyi hatást; a szükséges javítást külön elvégeztem, vagy javítás nem szükséges.</label></div><label for="complaint-response">Futárnak szóló válasz / indoklás</label><textarea id="complaint-response" name="response" rows="4" maxlength="5000" required></textarea><p class="payment-meta">A mentett választ a futár a saját folyamatában látja. A lezárás nem módosítja a pénzügyi mentést.</p><div class="payment-form-actions"><button type="button" class="c360-button" data-complaint-cancel>Mégse</button><button type="submit" class="payment-primary">Megerősítés és mentés</button></div><p class="complaint-feedback" role="alert"></p></form>`:'<p class="notice">'+(noteAvailable?'Az ügy mentéséhez nem érhető el érvényes azonosító.':'Az ügykezeléshez szükséges belső naplóforrás jelenleg nem érhető el.')+'</p>'}
    <section class="complaint-internal"><h3>Havi belső megjegyzés</h3><p class="payment-meta">A futár adott havi ügyein közös, a kollégák látják; a futár nem látja.</p>${noteAvailable&&editable?`<form class="complaint-note-form"><label for="complaint-note">Megjegyzés a kollégáknak</label><textarea id="complaint-note" name="note" rows="6" maxlength="20000">${esc(p.complaintNote?.note||'')}</textarea><button class="c360-button" type="submit">Belső megjegyzés mentése</button><p class="complaint-feedback" role="alert"></p></form>`:'<p class="notice">A belső megjegyzés jelenleg nem érhető el.</p>'}<p class="payment-meta">${esc(p.complaintNote?.updated_by||'')} ${p.complaintNote?.updated_at?'· '+c360Date(p.complaintNote.updated_at):''}</p></section><p class="complaint-action-message" role="alert"></p></div>`;
}
function statusDialogComplaints(p){
  const rows=p.complaints||[];
  const selected=rows.find(row=>String(row.id)===statusDialogComplaintId)||rows.find(row=>!['closed','resolved'].includes(row.status))||rows[0];statusDialogComplaintId=selected?String(selected.id||rows.indexOf(selected)):null;
  return `<section class="complaint-view" aria-label="Reklamációs ügyintézés"><div data-complaint-tools>${statusDialogInvestigation(p)}</div>${rows.length?`<label class="complaint-picker">Reklamáció kiválasztása<select id="complaint-selector">${rows.map((row,i)=>`<option value="${esc(row.id||i)}" ${String(row.id||i)===statusDialogComplaintId?'selected':''}>${esc(complaintStatusLabel(row))} · ${esc(complaintActionLabel(row.document_type))} · ${esc((row.message||'').slice(0,90))}</option>`).join('')}</select></label>`:''}<div id="complaint-selected-case">${statusDialogComplaintCase(p)}</div></section>`;
}
function statusDialogInvestigation(p){
  const saved=p.complaintFinanceDetails?.savedRow,routeRows=saved?.usageDetails?.routeRows;
  const routes=Array.isArray(routeRows)?routeRows:null;
  const isSunday=row=>/^\d{4}-\d{2}-\d{2}$/.test(String(row.day||''))&&new Date(row.day+'T12:00:00Z').getUTCDay()===0;
  const express=routes?.filter(row=>/express/i.test(String(row.routeType||''))),sunday=routes?.filter(isSunday);
  const routeList=items=>items?.length?items.map(row=>`<li>${esc(row.day||'—')} · ${esc(row.routeType||'Ismeretlen típus')} · Túra #${esc(row.routeId||'—')}</li>`).join(''):'<li>Nincs ilyen tétel a mentett túrák között.</li>';
  const routeCard=(label,items)=>`<details><summary>${label}: ${items?items.length?`Igen · ${items.length} túra`:'Nem':'Nincs elérhető mentett adat'}</summary>${items?`<ul>${routeList(items)}</ul>`:'<p>A mentett túrabontás nem érhető el.</p>'}</details>`;
  const q=p.complaintStatistics?.qualitySummary;
  const quality=[['No-show','noShowCount','noShow'],['Műszakkésés','lateShiftCount','lateShift'],['Mentesített késés','cleanedTimeWindowLateCount','cleanedTimeWindowLate'],['Nem mentesített késés','uncleanedTimeWindowLateCount','uncleanedTimeWindowLate']];
  const qualityCards=quality.map(([label,countKey,detailKey])=>{const n=q?.[countKey],details=q?.details?.[detailKey];return `<details><summary>${label}: ${n==null?'Nincs adat':Number(n)>0?`Igen · ${esc(n)}`:'Nem'}</summary>${Array.isArray(details)&&details.length?`<ul>${details.map(row=>`<li>${esc(row.date||'—')} · ${esc(row.label||'')} ${esc(row.note||'')}</li>`).join('')}</ul>`:'<p>Nem áll rendelkezésre további részletezés.</p>'}</details>`;}).join('');
  const complaints=p.complaints||[];
  const qualityCases=new Map();for(const events of Object.values(q?.details||{}))for(const event of Array.isArray(events)?events:[])for(const item of event.complaints||[])if(item.id)qualityCases.set(String(item.id),item);
  return `<section class="complaint-investigation"><h3>Ügyvizsgálati adatok · ${esc(p.periodStart?.slice(0,7)||'')}</h3><div class="complaint-investigation-grid">${routeCard('Express túra az elszámolásban',express)}${routeCard('Vasárnapi túra az elszámolásban',sunday)}${qualityCards}<details><summary>Elszámolási reklamációk: ${complaints.length}</summary><ul>${complaints.map(row=>`<li>${esc(complaintStatusLabel(row))} · ${esc(complaintActionLabel(row.document_type))} · ${esc((row.message||'').slice(0,200))}</li>`).join('')||'<li>Nincs rögzített elszámolási reklamáció.</li>'}</ul></details><details><summary>Minőségi eseményekhez kapcsolt reklamációk: ${q?qualityCases.size:'Nincs adat'}</summary><ul>${[...qualityCases.values()].map(item=>`<li>${esc(item.status||'Ismeretlen állapot')} · ${esc(item.created_at?c360Date(item.created_at):'Időpont nem érhető el')}</li>`).join('')||'<li>Nincs megjeleníthető kapcsolt reklamáció.</li>'}</ul></details></div>${p.complaintToolsError?`<p role="alert">${esc(p.complaintToolsError)}</p>`:''}</section>`;
}
function statusDialogFinanceBlocks(snapshot,financeDetails){
  if(!snapshot||!Array.isArray(snapshot.items))return '<div class="empty">Nincs elérhető mentett pénzügyi bontás.</div>';
  const items=new Map(snapshot.items.filter(item=>item.section==='finance').map(item=>[item.item_key,item]));
  if(!items.size)return '<div class="empty">A mentett pénzügyi tételek nem érhetők el.</div>';
  const groups=[['Bevétel','income',[
    ['Alapdíj',['base']],['Borravaló',['tip']],['Késedelmi díj',['delay_bonus']],['Túramegfelelés',['compliance_bonus']],
    ['Cím alapú bónusz',['address_bonus_kifli']],['Lojalitás',['loyalty_bonus']],['Ügyfélértékelési bónusz',['customer_rating']],
    ['Körbónusz',['manual_bonus','bonus']],['Korrekció +',['correction_income']]
  ]],['Kiadás','deductions',[
    ['Autóhasználati díj',['vehicle_fee']],['Eszközhasználati díj',['device_fee']],['ATM hatás',['atm_effect']],
    ['Körmalusz',['manual_malus','malus']],['Fizetési előleg',['salary_advance']],['Céltartalék 10%',['reserve']],
    ['Biztosítási díj',['insurance_fee']],['Korrekció −',['correction_deduction']]
  ]]];
  const amount=keys=>{const key=keys.find(candidate=>items.has(candidate)),item=items.get(key);return !item||item.amount_value==null?'Nincs adat':huf(item.amount_value);};
  const detail=(label,keys)=>{const item=items.get(keys.find(k=>items.has(k))),all=financeDetails?.drilldowns||{},saved=financeDetails?.savedRow,usage=saved?.usageDetails||{};
    let rows=all[label]||all[item?.item_label];
    const key=keys[0],mapping={base:'base',tip:'tip',delay_bonus:'delay_bonus',compliance_bonus:'compliance_bonus'};
    const routeFields={base:'baseFeeHuf',tip:'tipHuf',delay_bonus:'delayBonusHuf',compliance_bonus:'complianceBonusHuf'};
    if(routeFields[key]&&Array.isArray(usage.routeRows)&&usage.routeRows.length)rows=usage.routeRows.map(row=>({Nap:row.day,'Túra':row.routeId,'Típus':row.routeType,'Rendszám':row.vehiclePlate,'Összeg (Ft)':row[routeFields[key]]}));
    if((!Array.isArray(rows)||!rows.length)&&mapping[key])rows=usage.breakdowns?.[mapping[key]];
    if((!Array.isArray(rows)||!rows.length)&&key==='vehicle_fee')rows=usage.vehicle;
    if((!Array.isArray(rows)||!rows.length)&&key==='device_fee')rows=usage.device;
    if((!Array.isArray(rows)||!rows.length)&&['correction_income','correction_deduction','manual_bonus','manual_malus'].includes(key))rows=(saved?.manualCardItems||[]).filter(row=>[key,...keys].includes(row.key));
    if(!Array.isArray(rows)||!rows.length)return '<p>Nincs mentett részletezés ehhez a tételhez.</p>';
    const columns=[...new Set(rows.flatMap(row=>Object.keys(row)))].filter(name=>!['id','key'].includes(name));
    return c360Table(columns,rows.map(row=>columns.map(name=>esc(typeof row[name]==='object'&&row[name]!==null?JSON.stringify(row[name]):row[name]??'—'))));};
  return `<div class="complaint-finance-blocks">${groups.map(([title,total,rows])=>`<section class="complaint-finance-block"><h4>${title}</h4><dl>${rows.map(([label,keys])=>`<div><dt><details><summary>${esc(label)}</summary>${detail(label,keys)}</details></dt><dd>${esc(amount(keys))}</dd></div>`).join('')}<div class="complaint-finance-subtotal"><dt>${title} összesen</dt><dd>${esc(amount([total]))}</dd></div></dl></section>`).join('')}</div>`;
}
function statusDialogFinance(p){
  const comparison=p.financeComparison;
  return `<section class="complaint-finance"><h3>Mentett bevétel és kiadás</h3><p class="payment-meta">${p.financeSnapshot?`${esc(p.financeSnapshot.version)}. mentett változat · ${c360Date(p.financeSnapshot.createdAt)}`:'Nincs mentett változat.'}</p><div data-complaint-finance-blocks>${statusDialogFinanceBlocks(p.financeSnapshot,p.complaintFinanceDetails)}</div><h3>Mentett pénzügyi változások</h3><p class="payment-meta">A legutóbbi mentés és a hozzá hivatkozott előző változat összevetése. Ez nem bizonyítja, hogy a változást a kiválasztott reklamáció okozta.</p>${comparison?.available?`<div class="complaint-context"><span>Előtte: ${esc(comparison.before.version)}. verzió · ${c360Date(comparison.before.createdAt)}</span><span>Utána: ${esc(comparison.after.version)}. verzió · ${c360Date(comparison.after.createdAt)}</span></div>${comparison.rows.length?c360Table(['Tétel','Előtte','Utána','Változás'],comparison.rows.map(row=>[esc(row.label),row.beforeHuf===null?'Nem szerepel a mentésben':huf(row.beforeHuf),row.afterHuf===null?'Nem szerepel a mentésben':huf(row.afterHuf),row.differenceHuf===null?'Nem számolható':huf(row.differenceHuf)])):'<div class="empty">A két mentés pénzügyi tételei nem változtak.</div>'}`:'<div class="empty">Nincs két összekapcsolt, elérhető pénzügyi mentés az összehasonlításhoz. Hiányzó adatot nem mutatunk 0 Ft-ként.</div>'}<p class="payment-meta">A reklamáció megválaszolása és lezárása nem indít új pénzügyi elszámolást.</p></section>`;
}
function selectStatusDialogTab(name){
  const root=$('#status-dialog-body');root.querySelectorAll('[data-status-tab]').forEach(button=>{const selected=button.dataset.statusTab===name;button.setAttribute('aria-selected',String(selected));root.querySelector('#status-panel-'+button.dataset.statusTab).hidden=!selected;});
}
function statusDialogHistory(p){
  const events=[...(p.payment?.events||p.eventLog||[])];
  const add=event=>{if(event.at&&!events.some(row=>row.at===event.at&&row.label===event.label&&row.detail===event.detail))events.push(event);};
  for(const row of p.complaints||[]){add({at:row.created_at,label:'Reklamáció érkezett',detail:row.message,actor:row.created_by,kind:'complaint'});add({at:row.responded_at,label:'Reklamáció megválaszolva',detail:row.admin_response,actor:row.responded_by,kind:'complaint'});}
  for(const current of Object.values(p.complaintAssignments||{}))for(const assignment of [...(current.history||[]),current]){
    add({at:assignment.assignedAt,label:'Reklamáció felelőse kijelölve',detail:assignment.assignee?.name,actor:assignment.assignedBy,kind:'complaint'});
    if(assignment.notification?.sentAt)add({at:assignment.notification.sentAt,label:'Felelős e-mailes értesítése elküldve',detail:assignment.assignee?.name,kind:'complaint'});
  }
  if(p.complaintNote?.note)add({at:p.complaintNote.updated_at,label:'Havi belső ügyintézési napló és megjegyzés',detail:p.complaintNote.note,actor:p.complaintNote.updated_by,kind:'internal_note'});
  for(const saved of [p.financeComparison?.before,p.financeComparison?.after])if(saved)add({at:saved.createdAt,label:`Pénzügyi mentés · ${saved.version}. verzió`,detail:'Mentett pénzügyi változat; a reklamációval való okozati kapcsolat nincs megállapítva.',actor:saved.createdBy});
  events.sort((a,b)=>String(b.at).localeCompare(String(a.at)));return paymentHistory({events});
}
function statusDialogBody(p,kind){
  const failed=(p.sources||[]).filter(s=>s.available===false&&['peopleforce_complaints','peopleforce_documents','peopleforce_card_statuses','courier_finance_snapshot'].includes(s.table));
  const warning=failed.length?'<div class="notice" role="alert">Egyes adatok nem tölthetők be. A hiányzó adat nem jelent lezárt vagy kifizetett állapotot.</div>':'';
  const active=kind==='invoice'?'payment':kind,contents={workflow:()=>statusDialogWorkflow(p,p.payment?.efo?['settlement','tig','invoice_payment']:['settlement','tig','invoice_submit','invoice_check','invoice_payment']),complaints:()=>statusDialogComplaints(p),finance:()=>statusDialogFinance(p),payment:()=>statusDialogPayment(p),profile:()=>'<section class="payment-bank"><h3>Futár számlázási adatlapja</h3><button type="button" class="c360-button" data-invoice-dialog-profile>Adatlap betöltése</button><div data-invoice-dialog-profile-body></div></section>',history:()=>statusDialogHistory(p),documents:()=>statusDialogDocuments(p)};
  return warning+`<div class="status-workspace"><nav class="payment-tabs status-workspace-tabs" role="tablist" aria-label="Havi elszámolás menü">${statusDialogTabs.map(([name,label])=>`<button type="button" role="tab" id="status-tab-${name}" aria-controls="status-panel-${name}" aria-selected="${name===active}" data-status-tab="${name}">${label}</button>`).join('')}</nav>${statusDialogTabs.map(([name])=>`<div role="tabpanel" id="status-panel-${name}" aria-labelledby="status-tab-${name}" ${name===active?'':'hidden'}>${contents[name]()}</div>`).join('')}</div>`;
}
function closeStatusDialog(){statusDialogSequence++;statusDialogPayload=null;$('#courier-status-dialog').close();}
async function openStatusDialog(courierId,status,complaintId=null,month=$('#month').value){
  const dialog=$('#courier-status-dialog'),body=$('#status-dialog-body');
  const sequence=++statusDialogSequence;
  statusDialogPayload=null;
  statusDialogComplaintId=complaintId;
  const courier=(data?.couriers||[]).find(r=>String(r.courierId)===String(courierId));
  const kind=statusDialogKind(status);
  const title={complaints:'Reklamáció',invoice:'Számlaellenőrzés',payment:'Kifizetés',workflow:'Elszámolási folyamat'}[kind];
  $('#status-dialog-title').textContent=`${title} · ${courier?.courierName||courierId}`;
  $('#status-dialog-context').textContent=`#${courierId} · ${monthLabel(month)} · ${status}`;
  body.innerHTML='<div class="empty" role="status">Havi adatok betöltése…</div>';
  if(!dialog.open)dialog.showModal();
  try{
    const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Budapest',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    const p=await api(`/api/courier360?courier=${encodeURIComponent(courierId)}&month=${encodeURIComponent(month)}&date=${encodeURIComponent(today)}`);
    if(sequence!==statusDialogSequence||!dialog.open)return;
    if(String(p.courier?.id)!==String(courierId)||p.periodStart!==month+'-01')throw new Error('A kapott adatok nem a kiválasztott futárhoz és hónaphoz tartoznak.');
    statusDialogPayload=p;body.innerHTML=statusDialogBody(p,kind);dialog.scrollTop=0;
    if(kind==='payment')body.querySelector('[data-payment-template]')?.click();
    const params=new URLSearchParams({courier:String(courierId),month,date:today});
    const [stats,finance]=await Promise.allSettled([
      api('/api/courier360?'+new URLSearchParams({...Object.fromEntries(params),scope:'statistics'})),
      api('/api/courier360-finance-details?'+new URLSearchParams({courier:String(courierId),month}))
    ]);
    if(sequence!==statusDialogSequence||!dialog.open||statusDialogPayload!==p)return;
    if(stats.status==='fulfilled')p.complaintStatistics=stats.value;
    if(finance.status==='fulfilled'&&String(finance.value.snapshotId||'')===String(p.financeSnapshot?.id||''))p.complaintFinanceDetails=finance.value;
    const errors=[];if(stats.status==='rejected')errors.push('A minőségi statisztika nem tölthető be.');
    if(finance.status==='rejected')errors.push('A mentett pénzügyi részletezés nem tölthető be.');
    else if(finance.value.snapshotId&&finance.value.snapshotId!==p.financeSnapshot?.id)errors.push('Új pénzügyi mentés érkezett; nyisd meg újra az ablakot.');
    p.complaintToolsError=errors.join(' ');
    const tools=body.querySelector('[data-complaint-tools]');if(tools)tools.innerHTML=statusDialogInvestigation(p);
    const blocks=body.querySelector('[data-complaint-finance-blocks]');if(blocks)blocks.innerHTML=statusDialogFinanceBlocks(p.financeSnapshot,p.complaintFinanceDetails);
  }catch(error){if(sequence===statusDialogSequence&&dialog.open)body.innerHTML=`<div class="notice" role="alert">Az adatok nem tölthetők be: ${esc(error.message)}</div><button type="button" class="c360-button" data-status-retry="${esc(courierId)}" data-status-month="${esc(month)}" data-status-label="${esc(status)}">Újrapróbálás</button>`;}
}
document.addEventListener('click',event=>{
  const invoiceRecheck=event.target.closest('[data-invoice-dialog-recheck]');
  if(invoiceRecheck){
    const p=statusDialogPayload,status=document.querySelector('[data-invoice-dialog-result]');if(!p||!status)return;
    invoiceRecheck.disabled=true;status.textContent='Ellenőrzés folyamatban…';
    api('/api/courier360-finance-workflow',{method:'POST',body:JSON.stringify({action:'inspect_invoice',courierId:String(p.courier.id),month:p.periodStart.slice(0,7),snapshotId:p.financeSnapshot?.id,documentId:p.payment?.transfer?.document?.id})}).then(result=>{status.style.whiteSpace='pre-wrap';status.textContent=result.validation?.ok?'Az ellenőrzés sikeres; a státusz nem változott.':(result.validation?.checks||[]).filter(x=>x.status==='error').map(x=>`${x.title}: ${x.detail||''}`).join('\n')||'Az ellenőrzés hibát talált.';}).catch(error=>{status.textContent=error.message;}).finally(()=>{invoiceRecheck.disabled=false;});return;
  }
  const taxButton=event.target.closest('[data-profile-tax-check]');
  if(taxButton){
    const p=statusDialogPayload,form=taxButton.closest('form'),output=form.querySelector('[data-profile-tax-result]');if(!p)return;
    if(form.elements.tax_number.value.trim()!==form.dataset.savedTax){output.textContent='Ellenőrzés előtt mentsd el az adószámot.';return;}
    taxButton.disabled=true;output.textContent='Billingo-ellenőrzés folyamatban…';
    api('/api/billingo-tax-check',{method:'POST',body:JSON.stringify({action:'checkCourier',courier:String(p.courier.id)})}).then(result=>{
      if(statusDialogPayload!==p)return;
      output.textContent=result.status==='valid'?'✓ Az adószám érvényes.':'Az adószám érvénytelen.';output.style.color=result.status==='valid'?'#198754':'#c0392b';
      document.dispatchEvent(new CustomEvent('hub-tax-check-updated',{detail:{courier:String(p.courier.id),taxNumber:result.taxNumber,status:result.status,checkedAt:result.checkedAt}}));
    }).catch(error=>{output.textContent=error.message;output.style.color='';}).finally(()=>{taxButton.disabled=false;});return;
  }
  const invoiceProfile=event.target.closest('[data-invoice-dialog-profile]');
  if(invoiceProfile){
    const p=statusDialogPayload,container=document.querySelector('[data-invoice-dialog-profile-body]');if(!p||!container)return;
    container.textContent='Adatlap betöltése…';
    api('/api/courier360-profile?courier='+encodeURIComponent(p.courier.id)).then(({profile,canEditTaxStatus})=>{
      if(statusDialogPayload!==p)return;
      const fields=[['company_name','Vállalkozás neve'],['company_address','Vállalkozás címe'],['tax_number','Adószám'],['billing_email','Számlázási e-mail']];
      container.innerHTML=`<form data-invoice-dialog-profile-form data-expected="${esc(profile.billing_data_updated_at||'')}">${fields.map(([name,label])=>`<label>${label}<input name="${name}" maxlength="300" value="${esc(profile[name]||'')}" ${canEditTaxStatus?'':'disabled'}></label>`).join('')}${canEditTaxStatus?'<button class="c360-button" type="submit">Adatok mentése</button> <button class="c360-button" type="button" data-profile-tax-check>Adószám ellenőrzése Billingóval</button>':''}<p role="status"></p><p data-profile-tax-result role="status"></p></form>`;
      container.querySelector('form').dataset.savedTax=String(profile.tax_number||'').trim();
      container.insertAdjacentHTML('beforeend',`<form data-invoice-dialog-work-start data-expected="${esc(profile.work_start_date||'')}"><h4>Munkakezdés</h4><label>Munkakezdés dátuma<input type="date" name="workStartDate" value="${esc(profile.work_start_date||'')}" ${canEditTaxStatus?'required':'disabled'}></label>${canEditTaxStatus?'<button class="c360-button" type="submit">Munkakezdés mentése</button>':''}<p role="status">A dátum a lojalitási bónusz számításához szükséges.</p></form>`);
    }).catch(error=>{container.textContent=error.message;});return;
  }
  const statusTab=event.target.closest('[data-status-tab],[data-status-open]');
  if(statusTab){const name=statusTab.dataset.statusTab||statusTab.dataset.statusOpen;selectStatusDialogTab(name);if(name==='profile'&&!document.querySelector('[data-invoice-dialog-profile-body] form'))document.querySelector('[data-invoice-dialog-profile]')?.click();return;}
  const complaintAction=event.target.closest('[data-complaint-action]');
  if(complaintAction){const action=complaintAction.dataset.complaintAction;
    if(action==='start'){saveStatusComplaintAction(action,{},complaintAction.closest('.complaint-case'));return;}
    const form=$('.complaint-response-form');form.hidden=false;form.elements.action.value=action;form.querySelector('.complaint-close-fields').hidden=action!=='close';form.elements.financeReviewed.required=action==='close';form.querySelector('.complaint-form-title').textContent=action==='close'?'Válasz és lezárás':action==='reopen'?'Visszanyitás indoklása':'Válasz a futárnak';form.querySelector('textarea').focus();return;
  }
  if(event.target.closest('[data-complaint-cancel]')){$('.complaint-response-form').hidden=true;return;}
  const tab=event.target.closest('[data-payment-tab]');
  if(tab){const view=tab.closest('.payment-view');view.querySelectorAll('[data-payment-tab]').forEach(button=>{const selected=button===tab;button.setAttribute('aria-selected',String(selected));view.querySelector('#'+button.dataset.paymentTab).hidden=!selected});return;}
  const copy=event.target.closest('[data-payment-copy]');
  if(copy){const output=$('#payment-copy-result');if(!navigator.clipboard){output.textContent='Jelöld ki és másold az adatot.';return;}navigator.clipboard.writeText(copy.dataset.paymentCopy).then(()=>{output.textContent='Adat a vágólapra másolva.'}).catch(()=>{output.textContent='A másolás nem sikerült. Jelöld ki és másold az adatot.'});return;}
  if(event.target.closest('[data-payment-reopen]')){const form=$('.payment-reopen-form');form.hidden=false;form.querySelector('textarea').focus();return;}
  if(event.target.closest('[data-payment-reopen-cancel]')){$('.payment-reopen-form').hidden=true;return;}
  if(event.target.closest('[data-payment-record]')){const form=$('.payment-record-form');form.hidden=false;form.querySelector('textarea').focus();return;}
  if(event.target.closest('[data-payment-cancel]')){$('.payment-record-form').hidden=true;return;}
  const button=event.target.closest('[data-status-courier],[data-status-retry]');
  if(button){event.stopPropagation();openStatusDialog(button.dataset.statusCourier||button.dataset.statusRetry,button.dataset.statusLabel,button.dataset.statusComplaint||null,button.dataset.statusMonth);return;}
  if(event.target.closest('[data-status-close]'))closeStatusDialog();
  if(event.target.id==='courier-status-dialog'){
    const box=event.target.getBoundingClientRect();
    if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)closeStatusDialog();
  }
},true);
document.addEventListener('keydown',event=>{
  const statusTab=event.target.closest('[data-status-tab]');
  if(statusTab&&['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();const tabs=[...statusTab.parentElement.querySelectorAll('[data-status-tab]')],i=tabs.indexOf(statusTab),next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(i+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;tabs[next].click();tabs[next].focus();return;}
  const tab=event.target.closest('[data-payment-tab]');if(!tab||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  event.preventDefault();const tabs=[...tab.parentElement.querySelectorAll('[data-payment-tab]')],index=tabs.indexOf(tab),next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;tabs[next].click();tabs[next].focus();
});
document.addEventListener('change',event=>{
  if(event.target.id!=='complaint-selector')return;
  const dirty=$('.complaint-response-form:not([hidden])'),note=$('.complaint-note-form textarea');if((dirty&&dirty.elements.response.value.trim()||note&&note.value!==(statusDialogPayload?.complaintNote?.note||''))&&!window.confirm('A nem mentett válasz vagy belső megjegyzés elvész. Másik ügyre váltasz?')){event.target.value=statusDialogComplaintId;return;}
  statusDialogComplaintId=event.target.value;$('#complaint-selected-case').innerHTML=statusDialogComplaintCase(statusDialogPayload);
});
async function saveStatusComplaintAction(action,fields,container){
  const p=statusDialogPayload,row=(p?.complaints||[]).find(row=>String(row.id)===statusDialogComplaintId),sequence=statusDialogSequence;
  if(!p||!row||container.dataset.saving)return;
  const message=container.matches('.complaint-case')?container.querySelector('.complaint-action-message'):container.querySelector('.complaint-feedback');container.dataset.saving='true';container.querySelectorAll('button').forEach(button=>button.disabled=true);message.textContent='Mentés folyamatban…';
  try{
    const result=await api('/api/courier360-complaint',{method:'POST',body:JSON.stringify({courierId:p.courier.id,month:p.periodStart.slice(0,7),complaintId:row.id,action,expected:{status:row.status,adminResponse:row.admin_response??null,respondedAt:row.responded_at??null},expectedNote:p.complaintNote?.note||'',snapshotId:p.financeSnapshot?.id||'',...fields})});
    if(sequence===statusDialogSequence&&$('#courier-status-dialog').open){await openStatusDialog(p.courier.id,'Reklamáció',row.id,p.periodStart.slice(0,7));const output=$('.complaint-action-message');if(output)output.textContent=result.warning||result.message||'Az ügy módosítása mentve.';}
    if(!['note','assign'].includes(action)&&typeof load==='function')await load();
  }catch(error){if(sequence===statusDialogSequence){message.textContent=error.message;delete container.dataset.saving;container.querySelectorAll('button').forEach(button=>button.disabled=false);}}
}
document.addEventListener('submit',async event=>{
  if(event.target.matches('.complaint-assignment-form')){
    event.preventDefault();const form=event.target,p=statusDialogPayload,row=(p?.complaints||[]).find(row=>String(row.id)===statusDialogComplaintId);
    if(!row)return;
    const operationKey=[row.id,form.elements.assigneeKey.value,p.complaintAssignments?.[row.id]?.assignmentId||''].join('|');
    if(form.dataset.operationKey!==operationKey){form.dataset.operationKey=operationKey;form.dataset.operationId=complaintOperationId();}
    const operationId=form.dataset.operationId;
    await saveStatusComplaintAction('assign',{assigneeKey:form.elements.assigneeKey.value,expectedAssignmentId:p.complaintAssignments?.[row.id]?.assignmentId||'',operationId},form);return;
  }
  if(event.target.matches('.complaint-response-form,.complaint-note-form')){
    event.preventDefault();const form=event.target;
    if(form.matches('.complaint-note-form'))await saveStatusComplaintAction('note',{note:form.elements.note.value},form);
    else await saveStatusComplaintAction(form.elements.action.value,{response:form.elements.response.value,decision:form.elements.decision.value,financeReviewed:form.elements.financeReviewed.checked},form);
    return;
  }
  if(event.target.matches('.payment-bank-form')){
    event.preventDefault();const p=statusDialogPayload,sequence=statusDialogSequence,form=event.target,submit=form.querySelector('[type="submit"]'),message=form.querySelector('.payment-save-message');
    if(!p||submit.disabled)return;
    submit.disabled=true;message.textContent='Bankszámlaszám mentése…';
    try{
      const result=await api('/api/courier360-bank-account',{method:'POST',body:JSON.stringify({courierId:p.courier.id,bankAccount:form.elements.bankAccount.value})});
      if(sequence===statusDialogSequence&&$('#courier-status-dialog').open){await openStatusDialog(p.courier.id,'Kifizetésre vár',null,p.periodStart.slice(0,7));const output=$('#payment-copy-result');if(output)output.textContent=result.warning||'Bankszámlaszám mentve. A kifizetési feltételeket újra ellenőriztük.';}
    }catch(error){if(sequence===statusDialogSequence){message.textContent=error.message;submit.disabled=false;}}
    return;
  }
  if(event.target.matches('.payment-return-form')){
    event.preventDefault();const p=statusDialogPayload,sequence=statusDialogSequence,form=event.target,submit=form.querySelector('[type=submit]'),message=form.querySelector('.payment-save-message');
    if(!p?.payment?.snapshotId||submit.disabled||!form.reportValidity())return;
    submit.disabled=true;message.textContent='Visszahelyezés…';
    try{await api('/api/courier360-workflow-return',{method:'POST',body:JSON.stringify({courierId:p.courier.id,month:p.periodStart.slice(0,7),snapshotId:p.payment.snapshotId,target:form.elements.target.value,note:form.elements.note.value})});if(sequence===statusDialogSequence&&$('#courier-status-dialog').open){await openStatusDialog(p.courier.id,'Kifizetésre vár',null,p.periodStart.slice(0,7));const output=$('#payment-copy-result');if(output)output.textContent='A folyamatot visszahelyeztük.';}if(typeof load==='function')await load();}
    catch(error){if(sequence===statusDialogSequence)message.textContent=error.message;}finally{submit.disabled=false;}return;
  }
  if(event.target.matches('.payment-reopen-form')){
    event.preventDefault();const p=statusDialogPayload,sequence=statusDialogSequence,form=event.target,submit=form.querySelector('[type=submit]'),message=form.querySelector('.payment-save-message');
    if(!p?.payment?.closed||submit.disabled)return;submit.disabled=true;message.textContent='Visszaállítás…';
    try{await api('/api/courier360-payment-reopen',{method:'POST',body:JSON.stringify({courierId:p.courier.id,month:p.periodStart.slice(0,7),note:form.elements.note.value})});if(sequence===statusDialogSequence&&$('#courier-status-dialog').open)await openStatusDialog(p.courier.id,'Kifizetésre vár',null,p.periodStart.slice(0,7));if(typeof load==='function')await load();}
    catch(error){if(sequence===statusDialogSequence){message.textContent=error.message;submit.disabled=false;}}return;
  }
  if(!event.target.matches('.payment-record-form'))return;
  event.preventDefault();const p=statusDialogPayload,sequence=statusDialogSequence,form=event.target,submit=form.querySelector('[type="submit"]'),message=form.querySelector('.payment-save-message');
  if(!p?.payment?.canClose||submit.disabled)return;
  submit.disabled=true;message.textContent='Rögzítés folyamatban…';
  try{
    const result=await api('/api/courier360-payment-close',{method:'POST',body:JSON.stringify({courierId:p.courier.id,month:p.periodStart.slice(0,7),snapshotId:p.payment.snapshotId,note:form.elements.note.value,noCompanyInvoice:form.elements.noCompanyInvoice.checked,companyInvoiceReason:form.elements.companyInvoiceReason.value})});
    if(sequence===statusDialogSequence&&$('#courier-status-dialog').open){await openStatusDialog(p.courier.id,'Kifizetve',null,p.periodStart.slice(0,7));const output=$('#payment-copy-result');if(output)output.textContent=result.emailStatus==='queued'?'Az értesítő küldésre vár; a kézbesítés még nem igazolt.':'A kifizetés már korábban rögzítve volt.';}
    if(typeof load==='function')await load();
  }catch(error){if(sequence===statusDialogSequence){message.textContent=error.message;submit.disabled=false;}}
});
document.addEventListener('submit',async event=>{
  const form=event.target.closest('[data-invoice-dialog-decision],[data-invoice-dialog-profile-form],[data-invoice-dialog-work-start]');if(!form)return;
  event.preventDefault();const p=statusDialogPayload;if(!p||!form.reportValidity())return;
  const button=event.submitter,status=form.querySelector('[role=status]')||document.querySelector('[data-invoice-dialog-result]');if(button)button.disabled=true;
  try{
    if(form.matches('[data-invoice-dialog-work-start]')){
      const result=await api('/api/courier360-profile',{method:'POST',body:JSON.stringify({action:'work_start_date',courier:p.courier.id,workStartDate:form.elements.workStartDate.value,expectedWorkStartDate:form.dataset.expected||null})});
      form.dataset.expected=result.workStartDate;status.textContent=result.auditSaved?'Munkakezdés mentve. Számold újra az elszámolást.':'Munkakezdés mentve, de a változási napló nem menthető. Számold újra az elszámolást.';
    }else if(form.matches('[data-invoice-dialog-profile-form]')){
      const fields=Object.fromEntries(['company_name','company_address','tax_number','billing_email'].map(k=>[k,form.elements[k].value]));
      const result=await api('/api/courier360-profile',{method:'POST',body:JSON.stringify({action:'billing_profile',courier:p.courier.id,fields,expectedUpdatedAt:form.dataset.expected||null})});form.dataset.expected=result.updatedAt;form.dataset.savedTax=fields.tax_number.trim();form.querySelector('[data-profile-tax-result]').textContent='';document.dispatchEvent(new CustomEvent('hub-tax-check-updated',{detail:{courier:String(p.courier.id),taxNumber:fields.tax_number.trim()}}));status.textContent=result.auditSaved?'Az adatlap mentve.':'Az adatlap mentve, de a naplózás nem sikerült.';
    }else{
      const decision=button?.value;if(!['approve_invoice','reject_invoice'].includes(decision))return;
      const result=await api('/api/courier360-finance-workflow',{method:'POST',body:JSON.stringify({action:decision,courierId:String(p.courier.id),month:p.periodStart.slice(0,7),snapshotId:p.financeSnapshot?.id,documentId:p.payment?.transfer?.document?.id,note:form.elements.note.value})});
      await openStatusDialog(p.courier.id,'Számla ellenőrzésre vár',null,p.periodStart.slice(0,7));const output=document.querySelector('[data-invoice-dialog-result]');if(output)output.textContent=result.message||'A döntés mentve.';
    }
  }catch(error){if(status)status.textContent=error.message;}finally{if(button)button.disabled=false;}
});
document.addEventListener('cancel',event=>{if(event.target.id==='courier-status-dialog')statusDialogSequence++;},true);
