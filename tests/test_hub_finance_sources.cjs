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
    routes:[{...route,day:'2026-11-02',warehouse:'BUD1',courierId:'1234',courierName:'Teszt Elek',routeId:'11',vehiclePlate:'ABC123',tipHuf:500,sourceVehicleUsageFeeHuf:6000,sourceDeviceFeeHuf:300}],
    adjustments:[{courierId:'1234',atmEffectHuf:-100,extraBonusHuf:200,deviceFeeHuf:300,excelCreditHuf:50}],warnings:[]}],
  courier_financial_overview_raw_bud1:[{courier_id:1234,courier_name:'Teszt Elek',response_json:{routes:[route]}}],
  cfg_jitt_vehicle_rates:rules,
  bill_jitt_invoice_customer_rating_bonus:[{courier_id:1234,average_rating:5,bonus_total_huf:99999,source_spreadsheet_id:'rating'}],
  cfg_jitt_customer_rating_rules:[{route_type:'any',rating_min_percent:4.92,valid_from:'2026-11-01',courier_amount_huf:500}],
  cfg_jitt_delay_bonus_rules:[rule],
  cfg_jitt_compliance_bonus_rules:[{...rule,company_amount_huf:1000,courier_amount_huf:1000}],
  courier_hub_route_statistics:[{warehouse_id:1,courier_id:1234,route_id:11,returned_at:'2026-11-02T18:00:00Z'}],
  courier_master:[{courier_id:1234,active:true,work_start_date:'2026-01-01'}],
  hub_loyalty_booking_import:[{courier_id:1234,advance_bookings:24}],
  cfg_jitt_loyalty_bonus_rules:[{route_type:'normal',calculation_unit:'per_route',valid_from:'2026-01-01',loyalty_months_required:6,previous_normal_routes_min:25,bonus_amount_huf:500,priority:100}],
  courier_settlement_adjustment:[{courier_id:1234,adjustment_type:'atm_deduction',source_key:'hub_monthly_upload:atm:1234',amount_huf:9000}],
};
const readTables=[],readCalls=[];
const context = {hubFinanceRpc:async(env,name,payload)=>name==='hub_loyalty_next_routes'?[{courier_id:1234,completed_routes:1}]:payload.p_rows,key:value=>String(value||'').trim(),money:Number,PUBLIC_SCHEMA:'public',SETTLEMENT_SCHEMA:'settlement',
  courierIdentityAliases:async()=>[],
  courier360Json:value=>value,jsonResponse:value=>value,loadLatestFinanceSnapshots:async()=>[],
  supabaseFetch:async(env,schema,table,params)=>{readTables.push(table);readCalls.push({table,params});return tables[table]||[];}};
