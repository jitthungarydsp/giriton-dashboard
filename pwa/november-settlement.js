const novemberExpenseKeys = new Set(["vehicle_fee", "device_fee", "malus", "salary_advance", "reserve", "insurance_fee", "correction_deduction", "atm_effect"]);
const novemberDuplicateKeys = new Set(["payable", "bonus_malus", "reserve_status", "previous_excel_balance"]);
const novemberRouteFields = {base: "baseFeeHuf", tip: "tipHuf", delay_bonus: "delayBonusHuf", compliance_bonus: "complianceBonusHuf"};

function resetNovemberSettlement() {
  for (const id of ["#november-summary", "#november-invoices", "#november-payment"]) $(id).hidden = true;
  const form = $("#invoice-submit-form");
  if (form.parentElement.id === "november-invoice-form-slot") {
    $("#legacy-invoice-form-slot").after(form);
    form.classList.remove("november-invoice-form");
    form.hidden = false;
    $("#tig-reference").value = "";
    $("#tig-reference").readOnly = false;
  }
}

function novemberCards(workflow, expense) {
  return (workflow.financialBreakdown?.cards || []).filter(card => {
    if (novemberDuplicateKeys.has(card.key) || card.amountKind === "count") return false;
    if (["kiflis_bonus_malus", "other", "atm_effect"].includes(card.key)) {
      if (!Number(card.amountHuf)) return false;
      return (Number(card.amountHuf) < 0) === expense;
    }
    return novemberExpenseKeys.has(card.key) === expense;
  });
}

function novemberCases(workflow, action) {
  return (workflow.complaints?.[action] || []).filter(item => novemberCaseStatus(item) !== "deleted");
}

function novemberCaseStatus(item) {
  return String(item?.status || "").trim().toLowerCase();
}

function novemberCaseClosed(item) {
  return ["resolved", "closed"].includes(novemberCaseStatus(item));
}

function novemberCaseAnswered(item) {
  return novemberCaseClosed(item) || Boolean(String(item?.admin_response || "").trim() || item?.responded_at);
}

function novemberComplaintAllowed(workflow) {
  const config = workflow.novemberSettlement;
  return !workflow.viewerReadOnly && !config.accepted && (config.canComplain ?? config.canAccept);
}

