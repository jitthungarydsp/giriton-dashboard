const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('jitt_hub/worker.js','utf8');
function context(){
 const calls=[];
 const row={courierId:6909,courierName:'Ádám',source:'Excel',baseFeeHuf:10000,vehicleUsageFeeHuf:5000,deviceFeeHuf:300,tipHuf:1000,delayBonusHuf:500,complianceBonusHuf:500,extraBonusHuf:0,customerRatingBonusHuf:1000,activeAdvanceHuf:0,bonus:0,malus:0,finalAmountHuf:7700,bonusUpdatedAt:'2026-12-11',usageDetails:{counts:{routes:2,orders:20},vehicle:[{label:'ABC123',quantity:2,unit:'túra',amount:-5000}],device:[{label:'Mobiltelefon',quantity:1,unit:'nap',amount:-300}]}};
 const ctx={Response,JSON,Number,console,SETTLEMENT_SCHEMA:'settlement',cleanEnv:v=>v,
  supabaseFetch:async(env,schema,table)=>table==='hub_finance_draft'?[]:[{period_start:'2026-11-01',source_mode:'excel',visibility_mode:'original'}],
  monthlyFinancialOverview:async()=>new Response(JSON.stringify({rows:[row],excelSessionId:'HUB_ONLY',excelFileName:'Hub.xlsx'})),
  fetch:async(url,options)=>{const payload=JSON.parse(options.body);if(url.endsWith('/hub_apply_published_rows'))return new Response(JSON.stringify(payload.p_rows));calls.push({url,body:payload});return new Response(JSON.stringify({ok:true,saved:1}));}};
 vm.createContext(ctx);vm.runInContext(source.slice(source.indexOf('async function hubPwaFinanceSource'),source.indexOf('function monthlyVehicleFleet')),ctx);
 return {ctx,calls,row};
}
test('Show persists full row, items, isolated session and publication phase through atomic DB RPC',async()=>{
 const {ctx,calls,row}=context();await ctx.saveHubFinancePublication({SUPABASE_URL:'https://db.test',SUPABASE_SERVICE_ROLE_KEY:'secret'},'2026-11','excel','original','admin');
 assert.match(calls[0].url,/rpc\/hub_publish_finance_snapshots$/);
 const body=calls[0].body;assert.equal(body.p_phase,'original');assert.equal(body.p_refresh,false);
 const saved=body.p_rows[0];assert.equal(saved.metadata.session_id,'HUB_ONLY');assert.equal(saved.metadata.payable_total,7700);
 assert.equal(saved.items.find(i=>i.item_key==='vehicle_fee').amount_value,-5000);
 assert.equal(saved.metadata.hub_row.usageDetails.vehicle[0].quantity,2);
 assert(!('bonusUpdatedAt' in saved.metadata.hub_row));
 row.bonus=1000;row.finalAmountHuf=8700;await ctx.refreshPublishedHubSnapshots({SUPABASE_URL:'https://db.test'});
 assert.equal(calls[1].body.p_refresh,true);assert.equal(calls[1].body.p_rows[0].metadata.payable_total,8700);
});
test('Hidden does not publish; incomplete calculation prevents any DB write',async()=>{
 const {ctx,calls,row}=context();await ctx.saveHubFinancePublication({SUPABASE_URL:'https://db.test'},'2026-11','excel','hidden','admin');
 assert.equal(calls[0].body.p_rows.length,0);
 row.finalAmountHuf=null;await assert.rejects(()=>ctx.saveHubFinancePublication({},'2026-11','excel','original','admin'),/Ellenőrizendő/);
 assert.equal(calls.length,1);
});
test('SQL publishes snapshots and visibility atomically with idempotency, audit version and workflow reset',()=>{
 const sql=fs.readFileSync('sql/hub_publish_finance_snapshots.sql','utf8');
 for(const term of ['pg_advisory_xact_lock','v_latest.fingerprint=v_fp','courier_finance_snapshot_item','courier_finance_snapshot_source','previous_snapshot_id','invoice_payment','peopleforce_card_statuses','hub_pwa_finance_period'])assert(sql.includes(term),term);
 assert(source.includes('async scheduled('));assert(!source.includes("url.pathname==='/api/internal/pwa-finance'"));
});
