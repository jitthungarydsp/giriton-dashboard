const assert=require('node:assert/strict');
const {calculate}=require('../jitt_hub/route-calculator.js');
const base={city:0,region:0,addresses:15,delay:3000,compliance:3000,rating:500,loyalty:1000,loyaltyEnabled:false,phone:0,vat:0,addressEligible:true,discount:false};
for(const [city,total] of [[1,10800],[10,108000],[25,292500],[30,351000],[40,500000]])assert.equal(calculate({...base,city}).total,total);
assert.equal(calculate({...base,region:40}).total,560000);
assert.equal(calculate({...base,city:40,addressEligible:false}).total,432000);
assert.equal(calculate({...base,city:35,phone:300,vat:27,discount:true}).phoneGross,35*300*.9*1.27);
assert.equal(calculate({...base,city:70,phone:300,discount:true}).discount,.2);
assert.equal(calculate({...base,city:1,loyalty:1000,loyaltyEnabled:true}).total,11800);
assert.equal(calculate({...base,city:1,loyalty:0,loyaltyEnabled:true}).total,10800);
for(const [vehicle,remaining,rent] of [['l1_passive',4300,5200],['l1_active',3500,6000],['l2_passive_small',5000,4500],['l2_active_small',5000,5000],['l2_active_large',5000,5500]]){
 const result=calculate({...base,city:1,region:1,vehicle});assert.equal(result.base,remaining*2+1500);assert.equal(result.carRental,rent*2);
}
const own=calculate({...base,city:1,region:1,vehicle:'own',ownCity:9500,ownRegion:11000});assert.equal(own.base,20500);assert.equal(own.carRental,0);
assert.throws(()=>calculate({...base,city:1,vehicle:'own',ownCity:'',ownRegion:''}));
const fees=calculate({...base,city:35,phone:300,vat:27,discount:true});assert.equal(fees.phoneBefore,10500);assert.equal(fees.phoneDiscount,1050);assert.equal(fees.phoneNet,9450);assert.equal(fees.phoneVat,2551.5);assert.equal(fees.phoneGross,12001.5);
const combined=calculate({...base,city:30,loyaltyEnabled:true,phone:300,vat:27});assert.equal(combined.carRental,156000);assert.equal(combined.carRentalGross,198120);assert.equal(combined.phoneGross,11430);assert.equal(combined.carRentalGross+combined.phoneGross,209550);assert.equal(combined.remaining,327450);
assert.throws(()=>calculate({...base,city:-1}));
console.log('Route calculator: tiers, bonuses, eligibility, costs and discounts verified.');
