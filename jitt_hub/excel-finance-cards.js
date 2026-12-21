function renderHubExcelFinanceCards(row, month, {esc, huf, efo=false}, includeTotal=true, separateDetails=false, grouped=false) {
  if (!['Excel','API','DevTest'].includes(row?.source)) return '';
  const amount = value => value == null ? 'Ellenőrizendő' : huf(value);
  const negative = value => value == null ? null : Number(value)===0?0:-Math.abs(Number(value));

  function routeTable(key, routes) {
    const fields = {base: 'baseFeeHuf', tip: 'tipHuf', delay_bonus: 'delayBonusHuf', compliance_bonus: 'complianceBonusHuf'};
    if (!fields[key] || !routes?.length) return '';
    const columns = [
      ['Nap', 'day'], ['Raktár', 'warehouse'], ['Autó', 'vehicleFleet'], ['Autó típusa', 'vehicleModel'],
      ['Rendszám', 'vehiclePlate'], ['Túra típusa', 'routeType'], ['Route ID', 'routeId'],
      ['Túraalap', 'baseFeeHuf', true], ['Borravaló', 'tipHuf', true],
    ];
    if (key === 'delay_bonus') columns.push(['Késési bónusz', 'delayBonusHuf', true]);
    if (key === 'compliance_bonus') columns.push(['Túramegfelelés', 'complianceBonusHuf', true]);
    const cell = (value, currency) => value == null || value === '' ? '—' : currency ? amount(value) : value;
    return `<div class="daily-finance-route-scroll" tabindex="0" role="region" aria-label="Túrák tételes bontása">
      <table class="daily-finance-route-table"><thead><tr>${columns.map(([label, field, currency]) =>
        `<th scope="col" class="${currency?'money':''} ${field===fields[key]?'active-amount':''}">${label}</th>`).join('')}</tr></thead>
      <tbody>${routes.map(route => `<tr>${columns.map(([, field, currency]) =>
        `<td class="${currency?'money':''} ${field===fields[key]?'active-amount':''}">${esc(cell(route[field], currency))}</td>`).join('')}</tr>`).join('')}</tbody></table>
    </div>`;
  }

  function table(items) {
    if (!items.length) return '<p>Nincs mentett részletezés.</p>';
    return `<table><thead><tr><th>Tétel</th><th>Mennyiség</th><th>Összeg</th></tr></thead><tbody>${items.map(item =>
      `<tr><td>${esc(item.label)}${item.note ? `<small>${esc(item.note)}</small>` : ''}</td><td>${item.quantity == null ? '—' : `${esc(item.quantity)} ${esc(item.unit || '')}`}</td><td>${item.amountKind==='count'?'—':amount(item.amount)}</td></tr>`
    ).join('')}</tbody></table>`;
  }

    const usage = row.usageDetails || {};
    const detailRow=row.manualBaseRow||row;
    const moneyItem = (label, value) => [{label, amount:value}];
    const adjustmentItems = category => (row.adjustments || []).filter(item => item.category === category).map(item => ({
      label:item.note || ({bonus:'JITT bónusz',malus:'JITT malus',correction_income:'Korrekció +',correction_deduction:'Korrekció -',customer_rating:'Ügyfélértékelés'})[category],
      note:[item.day,item.validFrom && `Érvényes: ${item.validFrom} – ${item.validTo || 'folyamatos'}`].filter(Boolean).join(' · '),
      amount:['malus','correction_deduction'].includes(category)?-Math.abs(item.amount):category==='bonus'?Math.abs(item.amount):item.amount,
    }));
    const otherItems = (row.items || []).filter(item => ['reserve','insurance_fee','reserve_payment_credit','reserve_deduction_credit','previous_excel_balance'].includes(item.key))
      .map(item => ({label:item.label, amount:['reserve','insurance_fee'].includes(item.key) ? -Math.abs(item.amount) : item.amount}));
    const otherAmount = Number(row.otherEffectHuf || 0) - Number(row.correctionIncomeHuf || 0) + Number(row.correctionDeductionHuf || 0);
    const counts = usage.counts || {};
    const countCard = (key,label,value) => [key,label,value,[],0,'count'];
    const optionalCard = (key,label,value,kind='huf') => [key,label,value,[],0,value==null?'unavailable':kind];
    const cards = [
      countCard('orders','Rendelés',counts.orders),
      countCard('routes','Kör',counts.routes ?? row.total),
      countCard('normal_routes','Normál túra',counts.normal),
      countCard('highlighted_routes','Kiemelt túra',counts.highlighted),
      countCard('express_normal_routes','Express normál',counts.expressNormal),
      countCard('express_highlighted_routes','Express kiemelt',counts.expressHighlighted),
      ['base', 'Alapdíj', row.baseFeeHuf, usage.breakdowns?.base || moneyItem('Összes alapdíj, levonás előtt, lojalitás nélkül', detailRow.baseFeeHuf)],
      ['tip', 'Borravaló', row.tipHuf, usage.breakdowns?.tip || moneyItem('Havi borravaló', detailRow.tipHuf)],
      ['delay_bonus', 'Késedelmi díj', row.delayBonusHuf, usage.breakdowns?.delay_bonus || moneyItem('Késési bónusz', detailRow.delayBonusHuf), row.missingDelayBonus],
      ['compliance_bonus', 'Túramegfelelés', row.complianceBonusHuf, usage.breakdowns?.compliance_bonus || moneyItem('Túramegfelelési bónusz', detailRow.complianceBonusHuf), row.missingComplianceBonus],
      ['address_bonus_kifli', month >= '2026-11' ? 'Cím alapú bónusz' : 'Szerződésen kívüli bónusz', row.extraBonusHuf, moneyItem('Excelből feltöltött bónusz', detailRow.extraBonusHuf)],
      ['loyalty_bonus','Lojalitás',row.loyaltyBonusHuf,[{label:row.loyaltyStatus||'Lojalitási bónusz',note:row.loyaltyDetails?.rate!=null?`${row.loyaltyDetails.count} kör × ${huf(row.loyaltyDetails.rate)} · előfoglalás: ${row.loyaltyDetails.bookings}`:null,amount:row.loyaltyBonusHuf}]],
      ['customer_rating', 'Ügyfélértékelési bónusz', row.customerRatingBonusHuf, moneyItem('Ügyfélértékelési bónusz', detailRow.customerRatingBonusHuf)],
      ['payable','Fizetendő',row.finalAmountHuf,moneyItem('Mentett alapösszeg',detailRow.finalAmountHuf)],
      ['correction_income', 'Korrekció +', row.correctionIncomeHuf || 0, adjustmentItems('correction_income')],
      ['correction_deduction', 'Korrekció -', negative(row.correctionDeductionHuf || 0), adjustmentItems('correction_deduction')],
      optionalCard('kiflis_bonus_malus','Kiflis levonások / bónuszok',row.importedBonusMalusHuf),
      ['bonus_malus', 'JITT bónusz / malus', Number(row.bonus || 0)-Number(row.malus || 0), [...adjustmentItems('bonus'),...adjustmentItems('malus')]],
      ['atm_effect', 'ATM hatás', row.atmEffectHuf, moneyItem('Excel ATM-hatás', detailRow.atmEffectHuf)],
      ['vehicle_fee', 'Autóhasználati díj', negative(row.vehicleUsageFeeHuf), usage.vehicle || [], usage.missingVehicle],
      ['device_fee', 'Eszközhasználati díj', negative(row.deviceFeeHuf), usage.device || [], usage.missingDevice],
      ['salary_advance', 'Fizetés előleg', negative(row.activeAdvanceHuf), moneyItem('Fennmaradó fizetéselőleg', negative(detailRow.activeAdvanceHuf))],
      optionalCard('reserve','Céltartalék 10%',negative(row.targetReserveHuf)),
      optionalCard('insurance_fee','Biztosítási díj',negative(row.insuranceFeeHuf)),
      optionalCard('reserve_status','CT státusz',row.reserveStatus,'text'),
      optionalCard('previous_excel_balance','Előző havi egyenleg',row.previousBalanceHuf),
      ['bonus', 'Körbónusz', row.bonus, adjustmentItems('bonus')],
      ['malus', 'Körmalusz', negative(row.malus), adjustmentItems('malus')],
      ['other', 'Egyéb tételek', otherAmount, otherItems],
    ];
    const total = `${includeTotal ? `<div class="hub-excel-finance-total"><span>Végösszeg</span><strong>${amount(row.finalAmountHuf)}</strong><small>Alapdíj − autóhasználat + bónuszok + borravaló + korrekciók + egyéb tételek − malusz − előleg + ATM-hatás − eszközhasználat. ${esc(row.loyaltyStatus||'Lojalitási adat ellenőrzendő.')}</small></div>
      ` : ''}`;
    const renderCard = ([key,label,value,items,missing,kind='huf']) => {
        const countKeys=['orders','routes','normal_routes','highlighted_routes','express_normal_routes','express_highlighted_routes','reserve_status'];
        const manual=(row.manualCardItems||[]).filter(item=>item.key===key || key==='payable'&&!countKeys.includes(item.key) || key==='bonus_malus'&&['bonus','malus'].includes(item.key) || key==='bonus'&&item.key==='bonus_malus' || key==='correction_income'&&item.key==='payable');
        if(kind==='huf'&&manual.length&&!items.length&&value!=null){const prior=Number(value)-manual.reduce((sum,item)=>sum+Number(item.amount||0),0);if(prior)items=[{label:'Korábbi összeg',amount:prior}];}
        items=[...items,...manual];
        const sum = items.reduce((total,item) => total + Number(item.amount || 0), 0);
        const mismatch = kind==='huf' && items.length && value != null && Math.abs(sum-value) > .5;
        const display = kind==='unavailable'||value==null&&kind!=='huf'?'Nincs feltöltött adat':kind==='count'?esc(value):kind==='text'?esc(value):amount(value);
        const content = kind==='unavailable'||kind==='count'&&value==null?'<p>Ehhez a kártyához még nincs feltöltött Hub-adat.</p>':kind==='text'?items.map(item=>`<p>${esc(item.label)} · ${esc(item.note)}</p>`).join(''):table(items);
        const routeDetail=separateDetails?routeTable(key,usage.routeRows):'';
        const detailContent=routeDetail?routeDetail+(manual.length?`<h5>Hozzáadott tételek</h5>${table(manual)}`:''):content;
        if(separateDetails)return `<button type="button" class="daily-finance-card" data-daily-finance-card="${key}" aria-haspopup="dialog"><span>${esc(label)}</span><strong>${value==null?'Nincs adat':display}</strong><small>Részletek megnyitása</small></button><template data-daily-finance-template="${key}"><h4>${esc(label)}</h4>${detailContent}${missing?`<p>${esc(missing)} tétel ellenőrizendő.</p>`:''}</template>`;
        return `<details data-excel-finance-card="${key}"><summary><span>${esc(label)}</span><strong>${display}</strong></summary><div>${content}${missing ? `<p class="hub-excel-finance-warning">${esc(missing)} tétel részlete hiányzik.</p>` : ''}${mismatch ? '<p class="hub-excel-finance-warning">A részletek összege eltér a kártya összegétől.</p>' : ''}</div></details>`;
    };
    if (!grouped) return total + `<div class="hub-excel-finance-grid">${cards.map(renderCard).join('')}</div>`;

    const groups = [
      ['Bevétel', 'income', ['base','tip','delay_bonus','compliance_bonus','address_bonus_kifli','loyalty_bonus','customer_rating','bonus','correction_income']],
      ['Kiadás', 'expense', ['vehicle_fee','device_fee','atm_effect','malus','salary_advance','reserve','insurance_fee','correction_deduction']],
    ];
    const groupedKeys = new Set(groups.flatMap(([, , keys]) => keys));
    const remaining = cards.filter(([key]) => !groupedKeys.has(key));
    const sections = groups.map(([title, kind, keys]) => {
      const entries = keys.map(key => cards.find(card => card[0] === key));
      const amounts = entries.map(([, , value]) => value)
        .filter(value => value != null && value !== '' && Number.isFinite(Number(value)));
      const subtotal = amounts.length ? amounts.reduce((sum, value) => sum + Number(value), 0) : null;
      const upload = efo && kind === 'income'
        ? '<button type="button" class="c360-button" data-c360-finance-step="invoice_payment">EFO · Kifizetés</button>'
        : kind === 'income'
        ? '<button type="button" class="c360-button" data-c360-finance-step="invoice_submit">Számla feltöltése</button>'
        : '<button type="button" class="c360-button" data-c360-expense-invoices="expense" aria-haspopup="dialog">Kiadási számla feltöltése</button><button type="button" class="c360-button" data-c360-expense-invoices="device" aria-haspopup="dialog">Eszközhasználati számla feltöltése</button>';
      const review = !efo && kind === 'income' && month === '2026-11'
        ? '<button type="button" class="c360-button" data-c360-finance-step="invoice_check">Számla jóváhagyása</button>' : '';
      return {
        body: `<section class="hub-finance-group" data-finance-group="${kind}">
          <header><h4>${title}</h4>${upload}${review}</header>${entries.map(renderCard).join('')}
        </section>`,
        subtotal: `<div class="hub-finance-subtotal" data-finance-subtotal="${kind}">
          <span>${title} összesen</span><strong>${subtotal == null ? 'Nincs adat' : esc(amount(subtotal))}</strong>
        </div>`,
      };
    });
    return total + `<div class="hub-finance-groups">${sections.map(section => section.body).join('')}</div>
      <details class="hub-finance-more"><summary>További elszámolási adatok</summary>
        <div class="hub-excel-finance-grid">${remaining.map(renderCard).join('')}</div>
      </details>
      <footer class="hub-finance-totals" aria-label="Havi összesítés">
        ${sections.map(section => section.subtotal).join('')}
      </footer>`;
}

function createHubExcelFinanceCards(panel, {esc, huf}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'hub-excel-finance-dialog';
  dialog.setAttribute('aria-labelledby', 'hub-excel-finance-title');
  panel.append(dialog);
  let selected = null;
  function render(row, month) {
    dialog.innerHTML = `<header><div><h2 id="hub-excel-finance-title">${esc(row.courierName || row.courierId)}</h2><p>${esc(month)} · #${esc(row.courierId)} · Hub Excel-számítás</p></div><button type="button" class="c360-button" data-excel-cards-close>Bezárás</button></header>
      ${renderHubExcelFinanceCards(row,month,{esc,huf})}`;
    dialog.querySelector('[data-excel-cards-close]').onclick = () => dialog.close();
  }

  return {
    open(row, month) {
      if (row?.source !== 'Excel') return;
      selected = {id:String(row.courierId), month};
      render(row, month);
      if (!dialog.open) dialog.showModal();
    },
    refresh(rows, month) {
      if (!dialog.open || !selected) return;
      const row = rows.find(row => row.source === 'Excel' && String(row.courierId) === selected.id);
      if (!row || month !== selected.month) dialog.close();
      else render(row, month);
    },
    close() { dialog.close(); selected = null; },
  };
}