function novemberTable(headers, rows) {
  return `<div class="november-table"><table><thead><tr>${headers.map(label => `<th scope="col">${escapeHtml(label)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map(row => `<tr>${row.map(value => `<td>${escapeHtml(value)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

function novemberCard(card, routeRows) {
  const title = card.key === "base" ? "Túraalap" : card.label;
  const value = card.amountHuf == null ? "Nincs adat" : formatHuf(card.amountHuf);
  const field = novemberRouteFields[card.key];
  const routeDetails = field ? routeRows.filter(row => row[field] != null) : [];
  const items = (card.items || []).filter(item => item.amountHuf != null);
  const table = routeDetails.length ? novemberTable(["Nap", "Túra és jármű", "Összeg"], [
    ...routeDetails.map(row => [row.day, [row.routeId, row.warehouse, row.routeType, row.vehiclePlate].filter(Boolean).join(" · "), formatHuf(row[field])]),
    ...items.filter(item => item.isManual).map(item => ["—", ["Kézi tétel", item.label, item.note].filter(Boolean).join(" · "), formatHuf(item.amountHuf)]),
  ]) : "";
  const manual = table ? [] : items;
  const detail = manual.length ? novemberTable(["Tétel", "Összeg"], manual.map(item => [
    [item.label, item.note].filter(Boolean).join(" · "), formatHuf(item.amountHuf),
  ])) : "";
  return `<details class="november-line"><summary><span>${escapeHtml(title)}</span><strong>${escapeHtml(value)}</strong></summary>
    <div class="november-line-details">${table}${detail || (!table ? "<p>Nincs külön tételes bontás.</p>" : "")}</div></details>`;
}

function novemberGroup(workflow, expense) {
  const action = expense ? "tig" : "settlement";
  const cases = novemberCases(workflow, action);
  const active = cases.find(item => !novemberCaseClosed(item));
  const heading = expense ? "Kiadás" : "Bevétel";
  const canComplain = novemberComplaintAllowed(workflow);
  const answered = novemberCaseAnswered(active);
  let label = "Reklamáció";
  if (active) label = answered ? "Megválaszolva" : "Reklamálva";
  else if (cases.length) label = canComplain ? "Új reklamáció" : "Lezárt reklamációk";
  const cards = novemberCards(workflow, expense);
  return `<section class="november-group"><header><h4>${heading}</h4>
    ${cases.length || canComplain || workflow.viewerReadOnly ? `<button type="button" class="secondary" data-november-case="${action}"
      data-tone="${answered ? "done" : active ? "pending" : ""}" aria-label="${label} · ${heading}" ${workflow.viewerReadOnly && !cases.length ? "disabled" : ""}>${label}</button>` : ""}</header>
    ${cards.map(card => novemberCard(card, workflow.financialBreakdown.routeRows || [])).join("") || "<p>Nincs megjeleníthető tétel.</p>"}</section>`;
}

function novemberWorkflowHeld(workflow) {
  return Boolean(workflow?.workflowHeld || workflow?.states?.manual_process_hold?.status === 'done');
}
function novemberSummaryBlocked(workflow) {
  return novemberWorkflowHeld(workflow) || Boolean(workflow?.workflowGates?.summary?.locked);
}
function novemberInvoiceBlocked(workflow) {
  return novemberSummaryBlocked(workflow) || Boolean(workflow?.workflowGates?.invoice_manage?.locked || workflow?.workflowGates?.invoice_upload?.locked);
}
let novemberGateRefreshTimer;
function scheduleNovemberGateRefresh(workflow) {
  clearTimeout(novemberGateRefreshTimer);
  const times=Object.values(workflow?.workflowGates||{}).filter(gate=>gate?.locked&&gate.unlockAt).map(gate=>Date.parse(gate.unlockAt)).filter(Number.isFinite);
  if(!times.length)return;
  const delay=Math.max(15000,Math.min(2147483647,Math.min(...times)-Date.now()+500));
  novemberGateRefreshTimer=setTimeout(()=>{if(typeof loadWorkflow==='function')loadWorkflow({background:true}).catch(()=>{});},delay);
}
function renderNovemberSettlement(workflow) {
  scheduleNovemberGateRefresh(workflow);
  const config = workflow.novemberSettlement;
  const preview = Boolean(workflow.viewerReadOnly);
  const held = novemberSummaryBlocked(workflow);
  const invoiceHeld = novemberInvoiceBlocked(workflow);
  const ready = config.available && config.accepted;
  const paid = workflow.states?.invoice_payment?.status === "done";
  const efo = Boolean(workflow.efoInvoiceSkip);
  const payment = paid || config.paymentReady || (efo && ready);
  const skip = workflow.efoInvoiceSkip || workflow.manualInvoiceSkip;
  const steps = [
    ["Teljesítés-összesítő", ready, !ready && config.available],
    ...efo ? [] : [["Számlakezelés", ready && payment, !invoiceHeld && ready && !payment]],
    ["Kifizetés", paid, !invoiceHeld && ready && payment && !paid],
  ];
  $("#workflow-steps").innerHTML = steps.map(([title, done, active], index) => {
    const content = `<span class="workflow-step-index">${done ? "✓" : index+1}</span><span><strong>${title}</strong><small>${done ? "Kész" : active ? "Aktív" : "Zárolva"}</small></span>`;
    if (index === 0 && ready && !preview) return `<li><button type="button" class="workflow-step november-step-done november-summary-toggle" data-november-summary-toggle aria-expanded="false" aria-controls="november-summary">${content}<span aria-hidden="true">⌄</span></button></li>`;
    return `<li class="workflow-step ${done ? "november-step-done" : ""}" ${active ? 'aria-current="step"' : ""}>${content}</li>`;
  }).join("");

  for (const id of ["#settlement-panel", "#tig-panel", "#invoice-submit-panel", "#invoice-check-panel", "#invoice-payment-panel", "#workflow-admin-actions"]) {
    $(id).classList.add("hidden");
  }
  const summary = $("#november-summary");
  summary.hidden = ready && !preview && !workflow.settlementModificationInProgress;
  const blocked = ["settlement", "tig"].some(action =>
    novemberCases(workflow, action).some(item => !novemberCaseAnswered(item))
  );
  summary.innerHTML = `<h3>Teljesítés-összesítő</h3>${config.available ? `
    <p class="november-reference">Elszámolás azonosítója <strong>${escapeHtml(config.reference)}</strong></p>
    ${novemberGroup(workflow, false)}${novemberGroup(workflow, true)}
    ${held ? '<p class="notice">Az elszámolási folyamatot az adminisztrátor átmenetileg zárolta.</p>' : ''}
    ${workflow.settlementModificationInProgress ? '<p class="notice" role="status">Az elszámolás módosítása folyamatban van, az elfogadás a véglegesítésig nem elérhető.</p>' : ''}
    ${(!ready && config.canAccept) || preview ? `<button type="button" class="primary full-width" data-november-accept ${blocked || preview || held ? "disabled" : ""}>Elfogadom a teljesítés-összesítőt</button>` : ""}
    ${blocked ? "<p class='notice'>Az elfogadáshoz várd meg a reklamáció megválaszolását, vagy vond vissza.</p>" : ""}
  ` : `<p class="notice">${escapeHtml(workflow.financialBreakdown?.message || "A novemberi elszámolás még nincs publikálva.")}</p>`}`;

  $("#november-invoices").hidden = efo || (!ready && !preview);
  $("#november-payment").hidden = (!ready || !payment) && !preview;
  $("#november-payment").innerHTML = `<h3>Kifizetés</h3><p role="status">${paid ? "A kifizetés lezárult." : invoiceHeld ? "A folyamatot az adminisztrátor átmenetileg zárolta." : efo ? "EFO – számla nélkül kifizetésre vár." : "Kifizetésre vár."}</p>`;

  const guide = $("#november-invoice-guide");
  const tig = workflow.tigBreakdown;
  const invoiceGuide = tig ? {...tig, rows: (tig.rows || []).filter(row => row.key !== "cash_service")} : tig;
  const incomeCards = novemberCards(workflow, false);
  const incomeDetails = incomeCards.length ? `<section class="november-invoice-details"><h4>Bevételi tételek részletezése</h4><p>Az elfogadott teljesítés-összesítő tételei.</p>${incomeCards.map(card => novemberCard(card, workflow.financialBreakdown?.routeRows || [])).join("")}</section>` : "";
  guide.innerHTML = (tig?.available ? renderTigBreakdown(invoiceGuide, {hideTotal:true, hideDownload:true}) :
    "<p>A számlázási adatok még nem érhetők el.</p>") + incomeDetails;
  const form = $("#invoice-submit-form");
  if (form.parentElement.id !== "november-invoice-form-slot") $("#november-invoice-form-slot").append(form);
  form.classList.add("november-invoice-form");
  form.hidden = skip || (!preview && (!ready || (!config.canAccept && !workflow.settlementModificationInProgress) || !["empty", "retry"].includes(config.invoiceState)));
  const billingoButton = $("#billingo-create-invoice");
  billingoButton.hidden = String(state.user?.courierId || "") !== "7644" || preview || skip || !ready || !["empty", "retry"].includes(config.invoiceState);
  billingoButton.disabled = billingoButton.hidden || invoiceHeld || (!config.canAccept && !workflow.settlementModificationInProgress);
  for (const control of form.querySelectorAll("input, textarea, button")) control.disabled = form.hidden || preview || invoiceHeld;
  renderInvoiceRequirements(form.hidden || preview);
  $("#gross-amount").placeholder = "";
  $("#invoice-submit-file-label").textContent = "Számlafájl feltöltése";
  $("#tig-reference").value = config.reference;
  $("#tig-reference").readOnly = true;
  const status = $("#november-invoice-status");
  status.dataset.tone = config.invoiceState;
  const labels = {empty:"Feltöltésre vár", retry:"Javítás szükséges", pending:"A számla feltöltése sikeres. Jóváhagyás szükséges.", failed:"A számla ellenőrzése hibát talált. Admin döntésére vár.", approved:"Sikeres számlaellenőrzés"};
  status.textContent = skip ? "A futár számlája nem szükséges." : labels[config.invoiceState] || labels.empty;
  if(invoiceHeld) status.textContent = "A számlafeltöltést az adminisztrátor átmenetileg zárolta.";
  const incomeDocs = workflow.documents?.invoice || [];
  const existingDocs = $("#november-income-documents");
  existingDocs.innerHTML = incomeDocs.length ? documentList(incomeDocs) : "";
  if (["retry", "failed"].includes(config.invoiceState) && config.invoiceNote) {
    const note = document.createElement("small");
    note.textContent = config.invoiceNote;
    status.append(note);
  }
  const docs = config.expenseInvoices || [];
  for (const [type, selector] of [["expense", "#november-expense-invoice"], ["device", "#november-device-invoice"]]) {
    const selected = docs.filter(doc => (doc.type || "expense") === type);
    $(selector).innerHTML = selected.length ? selected.map(doc =>
      `<a class="download-link" href="${escapeHtml(doc.downloadUrl)}">${escapeHtml(doc.name)}</a>`).join("") :
      `<p>${escapeHtml(config.expenseError || "Céges feltöltésre vár a Hubból.")}</p>`;
  }
}

function novemberCaseDetails(item) {
  return `<p class="complaint-text">${escapeHtml(item.message)}</p>
    ${novemberCaseAnswered(item)
      ? `<h4>Válasz</h4><p class="complaint-text">${escapeHtml(item.admin_response || (novemberCaseClosed(item) ? "Lezárva" : "Megválaszolva"))}</p>`
      : ""}`;
}

function openNovemberCase(action) {
  const workflow = state.workflow;
  const dialog = $("#november-complaint");
  const body = $("#november-complaint-body");
  const cases = novemberCases(workflow, action);
  const item = cases.find(item => !novemberCaseClosed(item));
  const history = cases.filter(novemberCaseClosed);
  const historyHtml = history.length
    ? `<details ${!item && !novemberComplaintAllowed(workflow) ? "open" : ""}><summary>Lezárt reklamációk (${history.length})</summary>
        ${history.map(closed => `<div class="complaint-row">${novemberCaseDetails(closed)}</div>`).join("")}</details>`
    : "";
  const expense = action === "tig";
  const title = expense ? "Kiadás" : "Bevétel";
  $("#november-complaint-title").textContent = title + " · Reklamáció";
  $("#november-complaint-status").textContent = "";
  const close = '<button type="button" class="secondary" data-november-close>Bezárás</button>';
  const readonly = workflow.viewerReadOnly || workflow.novemberSettlement.accepted;
  if (item) {
    const withdraw = !readonly && !novemberCaseAnswered(item)
      ? '<button type="button" class="secondary" data-november-withdraw>Visszavonás</button>'
      : "";
    body.innerHTML = `${novemberCaseDetails(item)}${historyHtml}${withdraw}${close}`;
  } else if (novemberComplaintAllowed(workflow)) {
    const categories = [...new Set(novemberCards(workflow, expense).map(card => card.label).concat("Egyéb észrevétel"))];
    body.innerHTML = `<form data-november-send><fieldset><legend>Érintett kategóriák</legend>${categories.map(label =>
      `<label class="checkbox-line"><input type="checkbox" name="category" value="${escapeHtml(label)}">${escapeHtml(label)}</label>`).join("")}</fieldset>
      <label>Mi a probléma?<textarea name="message" rows="4" maxlength="1200" required></textarea></label>
      <button class="primary" type="submit">Reklamáció elküldése</button>${close}</form>${historyHtml}`;
    body.querySelector("form").onsubmit = event => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      const categories = values.getAll("category");
      const message = values.get("message").trim();
      if (!categories.length || !message) {
        $("#november-complaint-status").textContent = "Válassz kategóriát, és írd le a problémát.";
        return;
      }
      runNovemberComplaint(dialog, workflow, "/api/workflow/complaints", {month:workflow.month, action, categories, message});
    };
  } else {
    body.innerHTML = `${historyHtml}${close}`;
  }
  body.querySelector("[data-november-close]").onclick = () => dialog.close();
  const withdraw = body.querySelector("[data-november-withdraw]");
  if (withdraw) withdraw.onclick = () => runNovemberComplaint(dialog, workflow, `/api/workflow/complaints/${encodeURIComponent(item.id)}/withdraw`);
  if (!dialog.open) dialog.showModal();
}

async function runNovemberComplaint(dialog, workflow, path, body) {
  if (dialog.dataset.busy) return;
  dialog.dataset.busy = "1";
  for (const button of dialog.querySelectorAll("button")) button.disabled = true;
  const status = $("#november-complaint-status");
  status.textContent = body ? "Küldés folyamatban. Várunk a beérkezés visszaigazolására." : "Visszavonás folyamatban…";
  try {
    const result = await api(path,{method:"POST",body:body ? JSON.stringify(body) : undefined,silentLoading:true});
    if (state.workflow === workflow) {
      state.workflow = result.workflow;
      renderWorkflow();
      showWorkflowMessage(body ? "A reklamáció beérkezett a Hubba." : "A reklamációt visszavontad.");
    }
    dialog.close();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    delete dialog.dataset.busy;
    for (const button of dialog.querySelectorAll("button")) button.disabled = false;
  }
}

document.addEventListener("cancel", event => {
  if (event.target.id === "november-complaint" && event.target.dataset.busy) event.preventDefault();
}, true);
document.getElementById("billingo-create-invoice").addEventListener("click", async event => {
  const button = event.currentTarget;
  const workflow = state.workflow;
  if (!workflow || button.disabled || novemberInvoiceBlocked(workflow)) return;
  button.disabled = true;
  showWorkflowMessage("A Billingo-számla készítése folyamatban van…");
  try {
    const result = await api("/api/invoices/billingo", {method:"POST", body:JSON.stringify({month:workflow.month, snapshotId:workflow.financialBreakdown?.snapshotId})});
    state.workflow = result.workflow;
    renderWorkflow();
    showWorkflowMessage(`A számla elkészült és beérkezett: ${result.invoiceNumber}.`);
  } catch (error) {
    showWorkflowMessage(error.message, true);
    button.disabled = false;
  }
});

document.addEventListener("click", async event => {
  const summaryToggle = event.target.closest("[data-november-summary-toggle]");
  if (summaryToggle) {
    const summary = $("#november-summary");
    summary.hidden = !summary.hidden;
    summaryToggle.setAttribute("aria-expanded", String(!summary.hidden));
    return;
  }
  const complaint = event.target.closest("[data-november-case]");
  if (complaint) {
    openNovemberCase(complaint.dataset.novemberCase);
    return;
  }
  const accept = event.target.closest("[data-november-accept]");
  if (!accept || accept.disabled) return;
  const workflow = state.workflow;
  accept.disabled = true;
  try {
    const result = await api("/api/workflow/november-summary-accept", {method:"POST",body:JSON.stringify({month:workflow.month,snapshotId:workflow.financialBreakdown.snapshotId})});
    if (state.workflow === workflow) {
      state.workflow = result.workflow;
      showWorkflowMessage("");
      renderWorkflow();
    }
  } catch (error) {
    showWorkflowMessage(error.message, true);
    accept.disabled = false;
  }
});
