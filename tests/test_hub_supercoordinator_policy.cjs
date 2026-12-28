const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('supercoordinator policy denies finance, unrelated APIs and privileged methods',()=>{
 const ctx={URL,URLSearchParams,Request,Response,TextEncoder,TextDecoder,Intl,Date,AbortSignal,atob,btoa,console,crypto:require('node:crypto').webcrypto};vm.createContext(ctx);
 vm.runInContext(fs.readFileSync('jitt_hub/worker.js','utf8').replace('export default','const worker ='),ctx);
 assert.equal(ctx.isHubSuperCoordinator({role:'supercoordinator'}),true);
 assert.equal(ctx.isHubSuperCoordinator({role:'coordinator'}),false);
 for(const path of ['/api/settlement-dashboard','/api/courier360-finance-details','/api/hub-finance-workbench','/api/jobs','/api/pwa-finance-source'])assert.equal(ctx.hubSuperCoordinatorEndpointAllowed(path,'GET'),false,path);
 assert.equal(ctx.hubSuperCoordinatorEndpointAllowed('/api/courier360-document','GET'),true);
 assert.equal(ctx.hubSuperCoordinatorEndpointAllowed('/api/courier360-vehicle-search','GET'),true);
 assert.equal(ctx.hubSuperCoordinatorEndpointAllowed('/api/hub-vehicle-day','GET'),true);
 assert.equal(ctx.hubSuperCoordinatorEndpointAllowed('/api/hub-vehicle-day','POST'),false);
 assert.equal(ctx.hubSuperCoordinatorEndpointAllowed('/api/courier360-portrait','PUT'),false);
 assert.equal(ctx.hubSuperCoordinatorEndpointAllowed('/api/courier-reki','GET'),true);
 assert.equal(ctx.hubSuperCoordinatorEndpointAllowed('/api/hub-quality','POST'),true);
 const profile=ctx.superCoordinatorCourierProfile({courier_id:42,courier_name:'Teszt',email:'x@example.test',bank_account_number:'secret',tax_number:'secret',future_finance_field:'secret'});
 assert.deepEqual(JSON.parse(JSON.stringify(profile)),{courier_id:42,courier_name:'Teszt',email:'x@example.test'});
 const projected=ctx.superCoordinatorOperationalProjection({courier:{id:'42',name:'Teszt',bankAccount:'secret'},finance:{payable:100},
  operational:{route:{id:'12',stops:[{address:'Teszt utca',tipHuf:300}],tipHuf:300},unknownFinance:200},
  monthlyPerformance:{total:1,tipHuf:300,items:[{id:'12',date:'2026-12-01',tipHuf:300}]},
  qualitySummary:{lateShiftCount:2,details:{lateShift:[{date:'2026-12-01',note:'Megjegyzés'}]}},payment:{amount:50}});
 assert.deepEqual(JSON.parse(JSON.stringify(projected)),{courier:{id:'42',name:'Teszt'},operational:{route:{id:'12',stops:[{address:'Teszt utca'}]}},monthlyPerformance:{total:1,items:[{id:'12',date:'2026-12-01'}]},qualitySummary:{lateShiftCount:2,details:{lateShift:[{date:'2026-12-01',note:'Megjegyzés'}]}}});
});
test('supercoordinator can search vehicle history',async()=>{
 const ctx={URL,URLSearchParams,Request,Response,Headers,TextEncoder,TextDecoder,Intl,Date,AbortSignal,atob,btoa,console,crypto:require('node:crypto').webcrypto};vm.createContext(ctx);
 vm.runInContext(fs.readFileSync('jitt_hub/worker.js','utf8').replace('export default','const worker ='),ctx);
 const user={role:'supercoordinator',username:'Teszt'};ctx.currentPwaUser=async()=>user;ctx.requireDashboardUser=async()=>({user});
 ctx.supabaseFetch=async()=>[{courier_id:9224,courier_name:'Teszt Futár',vehicle_plate:'AIHT643',work_date:'2026-12-27'}];
 const response=await ctx.hubFetch(new Request('https://example.test/api/courier360-vehicle-search?plate=AIHT643&month=2026-12'),{});
 assert.equal(response.status,200);const payload=await response.json();assert.equal(payload.couriers[0].courierName,'Teszt Futár');assert.equal(payload.couriers[0].vehiclePlate,'AIHT643');
 const worker=vm.runInContext('worker',ctx),scoped=await worker.fetch(new Request('https://example.test/api/courier360-vehicle-search?plate=AIHT643&month=2026-12'),{},{}),projected=await scoped.json();
 assert.equal(projected.couriers[0].lastUsedOn,'2026-12-27');assert.equal(projected.couriers[0].courierName,'Teszt Futár');
});
