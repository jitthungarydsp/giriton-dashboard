// Construct a reviewable Billingo document from server-side settlement values.
export function buildExpenseInvoice({courierId,month,type,amount,priceType,vat,partnerId,blockId,fulfillmentDate,dueDate}) {
  if(!/^\d{1,12}$/.test(String(courierId))||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(String(month)))throw new Error('Érvénytelen futár vagy elszámolási hónap.');
  if(!['expense','device'].includes(type)||!['gross','net'].includes(priceType))throw new Error('A számlatípus vagy az összeg típusa hiányzik.');
  if(!Number.isSafeInteger(amount)||amount<=0)throw new Error('A számlázandó összegnek pozitív egész forintnak kell lennie.');
  if(!['27%','18%','5%','0%','AAM','TAM','ÁKK'].includes(vat))throw new Error('Válassz érvényes áfakulcsot.');
  if(!Number.isSafeInteger(partnerId)||partnerId<=0||!Number.isSafeInteger(blockId)||blockId<=0)throw new Error('Hiányzik a Billingo partner vagy számlatömb.');
  for(const date of [fulfillmentDate,dueDate])if(!/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date)||Number.isNaN(Date.parse(date+'T00:00:00Z'))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date)throw new Error('Érvénytelen számladátum.');
  if(dueDate<fulfillmentDate)throw new Error('A fizetési határidő nem lehet korábbi a teljesítésnél.');
  const label=type==='device'?'Eszközhasználati díj':'Autóhasználati díj';
  return {vendor_id:`hub-${courierId}-${month.replace('-','')}-${type}`,partner_id:partnerId,block_id:blockId,type:'invoice',fulfillment_date:fulfillmentDate,due_date:dueDate,payment_method:'wire_transfer',language:'hu',currency:'HUF',paid:false,items:[{name:`${label} – ${month}`,unit_price:amount,unit_price_type:priceType,quantity:1,unit:'db',vat,...(vat==='ÁKK'?{entitlement:'ATK'}:{})}]};
}

// Compute invoice lines from a saved template and saved finance snapshot, never
// from prices supplied by the browser. Missing values are not treated as zero.
export function buildTemplateInvoice({courierId,month,template,snapshot,partnerId,blockId,fulfillmentDate,dueDate,paymentMethod,vatByLine}) {
  const priceType='gross';
  if (!template || !Array.isArray(template.lines) || !template.lines.length || !Array.isArray(snapshot?.items)) throw new Error('Mentett sablon és pénzügyi elszámolás szükséges.');
  if (!['wire_transfer','cash','bankcard'].includes(paymentMethod)) throw new Error('Érvénytelen fizetési mód.');
  if (!['gross','net'].includes(priceType)) throw new Error('Az összeg típusa hiányzik.');
  const keys=['vehicle_fee','device_fee','atm_effect','malus','salary_advance','reserve','insurance_fee','correction_deduction'];
  const amounts=new Map(snapshot.items.filter(x=>x.section==='finance').map(x=>[x.item_key,x.amount_value]));
  const used=new Set();
  const invoiceItems=template.lines.map((line,index)=>{
    if (!line || typeof line.name!=='string' || !line.name.trim() || !Array.isArray(line.sources) || !line.sources.length) throw new Error('Hibás számlasablon.');
    const vat=vatByLine?.[index];
    let total=0;
    for (const key of line.sources) {
      if (!keys.includes(key) || used.has(key)) throw new Error('Érvénytelen vagy ismételt kiadási tétel.');
      used.add(key);
      const raw=amounts.has(key)?amounts.get(key):key==='malus'?amounts.get('manual_malus'):undefined;
      if (raw===null || raw===undefined || raw==='' || !Number.isSafeInteger(Number(raw))) throw new Error('A mentett elszámolás egyik tétele hiányzik vagy érvénytelen.');
      total+=key==='atm_effect'?Math.max(0,-Number(raw)):Math.abs(Number(raw));
    }
    if (!Number.isSafeInteger(total) || total<0) throw new Error('Érvénytelen számlasorösszeg.');
    if (total===0) return null;
    if (!['27%','18%','5%','0%','AAM','TAM','ÁKK'].includes(vat)) throw new Error('Minden számlázott tételhez válassz áfakulcsot.');
    return {name:line.name.trim(),unit_price:total,unit_price_type:priceType,quantity:1,unit:'db',vat,...(vat==='ÁKK'?{entitlement:'ATK'}:{})};
  }).filter(Boolean);
  if (!invoiceItems.length) throw new Error('Nincs pozitív összegű számlázandó tétel.');
  const base=buildExpenseInvoice({courierId,month,type:'expense',amount:1,priceType,vat:'27%',partnerId,blockId,fulfillmentDate,dueDate});
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(template.id||''))) throw new Error('Érvénytelen sablonazonosító.');
  return {...base,vendor_id:`hub-${courierId}-${month.replace('-','')}-${String(template.id).slice(0,8)}`,payment_method:paymentMethod,items:invoiceItems};
}
