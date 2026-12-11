// Read-only live audit using the actual Hub route calculation.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are supplied through the environment.
const fs=require('node:fs'),vm=require('node:vm');
const output=process.argv[2];if(!output)throw Error('Output JSON path required');
const cache=new Map();let override=null;
async function read(env,schema,table,params){
 if(table==='cfg_jitt_vehicle_rates'&&override)return override;
 const id=JSON.stringify([schema,table,params]);if(cache.has(id))return cache.get(id);
 const promise=(async()=>{
  const result=[],maximum=params.limit||100000;
  for(let offset=0;offset<maximum;offset+=500){
   const url=new URL(process.env.SUPABASE_URL+'/rest/v1/'+table);
   for(const [k,v]of Object.entries({...params,limit:Math.min(500,maximum-offset),offset}))if(v!==undefined&&v!==null&&v!=='')url.searchParams.set(k,v);
   const response=await fetch(url,{headers:{apikey:process.env.SUPABASE_SERVICE_ROLE_KEY,Authorization:'Bearer '+process.env.SUPABASE_SERVICE_ROLE_KEY,'Accept-Profile':schema},signal:AbortSignal.timeout(60000)});
   if(!response.ok)throw Error(schema+'.'+table+' HTTP '+response.status);
   const page=await response.json();result.push(...page);if(page.length<Math.min(500,maximum-offset))return result;
  }
  if(result.length===maximum&&maximum>1)throw Error('Audit limit reached: '+table);
  return result;
 })();cache.set(id,promise);return promise;
}
const source=fs.readFileSync('jitt_hub/worker.js','utf8');
const context={key:v=>String(v??'').trim(),money:v=>Number(v)||0,PUBLIC_SCHEMA:'public',SETTLEMENT_SCHEMA:'settlement',
 courier360Json:v=>typeof v==='string'?JSON.parse(v):v,jsonResponse:v=>v,supabaseFetch:read};
