const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const runtime=process.env.PGLITE_TEST_RUNTIME;
test('PostgreSQL: atomic publish, unchanged deduplication, changed detail version and workflow reset',{skip:!runtime},async()=>{
 const {PGlite}=require(runtime);const db=new PGlite();
 try{
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema settlement;
 create table settlement.courier_monthly_closure(courier_id text,period_start date,status text);
 create table public.peopleforce_card_statuses(courier_id text,courier_name text,document_month date,action_key text,status text,status_note text,updated_by text,updated_at timestamptz,unique(courier_id,document_month,action_key));
 create table public.peopleforce_documents(courier_id text,document_month date,document_type text,note text);`);
 for(const name of ['settlement_courier_finance_snapshot.sql','hub_pwa_finance_period.sql','hub_publish_finance_snapshots.sql'])await db.exec(fs.readFileSync('sql/'+name,'utf8').replace(/^\uFEFF/,''));
 const row={courier_id:'6909',courier_name:'Test',items:[{section:'finance',item_key:'payable',item_label:'Fizetendő',amount_value:1000,amount_kind:'huf',display_order:0}],metadata:{payable_total:1000,session_id:'HUB_ONLY',hub_row:{finalAmountHuf:1000,usageDetails:{vehicle:[{label:'ABC123',quantity:1,amount:-5000}]}}}};
 const publish=async(rows,refresh=false)=>{const response=await db.query('select settlement.hub_publish_finance_snapshots($1,$2,$3,$4,$5::jsonb,$6) as result',['2026-11-01','excel','original','test',JSON.stringify(rows),refresh]);return response.rows[0].result;};
 assert.equal((await publish([row])).saved,1);
 assert.equal((await publish([row])).unchanged,1);
 await db.exec("update public.peopleforce_card_statuses set status='done' where action_key='settlement'");
 row.metadata.hub_row.usageDetails.vehicle[0].quantity=2;
 assert.equal((await publish([row],true)).saved,1);
 assert.equal((await db.query("select status from public.peopleforce_card_statuses where action_key='settlement'")).rows[0].status,'open');
 assert.equal((await db.query('select max(version) as version from settlement.courier_finance_snapshot')).rows[0].version,2);
 row.metadata.hub_row.usageDetails.vehicle[0].quantity=3;
 const broken={...row,courier_id:'7000',metadata:{payable_total:null}};
 await assert.rejects(()=>publish([row,broken]));
 assert.equal((await db.query('select count(*)::int as count from settlement.courier_finance_snapshot')).rows[0].count,2);
 await db.exec("insert into settlement.courier_monthly_closure values('6909','2026-11-01','done')");
 row.metadata.payable_total=2000;row.items[0].amount_value=2000;
 await assert.rejects(()=>publish([row]),/Lezárt elszámolás/);
 assert.equal((await publish([row],true)).saved,0);
 const own={...row,courier_id:'7000',courier_name:'Other'};
 const ownResult=await db.query('select settlement.hub_publish_finance_snapshots($1,$2,$3,$4,$5::jsonb,$6,$7) as result',['2026-11-01','excel','original','test',JSON.stringify([own]),false,'7000']);
 assert.equal(ownResult.rows[0].result.saved,1);
 assert.equal((await db.query("select count(*)::int as count from settlement.hub_pwa_finance_courier where courier_id='7000'")).rows[0].count,1);
 assert.equal((await db.query("select count(*)::int as count from settlement.hub_pwa_finance_courier where courier_id='6909'")).rows[0].count,0);
 await assert.rejects(()=>db.query('select settlement.hub_publish_finance_snapshots($1,$2,$3,$4,$5::jsonb,$6,$7)',['2026-11-01','excel','original','test',JSON.stringify([own]),false,'8000']),/Eltérő futár/);
 await db.exec(fs.readFileSync('sql/hub_dashboard_finance_totals.sql','utf8'));
 const compact=await db.query("select * from settlement.hub_dashboard_finance_totals('2026-11-01')");
 assert.equal(compact.rows.length,2);
 const summary=compact.rows.find(row=>row.courier_id==='6909');assert.equal(summary.version,2);assert.equal(Number(summary.amounts.payable),1000);
 assert(!('hub_row' in summary.metadata),'Full detail payload must stay in DB');


 }finally{await db.close();}
});
