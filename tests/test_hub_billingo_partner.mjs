import assert from 'node:assert/strict';
import {partnerFromCourier} from '../jitt_hub/hub-billingo-partner.mjs';
const profile={company_name:'Teszt Vállalkozó',tax_number:'12345678-1-42'};
const address={postCode:'1234',city:'Budapest',street:'Példa utca 1.'};
assert.deepEqual(partnerFromCourier(profile,address),{name:'Teszt Vállalkozó',taxcode:'12345678-1-42',address:{country_code:'HU',post_code:'1234',city:'Budapest',address:'Példa utca 1.'}});
assert.throws(()=>partnerFromCourier({...profile,tax_number:''},address));
assert.throws(()=>partnerFromCourier(profile,{...address,city:''}));
assert.throws(()=>partnerFromCourier(profile,{...address,postCode:'123'}));
