const n=value=>value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value))?Number(value):null;
const ratio=(a,b)=>a===null||b===null?null:b?a/b:0;
const clean=value=>String(value??'').trim();
const shiftValue=row=>row.raw_shift&&typeof row.raw_shift==='object'?row.raw_shift:{};
export function databasePerformance(query,routes,shifts,performanceRoutes=[]){
  const bySlot=new Map();for(const row of shifts){const raw=shiftValue(row),id=[clean(row.courier_id),clean(row.work_date),clean(raw.plannedStart||row.shift_start),clean(raw.plannedEnd||row.shift_end)].join('|');const old=bySlot.get(id);if(!old||clean(row.updated_at)>clean(old.updated_at))bySlot.set(id,row);}shifts=[...bySlot.values()];
  const at=new Date().toISOString(),base={dateFrom:query.from,dateTo:query.to,fetchedAt:at,warehouse:query.warehouse,source:'database'};
  if(query.type==='routes'){
    const byId=new Map(performanceRoutes.map(row=>[String(row.route_id),row]));
    const known=new Set(routes.map(row=>String(row.route_id)));routes=[...routes,...performanceRoutes.filter(row=>!known.has(String(row.route_id))).map(row=>({route_id:row.route_id,work_date:row.work_date}))];
    return {...base,routes:routes.map(r=>{const p=byId.get(String(r.route_id)),raw=p?.raw_route||{};return {routeId:r.route_id,date:r.work_date,vehiclePlate:raw.vehiclePlate||r.vehicle_plate,stopsTotal:raw.stopsTotal??r.stops,deliveredCount:raw.deliveredCount??r.orders,delayedCount:raw.delayedCount??r.late_stop_count,avgDelayMinutes:raw.avgDelayMinutes??null,finalDelayMinutes:raw.finalDelayMinutes??null,warehouseDepartureActual:raw.warehouseDepartureActual||r.departed_at,warehouseArrivalActual:raw.warehouseArrivalActual||r.returned_at};})};
  }
  if(query.type==='shifts'){
    const data=shifts.map(row=>{const s=shiftValue(row);return {date:row.work_date,plannedStart:s.plannedStart||row.shift_start,plannedEnd:s.plannedEnd||row.shift_end,actualStart:s.actualStart||row.actual_start_at,evaluation:s.evaluation||row.evaluation||null};});
    const evaluated=data.filter(row=>row.evaluation&&row.evaluation!=='NOT_EVALUATED');
    return {...base,shifts:data,totalShifts:evaluated.length,noShowShifts:evaluated.filter(row=>row.evaluation==='NO_SHOW').length,lateLoginShifts:evaluated.filter(row=>row.evaluation==='LATE').length};
  }
  const people=new Map();const get=row=>{const id=clean(row.courier_id);if(!id)return null;let p=people.get(id);if(!p){p={courierId:id,courierName:clean(row.courier_name),routeCount:0,orderCount:0,delayedOrderCount:0,shiftCount:0,lateCount:0,didNotComeCount:0};people.set(id,p);}if(!p.courierName&&row.courier_name)p.courierName=clean(row.courier_name);return p;};
  for(const row of routes){const p=get(row);if(!p)continue;p.routeCount++;for(const [field,key] of [['orderCount','orders'],['delayedOrderCount','late_stop_count']]){const value=n(row[key]);p[field]=p[field]===null||value===null?null:p[field]+value;}}
  for(const row of shifts){const p=get(row);if(!p)continue;const state=shiftValue(row).evaluation||row.evaluation;if(!state||state==='NOT_EVALUATED')continue;p.shiftCount++;if(state==='LATE')p.lateCount++;if(state==='NO_SHOW')p.didNotComeCount++;}
  for(const p of people.values()){p.pctOfDelayedOrders=ratio(p.delayedOrderCount,p.orderCount);p.pctLateEvaluation=ratio(p.lateCount,p.shiftCount);p.pctDidNotComeEvaluation=ratio(p.didNotComeCount,p.shiftCount);}
  const timestamps=[...routes,...shifts].map(r=>r.updated_at||r.source_updated_at||r.source_raw_updated_at).filter(Boolean).sort();
  return {...base,couriers:[...people.values()],sourceUpdatedAt:timestamps.at(-1)||null};
}