vm.runInNewContext(source.slice(source.indexOf('function monthlyVehicleFleet'),source.indexOf('async function courier360Statistics')),context);
context.readHubWorkbookCourier=async()=>tables.hub_finance_workbook[0];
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
  tables.courier_efo_assignment=[{id:'efo',courier_id:1234,valid_from:'2026-10-01',valid_to:null,daily_deduction_huf:5490}];
  tables.hub_efo_daily_parameter=[{valid_from:'2026-12-01',amount_huf:5590}];
  const efoRow={courierId:'1234',courierName:'Teszt Elek',finalAmountHuf:20000,correctionDeductionHuf:0,otherEffectHuf:0,adjustments:[]};
  const efoRoutes=[{courierId:'1234',day:'2026-12-02',completed:true},{courierId:'1234',day:'2026-12-02',completed:true},{courierId:'1234',day:'2026-12-03',completed:true}];
  const efo=(await context.monthlyHubEfo({},'2026-12-01','2027-01-01',efoRoutes,[efoRow],'1234'))[0];
  assert.equal(efo.efoDeductionHuf,11180);assert.equal(efo.finalAmountHuf,8820);assert.equal(efo.adjustments.length,2);
  await assert.rejects(()=>context.monthlyHubEfo({},'2026-12-01','2027-01-01',efoRoutes,[{...efoRow,adjustments:[{type:'correction_deduction',note:'EFO levonás'}]}],'1234'),/kézi levonás/);
  tables.courier_efo_assignment.push({id:'overlap',courier_id:1234,valid_from:'2026-12-01',valid_to:null,daily_deduction_huf:5490});
  await assert.rejects(()=>context.monthlyHubEfo({},'2026-12-01','2027-01-01',efoRoutes,[efoRow],'1234'),/átfedő/);
  delete tables.courier_efo_assignment;delete tables.hub_efo_daily_parameter;
  tables.courier_salary_advance_plan=[{id:'advance',courier_id:1234,courier_name:'Teszt Elek'}];
  tables.courier_salary_advance_installment=[{plan_id:'advance',amount_huf:200000}];
  tables.courier_salary_advance_request=[{courier_id:1234,requested_amount_huf:300000}];
  const withAdvance=await context.monthlyFinancialOverview({},'2026-11',true,'excel');
  assert.equal(withAdvance.rows[0].activeAdvanceHuf,200000);
  assert(readCalls.some(call=>call.table==='courier_salary_advance_installment'&&call.params.period_start==='eq.2026-11-01'));
  tables.courier_salary_advance_plan[0].status='open';
  const savedFetch=context.supabaseFetch,savedRpc=context.hubFinanceRpc;
  context.supabaseFetch=async(env,schema,table,params)=>table==='courier_salary_advance_installment'&&!params.period_start?[{plan_id:'advance',amount_huf:200000},{plan_id:'advance',amount_huf:200000}]:savedFetch(env,schema,table,params);
  context.hubFinanceRpc=async(env,name,payload)=>name==='hub_loyalty_next_routes'?[]:savedRpc(env,name,payload);
  const noDecember=await context.monthlyFinancialOverview({},'2026-11',true,'excel');
  assert.equal(noDecember.rows[0].activeAdvanceHuf,400000);
  context.hubFinanceRpc=savedRpc;context.supabaseFetch=savedFetch;
  tables.courier_salary_advance_plan=[{id:'advance-only',courier_id:9876,courier_name:'Teszt Korábbi Futár',status:'open'}];
  tables.courier_salary_advance_installment=[{plan_id:'advance-only',amount_huf:50000,status:'open'}];
  context.hubFinanceRpc=async(env,name,payload)=>name==='hub_loyalty_next_routes'?[]:savedRpc(env,name,payload);
  const expenses=await context.monthlyFinancialCouriers({},'2026-11-01','2026-12-01',[],'excel',[],'9876');
  const only=expenses.find(row=>row.courierId==='9876');
  assert.equal(only.expenseOnly,true);
  assert.equal(only.activeAdvanceHuf,50000);
  assert.equal(only.finalAmountHuf,-50000);
  context.hubFinanceRpc=savedRpc;
  delete tables.courier_salary_advance_plan;delete tables.courier_salary_advance_installment;delete tables.courier_salary_advance_request;
  assert.equal(summary.rows[0].usageDetails.vehicle[0].quantity,1);
  assert.equal(summary.rows[0].usageDetails.vehicle[0].amount,-6000);
  assert.equal(summary.rows[0].usageDetails.device[0].quantity,1);
  assert.equal(summary.rows[0].usageDetails.device[0].amount,-300);
  const apiSummary=await context.monthlyFinancialOverview({},'2026-11',true,'api');
  assert(!('usageDetails' in apiSummary.rows[0]));
  const grouped=context.monthlyExcelUsageDetails([
    {vehiclePlate:'ABC-123',day:'2026-11-02',sourceVehicleUsageFeeHuf:5200,sourceDeviceFeeHuf:300},
    {vehiclePlate:'ABC123',day:'2026-11-02',sourceVehicleUsageFeeHuf:2500,sourceDeviceFeeHuf:300},
    {vehiclePlate:'XYZ789',day:'2026-11-03',sourceVehicleUsageFeeHuf:5200,sourceDeviceFeeHuf:300},
  ]);
  assert.equal(grouped.vehicle.length,2);
  assert.equal(grouped.vehicle[0].quantity,2);
  assert.equal(grouped.vehicle[0].amount,-7700);
  assert.equal(grouped.device[0].quantity,2);
  assert.equal(grouped.device[0].amount,-900);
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
  delete workbook.routes[0].sourceDeviceFeeHuf;
  tables.HUB_INVOICE_RAW=[{raw_data:{sheets:[{name:'All_JIT',rows:[
    {sourceRowNo:1,cells:[{column:1,value:'Driver'},{column:2,value:'Route Unique ID'},{column:3,value:'Vehicle Fee'},{column:4,value:'Moblie fee'}]},
    {sourceRowNo:2,cells:[{column:1,value:'Teszt Elek'},{column:2,value:11},{column:3,type:'f',cachedValue:-5200,value:'=5200*-1'},{column:4,value:-300}]},
  ]}]}}];
  const recovered=await context.monthlyFinancialOverview({},'2026-11',false,'excel');
  assert.equal(recovered.rows[0].vehicleUsageFeeHuf,5200);
  assert.equal(recovered.rows[0].netBaseFeeHuf,4800);
  assert.equal(recovered.rows[0].sourceDeviceFeeHuf,300);
  tables.HUB_INVOICE_RAW=[];
  const missingFee=await context.monthlyFinancialOverview({},'2026-11',true,'excel');
  assert.equal(missingFee.rows[0].vehicleUsageFeeHuf,null);
  assert.equal(missingFee.rows[0].finalAmountHuf,null);
  assert(missingFee.warnings.some(w=>w.includes('Vehicle Fee')));
  workbook.routes[0].sourceVehicleUsageFeeHuf=5200;
  workbook.routes[0].sourceDeviceFeeHuf=300;
  const baseline=(await context.monthlyFinancialOverview({},'2026-11',true,'excel')).rows[0];
  const adjustment=(id,type,amount,note,extra={})=>({id,courier_id:1234,adjustment_type:type,amount_huf:amount,
    effective_date:'2026-11-02',valid_from:'2026-11-01',valid_to:'2026-11-30',
    created_at:'2026-11-02T00:00:00Z',source_key:'google_bonus_malus:test',note,...extra});
  tables.courier_settlement_adjustment=[
    adjustment('old','bonus',900,'Tranzakció: same-id',{created_at:'2026-11-01T00:00:00Z'}),
    adjustment('new','bonus',1000,'Tranzakció: same-id | javított'),
    adjustment('malus','malus',200,'Késés'),
    adjustment('malus-copy','malus',200,'  késés  ',{created_at:'2026-11-03T00:00:00Z'}),
    adjustment('recurring','bonus',400,'Áthúzódó bónusz',{effective_date:'2026-10-01',valid_from:'2026-10-01',valid_to:'2026-12-31',source_key:'manual'}),
    adjustment('credit','correction_income',300,'Korrekció a körökből'),
    adjustment('deduction','correction_deduction',50,'Javítás'),
    adjustment('rating','customer_rating',50,'Kézi értékelési bónusz'),
    adjustment('expired','malus',9000,'Régi',{valid_from:'2026-10-01',valid_to:'2026-10-31'}),
    adjustment('future','bonus',999,'Későbbi',{effective_date:'2026-12-01',valid_from:'2026-12-01',valid_to:null}),
  ];
  const parity=(await context.monthlyFinancialOverview({},'2026-11',true,'excel')).rows[0];
  assert.equal(parity.bonus,1400);
  assert.equal(parity.malus,200);
  assert.equal(parity.correctionIncomeHuf,350); // Includes the workbook's Claims credit.
  assert.equal(parity.correctionDeductionHuf,50);
  assert.equal(parity.customerRatingBonusHuf,baseline.customerRatingBonusHuf+50);
  assert.equal(parity.finalAmountHuf,baseline.finalAmountHuf+1400-200+300-50+50);
  assert.equal(parity.adjustments.filter(item=>item.category==='bonus').length,2);
  assert.equal(parity.adjustments.filter(item=>item.category==='malus').length,1);
  assert(parity.adjustments.find(item=>item.note==='Korrekció a körökből').category==='correction_income');
  workbook.adjustments[0].excelCreditHuf=-50;
  const negativeClaim=(await context.monthlyFinancialOverview({},'2026-11',true,'excel')).rows[0];
  assert.equal(negativeClaim.correctionIncomeHuf,300);
  assert.equal(negativeClaim.correctionDeductionHuf,100);
  assert.equal(negativeClaim.finalAmountHuf,parity.finalAmountHuf-100);
  workbook.routes[0].vehiclePlate='ABC-123';
  workbook.routes[0].sourceVehicleUsageFeeHuf=99999;
  rules.push({id:'plate-specific',vehicle_plate:'ABC123',route_type:'normal',base_amount_huf:12000,vehicle_fee_huf:4500,valid_from:'2026-11-01',is_active:true});
  const plateResult=await context.monthlyFinancialOverview({},'2026-11',false,'both');
  for(const row of plateResult.rows){assert.equal(row.baseFeeHuf,12000);assert.equal(row.vehicleUsageFeeHuf,4500);assert.equal(row.netBaseFeeHuf,7500);}
  const plateSummary=(await context.monthlyFinancialOverview({},'2026-11',true,'excel')).rows[0];
  assert.equal(plateSummary.usageDetails.vehicle[0].amount,-4500);
  readCalls.length=0;
  const one=await context.monthlyFinancialOverview({},'2026-11',true,'excel','1234');
  assert(one.rows.every(row=>String(row.courierId)==='1234'));
  for(const name of ['courier_financial_overview_raw_bud1','courier_financial_overview_compliance','courier_hub_route_statistics','courier_settlement_adjustment','bill_jitt_invoice_customer_rating_bonus']){
    const call=readCalls.find(call=>call.table===name);assert.equal(call.params.courier_id,'eq.1234',name);
  }
  console.log('Hub API/Excel shared calculation checks passed');
})().catch(error=>{console.error(error);process.exitCode=1;});
