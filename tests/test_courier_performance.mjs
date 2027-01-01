import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {performanceQuery,projectPerformance,fetchPerformance} from '../jitt_hub/courier-performance.mjs';

const query=(extra={})=>new URLSearchParams({from:'2026-12-03',to:'2027-01-01',warehouse:'2',...extra});
test('only validated Courier Hub performance endpoints and warehouse IDs are allowed',()=>{
  const summary=performanceQuery(query());assert.equal(summary.url,'https://courier-hub.kifli.hu/services/courier-hub-service/external/performance/dsp/JIT/couriers?dateFrom=2026-12-03&dateTo=2027-01-01&dspId=8&warehouseId=2');
  const route=performanceQuery(query({type:'routes',courier:'6909',warehouse:'1'}));assert.match(route.url,/courier\/6909\/routes\?/);assert.match(route.url,/warehouseId=1/);
  const detail=performanceQuery(query({type:'detail',courier:'6909'}));assert.match(detail.url,/\/detail\?date=2027-01-01&/);assert.doesNotMatch(detail.url,/dateFrom/);
  for(const params of [query({warehouse:'3'}),query({courier:'../',type:'routes'}),query({from:'2026-02-31'}),query({from:'2027-01-02'})])assert.throws(()=>performanceQuery(params));
});
test('projects only operational fields and preserves Courier Hub values and evaluation window',()=>{
  const payload=projectPerformance('summary',{dateFrom:'2026-12-03',dateTo:'2026-12-31',couriers:[{courierId:6909,courierName:'Bajorhegyi Ádám',orderCount:477,routeCount:37,delayedOrderCount:1,pctOfDelayedOrders:.0021,shiftCount:10,lateCount:0,didNotComeCount:0,pctLateEvaluation:0,pctDidNotComeEvaluation:0,salary:123}]});
  assert.equal(payload.couriers[0].pctOfDelayedOrders,.0021);assert.equal(payload.couriers[0].salary,undefined);assert.equal(payload.dateTo,'2026-12-31');
  const shifts=projectPerformance('shifts',{totalShifts:10,noShowShifts:0,lateLoginShifts:0,shifts:[{date:'2026-12-03',evaluation:'OK'},{date:'2026-12-03',evaluation:'NOT_EVALUATED'}]});assert.equal(shifts.totalShifts,10);assert.equal(shifts.shifts.length,2);
  const detail=projectPerformance('detail',{summary:{courierId:6909,compositeScore:65.01,delayedOrderPct:.19,bank:'secret'},totalRoutes:41,totalDeliveredOrders:521,evaluationDays:28,calculationDate:'2026-12-27',scoreHistory:[{date:'2026-12-27',complianceScorePercentile:58.77}],kpiTimeSeries:[{date:'2026-12-11',delayedOrderPct:6.25}]});
  assert.equal(detail.summary.compositeScore,65.01);assert.equal(detail.summary.bank,undefined);assert.equal(detail.totalRoutes,41);assert.equal(detail.scoreHistory[0].complianceScorePercentile,58.77);
  assert.throws(()=>projectPerformance('summary',{couriers:null}));
});
test('tries a valid backup session and returns a timestamp without exposing credentials',async()=>{
  const calls=[];const data=await fetchPerformance(performanceQuery(query()),[{cookie:'first'},{cookie:'second'}],async(url,opt)=>{calls.push({url,opt});return calls.length===1?new Response('',{status:401}):Response.json({dateFrom:'2026-12-03',dateTo:'2027-01-01',couriers:[{courierId:1,private:'secret'}]});});
  assert.equal(calls.length,2);assert.equal(data.couriers[0].private,undefined);assert.ok(data.fetchedAt);assert.doesNotMatch(JSON.stringify(data),/first|second/);
});
test('overview totals use source counts rather than averaging courier percentages',()=>{
  const ctx={Intl};vm.createContext(ctx);vm.runInContext(fs.readFileSync('jitt_hub/courier-performance.js','utf8'),ctx);
  const s=ctx.JittPerformance.summary([{orderCount:477,delayedOrderCount:1,shiftCount:10,lateCount:0,didNotComeCount:0},{orderCount:23,delayedOrderCount:4,shiftCount:1,lateCount:1,didNotComeCount:0}]);
  assert.equal(s.couriers,2);assert.equal(s.delayRate,.01);assert.equal(s.lateRate,1/11);
  assert.equal(ctx.JittPerformance.summary([{orderCount:null,delayedOrderCount:0,shiftCount:0,lateCount:0,didNotComeCount:0}]).delayRate,null);
});

test('booking comparison uses courier IDs, counts and leaves absent Hub data unknown',()=>{
  const ctx={Intl};vm.createContext(ctx);vm.runInContext(fs.readFileSync('jitt_hub/courier-performance.js','utf8'),ctx);
  const rows=ctx.JittPerformance.compareBookings([{courierId:6909,bookingCount:4},{courierId:7,bookingCount:2}],[{courierId:6909,routeCount:3}]);
  assert.equal(rows[0].ratio,.75);assert.equal(rows[0].difference,1);assert.equal(rows[1].routeCount,null);assert.equal(rows[1].difference,null);
});
