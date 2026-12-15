/* Shared TIG document markup for the courier PWA and Hub preview. */
(function(global){
function render(tig = {}, options = {}) {
  const escapeHtml = value => String(value ?? "").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#039;");
  const tigValue = value => `${new Intl.NumberFormat("hu-HU", { maximumFractionDigits: 0 }).format(Number(value || 0))} Ft`;
  if (!tig.available) {
    return `<div class="notice">${escapeHtml(tig.message || "A Teljesítés-összesítő bontas meg nincs kesz.")}</div>`;
  }
  const tigDownloadUrl = options.downloadUrl || "#";
  const tigMonth = tig.month || options.month || "";
  const tigIdentifier = tig.documentReference ? `${tigMonth} · ${tig.documentReference}` : tigMonth;
  const rows = (tig.rows || []).filter((row) => row.key !== "cash_deduction" && row.key !== "tig_cash_deduction");
  const transferRows = rows.filter((row) => row.key !== "cash_service");
  const cashRows = rows.filter((row) => row.key === "cash_service");
  const cashTotalHuf = cashRows.reduce((sum, row) => sum + Number(row.grossHuf || 0), 0);
  const tigRowNote = (row) => [
    row.note || "",
    row.performanceDate ? `Teljesítés: ${row.performanceDate}` : "",
    row.paymentDueDate ? `Kifizetés: ${row.paymentDueDate}` : "",
  ].filter(Boolean).join(" · ");
  const renderTigRows = (items) => `
    <div class="tig-table">
      <div class="tig-row head"><span>Tétel</span><span>Netto</span><span>ÁFA</span><span>Brutto</span></div>
      ${items.map((row) => `
        <div class="tig-row ${Number(row.grossHuf || 0) < 0 ? "deduction" : ""}">
          <span><strong>${escapeHtml(row.label || "")}</strong><small>${escapeHtml(tigRowNote(row))}</small></span>
          <span>${tigValue(row.netHuf)}</span>
          <span>${row.vatLabel ? escapeHtml(row.vatLabel) : tigValue(row.vatHuf)}</span>
          <span>${tigValue(row.grossHuf)}</span>
        </div>
      `).join("")}
    </div>
  `;
  const buyer = tig.buyer || {};
  const seller = tig.seller || {};
  const renderPartyBlock = (party, fallbackLabel) => party.name ? `
    <section class="tig-buyer-card">
      <span>${escapeHtml(party.label || fallbackLabel)}</span>
      <strong>${escapeHtml(party.name || "")}</strong>
      ${party.postalCity ? `<small>${escapeHtml(party.postalCity || "")}</small>` : ""}
      ${party.address ? `<small>${escapeHtml(party.address || "")}</small>` : ""}
      ${party.taxNumber ? `<small>Adószám: ${escapeHtml(party.taxNumber || "")}</small>` : ""}
      ${party.periodLabel ? `<small>Teljesítési időszak: ${escapeHtml(party.periodLabel)}</small>` : ""}
      ${party.performanceDate ? `<small>Teljesítés: ${escapeHtml(party.performanceDate)}</small>` : ""}
      ${party.paymentDueDate ? `<small>Fizetési határidő: ${escapeHtml(party.paymentDueDate)}</small>` : ""}
      ${party.note ? `<small>Megjegyzés: ${escapeHtml(party.note)}</small>` : ""}
    </section>
  ` : "";
  const buyerBlock = renderPartyBlock(buyer, "Vevő");
  const sellerBlock = renderPartyBlock(seller, "Eladó");
  const cashDates = tig.cashDocumentMeta || cashRows[0] || {};
  const cashBuyerBlock = renderPartyBlock({ ...buyer,
    performanceDate: cashDates.performanceDate || "",
    paymentDueDate: cashDates.paymentDueDate || "",
    label: "Vevő - KP számla" }, "Vevő - KP számla");
  const cashSellerBlock = renderPartyBlock({ ...seller, label: "Eladó - KP számla" }, "Eladó - KP számla");
  return `
    ${options.hideDownload ? '' : `<div class="tig-toolbar">
      <a class="download-link tig-download-link" href="${escapeHtml(tigDownloadUrl)}">Teljesítés-összesítő letöltése PDF-ben</a>
    </div>`}
    ${options.hideTotal ? '' : `<section class="tig-total-card">
      <span>Teljesítés-összesítő végösszeg</span>
      <strong>${tigValue(tig.finalTotalHuf)}</strong>
      <small>${escapeHtml(tigIdentifier)}</small>
    </section>`}
    <div class="tig-party-grid">${buyerBlock}${sellerBlock}</div>
    ${transferRows.length ? renderTigRows(transferRows) : ""}
    ${cashRows.length && cashTotalHuf > 1000 ? `
      <section class="tig-cash-invoice">
        <div class="tig-cash-heading">
          <span>Külön KP számla szükséges</span>
          <strong>${tigValue(cashTotalHuf)}</strong>
          <em>Készpénzes teljesítés</em>
          <small>A KP tételt külön számlán kell kiállítani. Aznapi teljesítés, aznapi kifizetés, TAM.</small>
        </div>
        <div class="tig-party-grid">${cashBuyerBlock}${cashSellerBlock}</div>
        ${renderTigRows(cashRows)}
      </section>
    ` : ""}
  `;
}
global.JittTigPreview={render};
})(globalThis);
