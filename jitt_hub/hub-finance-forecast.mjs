export function calculateFinanceForecast({row,month,updatedAt,now=new Date()}) {
  const warnings=['Az API-adatok a legutóbb mentett forrásadatokat tükrözik; a gomb az adatokat újraolvassa, nem indít külső szinkront.', 'A hónap végi becslés a teljesített körök eddigi naptári ütemét vetíti előre. A jövőbeli címbónusz-sávot, borravalót, egyedi korrekciókat és nem ismert költségeket nem becsüli.', 'A pénzügyi számítás nettó tételekből indul ki. A tényleges kifizetést a céges számla bruttó összege és az egyéb elszámolási feltételek módosíthatják.'];
  if(!row)return {actual:null,projected:null,warnings:[...warnings,'Ehhez a futárhoz nincs API-ból számolható havi adat.']};
  const missing=[];
  if(row.unpricedCompleted>0)missing.push(`${row.unpricedCompleted} teljesített kör árazása hiányzik`);
  if(row.missingDelayBonus>0)missing.push(`${row.missingDelayBonus} késési bónusz hiányzik`);
  if(row.missingComplianceBonus>0)missing.push(`${row.missingComplianceBonus} túramegfelelési bónusz hiányzik`);
  if(row.missingTips>0)missing.push(`${row.missingTips} kör borravalója hiányzik`);
  if(row.loyaltyBonusHuf==null||/hiány|nem állapíthat|ellenőrizendő/i.test(row.loyaltyStatus||''))missing.push('a lojalitás nem ellenőrizhető');
  if(row.customerRatingBonusHuf==null)missing.push('az ügyfélértékelési bónusz nem érhető el');
  if(row.finalAmountHuf==null)missing.push('az aktuális végösszeg nem számolható');
  if(missing.length)warnings.push('Hiányos forrás: '+missing.join('; ')+'.');
  if(row.customerRatingBonusHuf===0)warnings.push('Az ügyfélértékelési bónusz a rendelkezésre álló adatok szerint 0 Ft.');
  warnings.push('A címbónusz, az ATM-hatás, a biztosítás, a céltartalék és a kézi tételek csak akkor szerepelnek, ha a forrásban vagy a pénzügyi nyilvántartásban rögzítve vannak.');
  const actual=row.finalAmountHuf==null?null:Number(row.finalAmountHuf);
  const current=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Budapest',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  const synced=updatedAt&&Number.isFinite(Date.parse(updatedAt))?new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Budapest',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(updatedAt)):null;
  let projected=null,elapsed=null,days=null,increment=null;
  if(month===current.slice(0,7)&&synced?.slice(0,7)===month&&synced<=current&&Number(row.completed)>0&&actual!=null&&!missing.length){
    elapsed=Number(synced.slice(8,10));const [year,m]=month.split('-').map(Number);days=new Date(Date.UTC(year,m,0)).getUTCDate();
    const base=row.manualBaseRow||row;
    const fields=['netBaseFeeHuf','delayBonusHuf','complianceBonusHuf','customerRatingBonusHuf','loyaltyBonusHuf'];
    if(fields.every(field=>base[field]==null||Number.isFinite(Number(base[field])))){
      const variable=fields.reduce((sum,field)=>sum+Number(base[field]||0),0);
      increment=Math.round(variable*(days-elapsed)/elapsed);projected=Math.round(actual+increment);
    }
  } else if(month===current.slice(0,7)&&!synced)warnings.push('A forrás frissítési ideje nem ismert, ezért a hónap végi becslés nem számolható.');
  else if(month===current.slice(0,7)&&synced?.slice(0,7)!==month)warnings.push('A legutóbbi forrásfrissítés nem erre a hónapra esik, ezért a hónap végi becslés nem számolható.');
  else if(month>current.slice(0,7))warnings.push('Jövőbeli hónapra még nem áll rendelkezésre teljesített körökön alapuló becslés.');
  return {actual:Number.isFinite(actual)?actual:null,projected,elapsedDays:elapsed,daysInMonth:days,projectedChange:increment,asOf:synced,warnings};
}
