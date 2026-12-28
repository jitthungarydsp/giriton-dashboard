(function(root){
  const vehicles={l1_passive:{city:9500,rent:5200},l1_active:{city:9500,rent:6000},l2_passive_small:{city:9500,rent:4500},l2_active_small:{city:10000,rent:5000},l2_active_large:{city:10500,rent:5500}};
  function calculate(input){
    const city=Number(input.city),region=Number(input.region),perRoute=Number(input.addresses),delay=Number(input.delay),compliance=Number(input.compliance),rating=Number(input.rating),loyalty=input.loyaltyEnabled?Number(input.loyalty):0,phone=Number(input.phone),vat=Number(input.vat);
    if(![city,region].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1000)||!Number.isFinite(perRoute)||perRoute<0||perRoute>100||(![0,500,1000,3000].includes(delay)||![0,500,1000,3000].includes(compliance)||![0,150,300,500].includes(rating))||![0,500,1000].includes(loyalty)||!Number.isFinite(phone)||phone<0||phone>100000||!Number.isFinite(vat)||vat<0||vat>100)throw Error('Ellenőrizd a megadott értékeket.');
    const type=input.vehicle||'l1_passive',custom=type==='own';
    const vehicle=vehicles[type];
    if(!custom&&!vehicle)throw Error('Válassz érvényes járműkategóriát.');
    const ownCity=input.ownCity===''||input.ownCity==null?NaN:Number(input.ownCity),ownRegion=input.ownRegion===''||input.ownRegion==null?NaN:Number(input.ownRegion);
    if(custom&&(!Number.isSafeInteger(ownCity)||ownCity<0||ownCity>100000||!Number.isSafeInteger(ownRegion)||ownRegion<0||ownRegion>100000))throw Error('Add meg a saját autó egyedi City és Régió nettó alapdíját, lojalitás nélkül.');
    const cityBase=custom?ownCity:vehicle.city,regionBase=custom?ownRegion:vehicle.city+1500,rent=custom?0:vehicle.rent;
    const routes=city+region,addresses=routes*perRoute;
    const tier=addresses>=750?2500:addresses>=650?2100:addresses>=575?1700:addresses>=500?1300:addresses>=350?900:0;
    const addressBonus=input.addressEligible?tier:0;
    const discount=input.discount?(routes>=70?0.2:routes>=35?0.1:0):0;
    const routeBase=city*cityBase+region*regionBase,carRental=routes*rent,carRentalVat=carRental*vat/100,carRentalGross=carRental+carRentalVat,base=routeBase-carRentalGross,qualityTotal=routes*(delay+compliance+rating),addressTotal=routes*addressBonus,loyaltyTotal=routes*loyalty;
    const total=routeBase+qualityTotal+addressTotal+loyaltyTotal;
    const phoneBefore=routes*phone,phoneDiscount=phoneBefore*discount,phoneNet=phoneBefore-phoneDiscount,phoneVat=phoneNet*vat/100,phoneGross=phoneNet+phoneVat;
    const remaining=total-carRentalGross-phoneGross;
    return {routes,addresses,tier,addressBonus,discount,cityBase,regionBase,rent,routeBase,carRental,carRentalVat,carRentalGross,base,qualityTotal,addressTotal,loyaltyTotal,total,phoneBefore,phoneDiscount,phoneNet,phoneVat,phoneGross,remaining,average:routes?remaining/routes:0};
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
      out.innerHTML='<div class="rc-summary"><article><span>Bevétel összesen</span><strong>'+fmt(x.total)+'</strong><small>Autó- és telefondíj levonása előtt</small></article><article><span>Bevétel és kiadás különbsége</span><strong>'+fmt(x.remaining)+'</strong><small>Adózás és egyéb kiadások előtt</small></article><article><span>Átlag egy körre</span><strong>'+fmt(x.average)+'</strong><small>Autó- és telefondíj levonása után</small></article></div><div class="rc-results"><section class="rc-card"><h3>Bevétel részletei</h3>'+line('Körök / becsült címek',x.routes+' / '+new Intl.NumberFormat('hu-HU',{maximumFractionDigits:1}).format(x.addresses))+line('Alapdíj · nettó, lojalitás nélkül',fmt(x.routeBase))+line('Késedelmi bónusz',fmt(x.routes*Number(inputs.delay)))+line('Túramegfelelési bónusz',fmt(x.routes*Number(inputs.compliance)))+line('Ügyfélértékelési bónusz',fmt(x.routes*Number(inputs.rating)))+line('Címbónusz · '+fmt(x.addressBonus)+' / kör',fmt(x.addressTotal))+line('Lojalitási bónusz',fmt(x.loyaltyTotal))+line('Bevétel összesen',fmt(x.total))+'<h3 class="rc-subtitle">Kiadás · autó- és telefondíj</h3>'+line('Autóhasználat nettó · '+fmt(x.rent)+' / kör',fmt(x.carRental))+line('Autóhasználat áfája · '+Number(inputs.vat)+'%',fmt(x.carRentalVat))+line('Autóhasználat bruttó',fmt(x.carRentalGross))+line('Telefondíj nettó · '+fmt(Number(inputs.phone))+' / kör',fmt(x.phoneBefore))+line('Kedvezmény · '+Math.round(x.discount*100)+'%','−'+fmt(x.phoneDiscount))+line('Nettó díj kedvezmény után',fmt(x.phoneNet))+line('ÁFA · '+Number(inputs.vat)+'%',fmt(x.phoneVat))+line('Fizetendő telefondíj · bruttó','−'+fmt(x.phoneGross))+line('Kiadás összesen · bruttó','−'+fmt(x.carRentalGross+x.phoneGross))+line('Bevétel − kiadás',fmt(x.remaining))+'</section><section class="rc-card"><h3>Összehasonlítás</h3><p>A City / Régió arány a megadott megoszlást követi, egész körre kerekítve.</p><div class="rc-table"><table><thead><tr><th>Kör</th><th>City / Régió</th><th>Cím</th><th>Bevétel</th><th>Bevétel − kiadás</th></tr></thead><tbody>'+scenarios+'</tbody></table></div></section></div>';
    }catch(error){out.textContent=error.message;}};
    const update=event=>{
      if(event.target===form.elements.vehicle){const own=event.target.value==='own';form.querySelector('[data-own-rates]').hidden=!own;for(const input of form.querySelectorAll('[data-own-rates] input')){input.disabled=!own;input.required=own;}}
      if(event.target===form.elements.loyalty)form.elements.loyaltyEnabled.checked=Number(form.elements.loyalty.value)>0;
      if(event.target===form.elements.loyaltyEnabled){
        if(!form.elements.loyaltyEnabled.checked)form.elements.loyalty.value='0';
        else if(Number(form.elements.loyalty.value)===0)form.elements.loyalty.value='1000';
      }
      render();
    };
    form.addEventListener('input',update);
    form.addEventListener('change',update);
    form.addEventListener('submit',event=>{event.preventDefault();if(form.reportValidity())render();});render();
  });
})(globalThis);
