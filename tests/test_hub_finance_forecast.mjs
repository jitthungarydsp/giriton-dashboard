import {test} from 'node:test';
import assert from 'node:assert/strict';
import {calculateFinanceForecast} from '../jitt_hub/hub-finance-forecast.mjs';
const now=new Date('2026-12-15T12:00:00Z');
const row={completed:10,finalAmountHuf:180000,netBaseFeeHuf:150000,delayBonusHuf:15000,complianceBonusHuf:15000,customerRatingBonusHuf:5000,loyaltyBonusHuf:5000,loyaltyStatus:'Jogosult',tipHuf:12000};
test('projects only route-derived amounts from saved source date and does not multiply fixed charges or tips',()=>{
 const result=calculateFinanceForecast({row,month:'2026-12',updatedAt:'2026-12-10T12:00:00Z',now});
 assert.equal(result.actual,180000);assert.equal(result.asOf,'2026-12-10');assert.equal(result.elapsedDays,10);assert.equal(result.daysInMonth,31);assert.equal(result.projectedChange,399000);assert.equal(result.projected,579000);
});
test('manual card items are not multiplied by the prediction',()=>{
 const result=calculateFinanceForecast({row:{...row,netBaseFeeHuf:250000,manualBaseRow:row},month:'2026-12',updatedAt:'2026-12-10T12:00:00Z',now});assert.equal(result.projected,579000);
});
test('does not make up a forecast with missing terms, unknown timestamps, future months or no completed trips',()=>{
 for(const input of [{row:{...row,missingDelayBonus:1}},{row:{...row,finalAmountHuf:null}},{row:{...row,missingTips:1}},{row:{...row,customerRatingBonusHuf:null}},{row:{...row,loyaltyStatus:'Hiányzik a munkakezdés'}},{row:{...row,completed:0}},{row,updatedAt:null},{row,month:'2027-01'}]){
  const r=calculateFinanceForecast({row,month:'2026-12',updatedAt:'2026-12-10T12:00:00Z',now,...input});assert.equal(r.projected,null);
 }
 assert.equal(calculateFinanceForecast({row:null,month:'2026-12',now}).actual,null);
});
test('previous month is never extrapolated and stale source timestamp is disclosed',()=>{
 const r=calculateFinanceForecast({row,month:'2026-11',updatedAt:'2026-12-10T12:00:00Z',now});assert.equal(r.projected,null);assert.ok(r.warnings.some(w=>w.includes('bruttó')));
});
