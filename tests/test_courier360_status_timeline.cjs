const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const c={URL,URLSearchParams,Request,Response,fetch,TextEncoder,TextDecoder,Intl,Date,AbortSignal,atob,console};vm.createContext(c);vm.runInContext(fs.readFileSync('jitt_hub/worker.js','utf8').replace('export default','const worker ='),c);
test('loading status has priority over old active route',()=>{assert.equal(c.courier360MonitorStatus('LOADING','',true,true),'Rakodik');assert.equal(c.courier360MonitorStatus('ON_ROUTE','LOADING',true,true),'Rakodik')});
test('fresh departure data shows waiting couriers without asserting queue entry',async()=>{
 const now=new Date('2026-12-28T11:00:00Z');c.courier360DirectMonitor=async()=>[];
 c.supabaseFetch=async(_e,_s,t)=>({courier_hub_live_monitoring_courier_snapshot_latest:[{courier_id:7829,courier_name:'A',route_id:'1',status:'ON_ROUTE',warehouse_code:'BUD2',fetched_at:'2026-12-28T10:58:00Z'}],courier_hub_departure_dashboard_latest:[
  {warehouse_code:'BUD2',status_code:200,fetched_at:'2026-12-28T10:59:00Z',response_json:{routes:[{courierId:7829,status:'LOADING',rampNumber:3,loadingItems:[{name:'Láda',quantity:4}]}],couriersWithoutRoute:[]}},
  {warehouse_code:'BUD1',status_code:200,fetched_at:'2026-12-28T10:59:00Z',response_json:{routes:[],couriersWithoutRoute:[{courierId:9239,courierName:'Várakozó'}]}}
 ]}[t]||[]);
 const data=await (await c.courier360ActiveCouriers({},now,true)).json(),loading=data.couriers.find(x=>x.courierId==='7829'),waiting=data.couriers.find(x=>x.courierId==='9239');
 assert.equal(loading.status,'Rakodik');assert.equal(loading.routeActive,false);assert.equal(loading.loadingDetails.ramp,'3');assert.deepEqual(loading.loadingDetails.items,[{label:'Láda',value:'4'}]);
 assert.equal(waiting.status,'Túrára vár');assert.equal(waiting.warehouse,'BUD1');assert.equal(waiting.queueAt,null);assert.equal(waiting.routeId,null);
});
test('missing loading information is not invented',()=>{assert.equal(c.courier360LoadingDetails({courierId:1}),null)});
