const assert=require('node:assert/strict');
const {calculate}=require('../jitt_hub/route-calculator.js');
const base={city:0,region:0,addresses:15,delay:3000,compliance:3000,rating:500,loyalty:1000,loyaltyEnabled:false,phone:0,vat:0,addressEligible:true,discount:false};
for(const [city,total] of [[1,16000],[10,160000],[25,422500],[30,507000],[40,708000]])assert.equal(calculate({...base,city}).total,total);
assert.equal(calculate({...base,region:40}).total,768000);
assert.equal(calculate({...base,city:40,addressEligible:false}).total,640000);
assert.equal(calculate({...base,city:35,phone:300,vat:27,discount:true}).phoneGross,35*300*.9*1.27);
assert.equal(calculate({...base,city:70,phone:300,discount:true}).discount,.2);
assert.equal(calculate({...base,city:1,loyalty:1000,loyaltyEnabled:true}).total,17000);
assert.equal(calculate({...base,city:1,loyalty:0,loyaltyEnabled:true}).total,16000);
for(const [vehicle,remaining,rent] of [['l1_passive',4300,5200],['l1_active',3500,6000],['l2_passive_small',5000,4500],['l2_active_small',5000,5000],['l2_active_large',5000,5500]]){
 const result=calculate({...base,city:1,region:1,vehicle});assert.equal(result.base,remaining*2+1500);assert.equal(result.carRental,rent*2);
}
const own=calculate({...base,city:1,region:1,vehicle:'own',ownCity:9500,ownRegion:11000});assert.equal(own.base,20500);assert.equal(own.carRental,0);
assert.throws(()=>calculate({...base,city:1,vehicle:'own',ownCity:'',ownRegion:''}));
const fees=calculate({...base,city:35,phone:300,vat:27,discount:true});assert.equal(fees.phoneBefore,10500);assert.equal(fees.phoneDiscount,1050);assert.equal(fees.phoneNet,9450);assert.equal(fees.phoneVat,2551.5);assert.equal(fees.phoneGross,12001.5);
const combined=calculate({...base,city:30,loyaltyEnabled:true,phone:300,vat:27});assert.equal(combined.carRental,156000);assert.equal(combined.carRentalGross,198120);assert.equal(combined.phoneGross,11430);assert.equal(combined.carRentalGross+combined.phoneGross,209550);assert.equal(combined.total,537000);assert.equal(combined.remaining,327450);
const shown=calculate({...base,city:25,phone:300,vat:27});assert.equal(shown.total,422500);assert.equal(shown.carRentalGross+shown.phoneGross,174625);assert.equal(shown.remaining,247875);
const average=calculate({...base,city:20,phone:300,vat:27});assert.equal(average.remaining,180300);assert.equal(average.average,9015);assert.equal(calculate(base).average,0);
assert.throws(()=>calculate({...base,city:-1}));
console.log('Route calculator: tiers, bonuses, eligibility, costs and discounts verified.');