vm.createContext(context);vm.runInContext(source.slice(source.indexOf('function monthlyVehicleFleet'),source.indexOf('async function courier360Statistics')),context);
const plate=v=>String(v||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
(async()=>{
 const months=['2026-11','2026-12'],before=[];
 for(const month of months)before.push(await context.monthlyFinancialOverview({},month,false,'both'));
 const templates=await read({},'settlement','cfg_jitt_vehicle_rates',{deleted_at:'is.null',limit:3000});
 const vehicles=await read({},'public','courier_hub_vehicle_raw',{dsp_id:'eq.8',order:'removed.asc.nullslast,warehouse_id,vehicle_id',limit:4000});
 const plates=new Map(vehicles.map(v=>[plate(v.registration_number),{API:new Set(),Excel:new Set()}]));
 const master=new Map();for(const vehicle of vehicles)if(!master.has(plate(vehicle.registration_number)))master.set(plate(vehicle.registration_number),vehicle);
 for(const data of before)for(const row of data.rows){const p=plate(row.vehiclePlate);if(!p)continue;
  if(!plates.has(p))plates.set(p,{API:new Set(),Excel:new Set()});
  if(row.source==='Excel')plates.get(p).seenExcel=true;
  let price=row;
  if(row.source==='Excel'){
   const v=master.get(p),config=v?.list_response_json||{},detail=v?.detail_response_json?.vehicle||{};
   const code=config.fridgeType||detail.fridgeType||'';
   const fridge=p==='AIIW117'||code.startsWith('ACTIVE')?'Aktív':/^(PASSIVE|EPS_BOX)/.test(code)?'Passzív':null;
   price=context.monthlyRoutePrice(row.day,row.pricingRouteType,config.size||detail.size,row.vehicleFleet,fridge,config.fridgeCapacityLiters??detail.fridgeCapacityLiters,templates);
  }
  const rule=templates.find(r=>r.id===price.priceRuleId);if(rule?.vehicle_band)plates.get(p)[row.source].add(rule.vehicle_band);
 }
 const proposed=[],unconfigured=[];
 for(const [p,sources]of plates){if(!p)continue;const bands=sources.seenExcel?sources.Excel:sources.API;
  const configured=templates.filter(r=>plate(r.vehicle_plate)===p);
  if(configured.length){proposed.push(...configured);continue;}
  if(bands.size!==1){unconfigured.push({plate:p,reason:bands.size?'Ellentmondó kategóriák':'Nincs meghatározható kategória',bands:[...bands]});
   for(const route of ['normal','express','regional'])proposed.push({vehicle_plate:p,route_type:route,is_active:false,valid_from:'2026-11-01',base_amount_huf:null,vehicle_fee_huf:null});continue;}
  const band=[...bands][0];
  for(const rule of templates.filter(r=>!r.vehicle_plate&&r.vehicle_band===band))proposed.push({...rule,id:'proposed:'+p+':'+rule.id,vehicle_plate:p});
 }
 override=proposed;
 const after=[];for(const month of months)after.push(await context.monthlyFinancialOverview({},month,false,'both'));
 const report={checkedAt:new Date().toISOString(),mode:'read-only-projection',classificationSource:'Excel first; inventory refrigerator type; API only without Excel observations',plateCount:plates.size,proposedRules:proposed,unconfigured,months:[]};
 for(let i=0;i<months.length;i++){
  const previous=new Map(before[i].rows.map(r=>[[r.source,r.warehouse,r.courierId,r.routeId].join('/'),r]));
  const rows=after[i].rows.map(r=>{const old=previous.get([r.source,r.warehouse,r.courierId,r.routeId].join('/'));return {...r,previous:{base:old?.baseFeeHuf,fee:old?.vehicleUsageFeeHuf,net:old?.netBaseFeeHuf},changed:['baseFeeHuf','vehicleUsageFeeHuf','netBaseFeeHuf'].some(k=>r[k]!==old?.[k]),excelFeeDifference:r.source==='Excel'&&r.sourceVehicleUsageFeeHuf!=null&&r.vehicleUsageFeeHuf!==r.sourceVehicleUsageFeeHuf};});
  const api=new Map(rows.filter(r=>r.source==='API').map(r=>[[r.warehouse,r.courierId,r.routeId].join('/'),r]));
  const pairs=rows.filter(r=>r.source==='Excel').map(r=>({excel:r,api:api.get([r.warehouse,r.courierId,r.routeId].join('/'))})).filter(p=>p.api);
  const differences=pairs.filter(p=>['baseFeeHuf','vehicleUsageFeeHuf','netBaseFeeHuf'].some(k=>p.api[k]!==p.excel[k]));
  const counts={};for(const source of ['API','Excel']){const selected=rows.filter(r=>r.source===source);counts[source]={routes:selected.length,unpriced:selected.filter(r=>r.baseFeeHuf==null||r.vehicleUsageFeeHuf==null).length,changed:selected.filter(r=>r.changed).length,base:selected.reduce((sum,r)=>sum+(r.baseFeeHuf||0),0),vehicleFee:selected.reduce((sum,r)=>sum+(r.vehicleUsageFeeHuf||0),0),net:selected.reduce((sum,r)=>sum+(r.netBaseFeeHuf||0),0)};}
  report.months.push({month:months[i],excelFileName:after[i].excelFileName,counts,matchedApiExcelRoutes:pairs.length,apiExcelDifferences:differences.length,excelFeeDifferences:rows.filter(r=>r.excelFeeDifference).length,rows});
 }
 fs.writeFileSync(output,JSON.stringify(report,null,2));
 console.log(JSON.stringify({plateCount:report.plateCount,unconfigured:report.unconfigured,months:report.months.map(({rows,...rest})=>rest)},null,2));
})().catch(error=>{console.error(error.message);process.exitCode=1;});
