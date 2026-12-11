const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('jitt_hub/worker.js','utf8');
const route = {routeId:11,deliveryDate:'2026-11-02',routeLayer:'NORMAL',internalVehicle:true,vehicleRegistrationNumber:'ABC123',
  orderCount:12,customerTipsTotal:500,ruleBreakdown:[{feeType:'delay_performance',amount:3000},{feeType:'compliance',amount:1000}]};
const rules = [{id:'rule',vehicle_band:'kifli',route_type:'normal',base_amount_huf:9500,vehicle_fee_huf:6000,valid_from:'2026-11-01'}];
const rule = {id:'bonus',route_type:'normal',day_type:'any',company_amount_huf:3000,courier_amount_huf:3000,calculation_unit:'per_route',valid_from:'2026-11-01'};
const tables = {
  hub_finance_workbook:[{id:'hub-only',session_id:'HUB_2026_11_123456',source_file_name:'November.xlsx',created_at:'2026-12-11',
    routes:[{...route,day:'2026-11-02',warehouse:'BUD1',courierId:'1234',courierName:'Teszt Elek',routeId:'11',vehiclePlate:'ABC123',tipHuf:500,sourceVehicleUsageFeeHuf:6000}],
    adjustments:[{courierId:'1234',atmEffectHuf:-100,extraBonusHuf:200,deviceFeeHuf:300,excelCreditHuf:50}],warnings:[]}],
  courier_financial_overview_raw_bud1:[{courier_id:1234,courier_name:'Teszt Elek',response_json:{routes:[route]}}],
  cfg_jitt_vehicle_rates:rules,
  bill_jitt_invoice_customer_rating_bonus:[{courier_id:1234,average_rating:5,bonus_total_huf:99999,source_spreadsheet_id:'rating'}],
  cfg_jitt_customer_rating_rules:[{route_type:'any',rating_min_percent:4.92,valid_from:'2026-11-01',courier_amount_huf:500}],
  cfg_jitt_delay_bonus_rules:[rule],
  cfg_jitt_compliance_bonus_rules:[{...rule,company_amount_huf:1000,courier_amount_huf:1000}],
  courier_hub_route_statistics:[{warehouse_id:1,courier_id:1234,route_id:11,returned_at:'2026-11-02T18:00:00Z'}],
  courier_settlement_adjustment:[{courier_id:1234,adjustment_type:'atm_deduction',source_key:'hub_monthly_upload:atm:1234',amount_huf:9000}],
};
const readTables=[];
const context = {key:value=>String(value||'').trim(),money:Number,PUBLIC_SCHEMA:'public',SETTLEMENT_SCHEMA:'settlement',
  courier360Json:value=>value,jsonResponse:value=>value,loadLatestFinanceSnapshots:async()=>[],
  supabaseFetch:async(env,schema,table)=>{readTables.push(table);return tables[table]||[];}};
vm.runInNewContext(source.slice(source.indexOf('function monthlyVehicleFleet'),source.indexOf('async function courier360Statistics')),context);
(async()=>{
  const result=await context.monthlyFinancialOverview({},'2026-11',false,'both');
  assert.equal(result.rows.length,2);
  const api=result.rows.find(row=>row.source==='API'), excel=result.rows.find(row=>row.source==='Excel');
  for(const field of ['baseFeeHuf','vehicleUsageFeeHuf','netBaseFeeHuf','delayBonusHuf','complianceBonusHuf'])assert.equal(excel[field],api[field],field);
  assert.equal(result.excelSessionId,'HUB_2026_11_123456');
  assert(!readTables.includes('jit_row'));
  const summary=await context.monthlyFinancialOverview({},'2026-11',true,'excel');
  assert.equal(summary.rows[0].atmEffectHuf,-100);
  assert.equal(summary.rows[0].deviceFeeHuf,300);
  assert.equal(summary.rows[0].customerRatingBonusHuf,500);
  assert.equal(summary.rows[0].finalAmountHuf,8350);
  tables.cfg_jitt_customer_rating_rules[0].courier_amount_huf=600;
  const rerated=await context.monthlyFinancialOverview({},'2026-11',true,'excel');
  assert.equal(rerated.rows[0].customerRatingBonusHuf,600);
  rules[0].base_amount_huf=10000;
  const updated=await context.monthlyFinancialOverview({},'2026-11',false,'both');
  assert(updated.rows.every(row=>row.baseFeeHuf===10000));
  const workbook=tables.hub_finance_workbook[0];
  workbook.routes[0].sourceVehicleUsageFeeHuf=5200;
  workbook.routes[0].vehiclePlate='DIFFERENT';
  const feeResult=await context.monthlyFinancialOverview({},'2026-11',true,'excel');
  assert.equal(feeResult.rows[0].vehicleUsageFeeHuf,5200);
  assert.equal(feeResult.rows[0].netBaseFeeHuf,4800);
  // Old normalized workbooks recover fees from their own retained source archive.
  delete workbook.routes[0].sourceVehicleUsageFeeHuf;
  tables.HUB_INVOICE_RAW=[{raw_data:{sheets:[{name:'All_JIT',rows:[
    {sourceRowNo:1,cells:[{column:1,value:'Driver'},{column:2,value:'Route Unique ID'},{column:3,value:'Vehicle Fee'}]},
    {sourceRowNo:2,cells:[{column:1,value:'Teszt Elek'},{column:2,value:11},{column:3,type:'f',cachedValue:-5200,value:'=5200*-1'}]},
  ]}]}}];
  const recovered=await context.monthlyFinancialOverview({},'2026-11',false,'excel');
  assert.equal(recovered.rows[0].vehicleUsageFeeHuf,5200);
  assert.equal(recovered.rows[0].netBaseFeeHuf,4800);
  tables.HUB_INVOICE_RAW=[];
  const missingFee=await context.monthlyFinancialOverview({},'2026-11',true,'excel');
  assert.equal(missingFee.rows[0].vehicleUsageFeeHuf,null);
  assert.equal(missingFee.rows[0].finalAmountHuf,null);
  assert(missingFee.warnings.some(w=>w.includes('Vehicle Fee')));
  console.log('Hub API/Excel shared calculation checks passed');
})().catch(error=>{console.error(error);process.exitCode=1;});
