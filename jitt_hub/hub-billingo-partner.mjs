export function partnerFromCourier(profile, address) {
  const name=String(profile?.company_name||'').trim();
  const tax=String(profile?.tax_number||'').replace(/\D/g,'');
  const postCode=String(address?.postCode||'').trim();
  const city=String(address?.city||'').trim();
  const street=String(address?.street||'').trim();
  if(!name||name.length>255||tax.length!==11)throw new Error('A futár profiljában vállalkozásnév és teljes adószám szükséges.');
  if(!/^\d{4}$/.test(postCode)||!city||city.length>100||!street||street.length>200)throw new Error('Adj meg érvényes irányítószámot, települést és címet.');
  return {name,taxcode:tax.slice(0,8)+'-'+tax.slice(8,9)+'-'+tax.slice(9),address:{country_code:'HU',post_code:postCode,city,address:street}};
}

export function partnerMatchesCourier(partner, partnerId, courierTaxNumber) {
  const tax=String(courierTaxNumber||'').replace(/\D/g,'');
  const partnerTax=String(partner?.taxcode||'').replace(/\D/g,'');
  return Number.isSafeInteger(partnerId)&&partnerId>0&&Number(partner?.id)===partnerId&&tax.length===11&&partnerTax.length>=8&&partnerTax.slice(0,8)===tax.slice(0,8);
}

export async function findBillingoPartners({request,apiKey,taxNumber,companyName,documentIds=[]}) {
  const tax=String(taxNumber||'').replace(/\D/g,'');
  if(tax.length!==11)throw new Error('A futár profiljában teljes adószám szükséges.');
  const rows=value=>Array.isArray(value)?value:Array.isArray(value?.data)?value.data:[];
  const candidates=new Map();
  const add=partner=>{const id=Number(partner?.id);if(partnerMatchesCourier(partner,id,tax))candidates.set(id,partner);};
  const terms=[tax.slice(0,8),tax.slice(0,8)+'-'+tax.slice(8,9)+'-'+tax.slice(9),String(companyName||'').trim()].filter(Boolean);
  for(const term of [...new Set(terms)]) {
    const result=await request('/partners?per_page=100&query='+encodeURIComponent(term),apiKey);
    rows(result).forEach(add);
    if(candidates.size)break;
  }
  if(!candidates.size){
    for(const id of [...new Set(documentIds.map(Number))].filter(id=>Number.isSafeInteger(id)&&id>0).slice(0,5)) {
      const doc=await request('/documents/'+id,apiKey);
      const partnerId=Number(doc?.partner?.id||doc?.document_partner?.id||doc?.partner_id);
      if(!Number.isSafeInteger(partnerId)||partnerId<=0)continue;
      const partner=await request('/partners/'+partnerId,apiKey);
      add(partner);
      if(candidates.size)break;
    }
  }
  return [...candidates.values()];
}
