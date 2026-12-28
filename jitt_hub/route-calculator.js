(function(root){
  function calculate(input){
    const city=Number(input.city),region=Number(input.region),perRoute=Number(input.addresses),delay=Number(input.delay),compliance=Number(input.compliance),rating=Number(input.rating),loyalty=input.loyaltyEnabled?Number(input.loyalty):0,phone=Number(input.phone),vat=Number(input.vat);
    if(![city,region].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1000)||!Number.isFinite(perRoute)||perRoute<0||perRoute>100||(![0,500,1000,3000].includes(delay)||![0,500,1000,3000].includes(compliance)||![0,150,300,500].includes(rating))||![0,500,1000].includes(loyalty)||!Number.isFinite(phone)||phone<0||phone>100000||!Number.isFinite(vat)||vat<0||vat>100)throw Error('Ellenőrizd a megadott értékeket.');
    const routes=city+region,addresses=routes*perRoute;
    const tier=addresses>=750?2500:addresses>=650?2100:addresses>=575?1700:addresses>=500?1300:addresses>=350?900:0;
    const addressBonus=input.addressEligible?tier:0;
    const discount=input.discount?(routes>=70?0.2:routes>=35?0.1:0):0;
    const base=city*4300+region*5800,qualityTotal=routes*(delay+compliance+rating),addressTotal=routes*addressBonus,loyaltyTotal=routes*loyalty;
    const total=base+qualityTotal+addressTotal+loyaltyTotal;
    const phoneNet=routes*phone*(1-discount),phoneGross=phoneNet*(1+vat/100);
    return {routes,addresses,tier,addressBonus,discount,base,qualityTotal,addressTotal,loyaltyTotal,total,phoneNet,phoneGross,remaining:total-phoneGross,average:routes?total/routes:0};
  }
  root.JittRouteCalculator={calculate};
  if(typeof module!=='undefined'&&module.exports)module.exports={calculate};
  if(typeof document==='undefined')return;
  document.addEventListener('DOMContentLoaded',()=>{
    const form=document.querySelector('#route-calculator-form'),out=document.querySelector('#route-calculator-output');if(!form||!out)return;
    const fmt=n=>new Intl.NumberFormat('hu-HU',{maximumFractionDigits:0}).format(Math.round(n))+' Ft';
    const render=()=>{try{
      const inputs=Object.fromEntries(new FormData(form));inputs.loyaltyEnabled=form.elements.loyaltyEnabled.checked;inputs.addressEligible=form.elements.addressEligible.checked;inputs.discount=form.elements.discount.checked;
      const x=calculate(inputs),fraction=x.routes?Number(inputs.city)/x.routes:1;
      const line=(label,value)=>'<div><span>'+label+'</span><strong>'+value+'</strong></div>';
      const scenarios=[1,10,25,30,40].map(n=>{const city=Math.round(n*fraction),r=calculate({...inputs,city,region:n-city});return '<tr><td>'+n+'</td><td>'+city+' / '+(n-city)+'</td><td>'+new Intl.NumberFormat('hu-HU',{maximumFractionDigits:1}).format(r.addresses)+'</td><td>'+fmt(r.total)+'</td><td>'+fmt(r.remaining)+'</td></tr>'}).join('');
      out.innerHTML='<div class="rc-summary"><article><span>Becsült túradíj</span><strong>'+fmt(x.total)+'</strong><small>Autóhasználati levonás után, eszközdíj előtt</small></article><article><span>Eszközdíj után</span><strong>'+fmt(x.remaining)+'</strong><small>Adózás és egyéb kiadások előtt</small></article><article><span>Átlag egy körre</span><strong>'+fmt(x.average)+'</strong><small>Eszközdíj előtt</small></article></div><div class="rc-results"><section class="rc-card"><h3>Számítás részletei</h3>'+line('Körök / becsült címek',x.routes+' / '+new Intl.NumberFormat('hu-HU',{maximumFractionDigits:1}).format(x.addresses))+line('Megmaradó alapdíj',fmt(x.base))+line('Késedelmi bónusz',fmt(x.routes*Number(inputs.delay)))+line('Túramegfelelési bónusz',fmt(x.routes*Number(inputs.compliance)))+line('Ügyfélértékelési bónusz',fmt(x.routes*Number(inputs.rating)))+line('Címbónusz · '+fmt(x.addressBonus)+' / kör',fmt(x.addressTotal))+line('Lojalitási bónusz',fmt(x.loyaltyTotal))+line('Eszköz díja · bruttó'+(x.discount?' · '+Math.round(x.discount*100)+'% kedvezmény':''),'-'+fmt(x.phoneGross))+'</section><section class="rc-card"><h3>Összehasonlítás</h3><p>A City / Régió arány a megadott megoszlást követi, egész körre kerekítve.</p><div class="rc-table"><table><thead><tr><th>Kör</th><th>City / Régió</th><th>Cím</th><th>Túradíj</th><th>Eszközdíj után</th></tr></thead><tbody>'+scenarios+'</tbody></table></div></section></div>';
    }catch(error){out.textContent=error.message;}};
    form.addEventListener('input',render);form.addEventListener('change',render);form.addEventListener('submit',e=>e.preventDefault());render();
  });
})(globalThis);
