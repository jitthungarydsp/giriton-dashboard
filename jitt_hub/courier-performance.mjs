const BASE='https://courier-hub.kifli.hu/services/courier-hub-service/external/performance';
const pick=(item,fields)=>Object.fromEntries(fields.filter(field=>Object.hasOwn(item,field)).map(field=>[field,item[field]]));
const fields={
  summary:['courierId','courierName','orderCount','routeCount','delayedOrderCount','pctOfDelayedOrders','shiftCount','lateCount','didNotComeCount','pctLateEvaluation','pctDidNotComeEvaluation'],
  routes:['routeId','date','vehiclePlate','stopsTotal','deliveredCount','delayedCount','avgDelayMinutes','finalDelayMinutes','warehouseDepartureActual','warehouseArrivalActual'],
  shifts:['date','plannedStart','plannedEnd','actualStart','evaluation'],
};
const validDate=value=>/^20\d\d-\d\d-\d\d$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
export function performanceQuery(params){
  const from=params.get('from')||'',to=params.get('to')||'',warehouse=params.get('warehouse')||'',type=params.get('type')||'summary',courier=params.get('courier')||'';
  if(!validDate(from)||!validDate(to)||from>to||Date.parse(to)-Date.parse(from)>366*86400000)throw Error('Érvényes, legfeljebb 367 napos időszakot válassz.');
  if(!['1','2'].includes(warehouse)||!['summary','routes','shifts','detail','bookings'].includes(type)||(!['summary','bookings'].includes(type)&&!/^\d{1,12}$/.test(courier)))throw Error('Érvénytelen raktár vagy futár.');
  const path=['summary','bookings'].includes(type)?'/dsp/JIT/couriers':`/courier/${courier}/${type}`;
  const query=new URLSearchParams({...type==='detail'?{date:to}:{dateFrom:from,dateTo:to},dspId:'8',warehouseId:warehouse});
  return {type,from,to,warehouse,courier,url:BASE+path+'?'+query};
}
export function projectPerformance(type,payload){
  if(!payload||typeof payload!=='object'||Array.isArray(payload))throw Error('A Courier Hub érvénytelen adatot adott vissza.');
  if(type==='detail'){
    if(!payload.summary||typeof payload.summary!=='object'||Array.isArray(payload.summary))throw Error('A Courier Hub kategorizálási válasza hiányos.');
    return {summary:pick(payload.summary,['courierId','courierName','compositeScore','delayedOrderPct','noShowRate','lateLoginRate','noShowCount','lateLoginCount','delayScore']),
      scoreHistory:Array.isArray(payload.scoreHistory)?payload.scoreHistory.filter(row=>row&&typeof row==='object'&&!Array.isArray(row)).map(row=>pick(row,['date','delayScorePercentile','complianceScorePercentile'])):[],
      kpiTimeSeries:Array.isArray(payload.kpiTimeSeries)?payload.kpiTimeSeries.filter(row=>row&&typeof row==='object'&&!Array.isArray(row)).map(row=>pick(row,['date','delayedOrderPct','noShowRate','lateLoginRate'])):[],calculationDate:payload.calculationDate||null,evaluationDays:payload.evaluationDays??null,totalRoutes:payload.totalRoutes??null,totalDeliveredOrders:payload.totalDeliveredOrders??null};
  }
  const list=type==='summary'?'couriers':type;
  if(!Array.isArray(payload[list])||payload[list].some(row=>!row||typeof row!=='object'||Array.isArray(row)))throw Error('A Courier Hub válasza hiányos.');
  const rows=payload[list].map(row=>pick(row,fields[type]));
  return {dateFrom:payload.dateFrom||null,dateTo:payload.dateTo||null,...(type==='summary'?{couriers:rows}:type==='routes'?{routes:rows}:{shifts:rows,...pick(payload,['totalShifts','noShowShifts','lateLoginShifts'])})};
}
export async function fetchPerformance(query,candidates,fetcher=fetch){
  if(!candidates.length)throw Error('A Courier Hub kapcsolat jelenleg nem érhető el.');
  for(const headers of candidates){
    const response=await fetcher(query.url,{headers:{accept:'application/json',...headers},redirect:'error',signal:AbortSignal.timeout(15000)});
    if(response.status===401||response.status===403)continue;
    if(!response.ok)throw Error('A Courier Hub adatai most nem tölthetők be.');
    return {...projectPerformance(query.type,await response.json()),fetchedAt:new Date().toISOString(),warehouse:query.warehouse};
  }
  throw Error('A Courier Hub munkamenete lejárt; frissítsd a kapcsolatot.');
}
