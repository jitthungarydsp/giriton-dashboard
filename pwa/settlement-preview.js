/* Shared courier settlement cards for PWA and Hub read-only previews. */
(function(global){
const escapeHtml=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#039;');
const formatCount=value=>new Intl.NumberFormat('hu-HU',{maximumFractionDigits:0}).format(Number(value||0));
const formatHuf=value=>formatCount(value)+' Ft';
function formatSignedHuf(value) {
  const amount = Number(value || 0);
  if (amount < 0) return `-${formatHuf(Math.abs(amount))}`;
  if (amount > 0) return `+${formatHuf(amount)}`;
  return formatHuf(0);
}

function formatFinancialValue(item) {
  if(item?.unavailable)return "Nincs feltöltött adat";
  if (item?.amountKind === "count") return formatCount(item.amountHuf);
  return formatSignedHuf(item?.amountHuf);
}

function financialDetailRows(items = []) {
  const visibleItems = (items || []).filter((item) => !item.hidden);
  if (!visibleItems.length) return `<div class="empty-card">Nincs bontott adat ehhez a kártyához.</div>`;
  return `<div class="financial-detail-list">${visibleItems.map((item) => `
    <div class="financial-detail-row">
      <div class="financial-detail-text">
        <strong>${escapeHtml(item.label)}</strong>
        ${item.quantity!=null?`<small class="financial-calculation">${escapeHtml(String(item.quantity))} ${escapeHtml(item.unit||'db')}${item.unitAmountHuf!=null?' × '+escapeHtml(formatHuf(item.unitAmountHuf)):''}</small>`:''}
        <small>${escapeHtml(item.note || "")}</small>
      </div>
      <span>${formatFinancialValue(item)}</span>
    </div>
  `).join("")}</div>`;
}

function qualityDetailAttributes(card, courier, month) {
  if (!["delay_bonus", "compliance_bonus"].includes(card)) return "";
  return `data-quality-card="${escapeHtml(card)}" data-quality-courier="${escapeHtml(courier)}" data-quality-month="${escapeHtml(month)}"`;
}

function qualityDetailsPlaceholder(card) {
  if (!["delay_bonus", "compliance_bonus"].includes(card)) return "";
  return `<div data-quality-details><button class="secondary" type="button" data-quality-retry>${card === "compliance_bonus" ? "Műszakkésések és no-show napok" : "Címkésések napjai"}</button></div>`;
}

function renderSettlementQualityDetails(payload) {
  return `<div class="quality-detail-list">
    ${(payload.groups || []).map((group) => `<section><h4>${escapeHtml(group.label)} · ${Number(group.count || 0)} db</h4>
      ${(group.rows || []).length ? group.rows.map((row) => `<div class="quality-detail-row">
        <strong>${escapeHtml(row.date || "-")}</strong><span>${escapeHtml(row.label || "")}</span>
        <small>${escapeHtml(row.note || "")}</small></div>`).join("") : `<p>${Number(group.count || 0) > 0 ? "A havi összesítésben szerepel, de ehhez nincs mentett napi részlet." : "Nincs ilyen esemény a mentett adatokban."}</p>`}
    </section>`).join("")}
    ${payload.truncated ? `<div class="notice">Az első 200 érintett túra látható.</div>` : ""}
    <button class="secondary" type="button" data-quality-retry>Naplista frissítése</button>
  </div>`;
}

function render(breakdown={},options={}) {
  if(!breakdown.available)return `<div class="notice">${escapeHtml(breakdown.message||"A havi pénzügyi bontás még nincs kész.")}</div>`;
  const previewNotice=options.previewNotice||'';
  const cards = breakdown.cards || [];
  const displayCards = cards.filter((card) => {
    const key = String(card.key || "");
    const tone = String(card.tone || "");
    const label = String(card.label || "").trim().toLowerCase();
    return !["payable", "deductions"].includes(key)
      && tone !== "total"
      && label !== "teljes összeg";
  });
  return `
    ${previewNotice}
    <section class="financial-total-card">
      <span>Teljes kifizetendő összeg</span>
      <strong>${formatHuf(breakdown.totalPayableHuf)}</strong>
      <small>${escapeHtml(breakdown.month || options.month)}</small>
    </section>
    ${options.snapshotRestoreHtml||""}
    <div class="financial-card-grid">
      ${displayCards.map((card) => {
        const editing = options.editingKey === String(card.key || "");
        return `
        <details class="financial-card ${editing ? "editing" : ""} ${escapeHtml(card.tone || "")} financial-card-${escapeHtml(card.key || "item")}" ${qualityDetailAttributes(card.key, options.courier || "", options.month || "")} ${editing || ["base", "tip", "compliance_bonus", "bonus_malus", "atm_effect", "loyalty_bonus", "corrections"].includes(card.key) ? "open" : ""}>
          <summary>
            <div class="financial-card-title">
              <span>${escapeHtml(card.label)}</span>
              ${card.note ? `<small>${escapeHtml(card.note)}</small>` : ""}
              ${card.overrideNote ? `<small>${escapeHtml(card.overrideNote)}</small>` : ""}
            </div>
            <div class="financial-card-summary-side">
              <strong>${formatFinancialValue(card)}</strong>
              ${options.renderCardActions?.(card,editing)||""}
            </div>
          </summary>
          ${editing ? options.renderEditableRows(card) : financialDetailRows(card.items || [])}
          ${qualityDetailsPlaceholder(card.key)}
        </details>
      `;
      }).join("")}
    </div>
    ${options.footerHtml||""}
  `;
}
function complaintMessageHtml(message) {
  let text = String(message || "");
  const heading = "Automatikus számlaellenőrzési hiba:";
  if (text.includes(heading)) {
    // Previously saved errors used pipes instead of line breaks.
    const index = text.indexOf(heading);
    const introduction = text.slice(0, index).trim();
    const errors = text.slice(index + heading.length).trim().replace(/\s*\|\s*/g, "\n\n");
    text = [introduction, heading, errors].filter(Boolean).join("\n\n");
  }
  return escapeHtml(text);
}

function complaintList(complaints) {
  if (!complaints.length) return "";
  return `<div class="complaint-list">${complaints.map((complaint) => `
    <div class="complaint-row"><div><strong class="complaint-message">${complaintMessageHtml(complaint.message)}</strong><small>${escapeHtml(complaint.status)} · ${new Date(complaint.created_at).toLocaleString("hu-HU")}</small>${complaint.admin_response ? `<div class="notice">Admin válasza: ${escapeHtml(complaint.admin_response)}${complaint.responded_by || complaint.responded_at ? `<small>${escapeHtml(complaint.responded_by || "admin")} · ${complaint.responded_at ? new Date(complaint.responded_at).toLocaleString("hu-HU") : ""}</small>` : ""}</div>` : ""}</div>${false ? `<button class="secondary complaint-withdraw" type="button" data-complaint-id="${escapeHtml(complaint.id)}">Visszavonás</button>` : ""}</div>
  `).join("")}</div>`;
}


global.JittSettlementPreview={complaintList,render,financialDetailRows,formatFinancialValue,qualityDetailAttributes,qualityDetailsPlaceholder,renderSettlementQualityDetails};
})(globalThis);
