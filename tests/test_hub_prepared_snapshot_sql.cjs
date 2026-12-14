const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {PGlite}=require(process.env.PGLITE_TEST_RUNTIME);
test('prepared snapshots never publish or change visibility, protect drafts and closed payments',async()=>{
 const db=new PGlite();try{
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema settlement;
 create table settlement.courier_monthly_closure(courier_id text,period_start date,status text);
 create table public.peopleforce_card_statuses(courier_id text,courier_name text,document_month date,action_key text,status text,status_note text,updated_by text,updated_at timestamptz,unique(courier_id,document_month,action_key));
 create table public.peopleforce_documents(courier_id text,document_month date,document_type text,note text);`);
 for(const name of ['settlement_courier_finance_snapshot.sql','hub_pwa_finance_period.sql','hub_publish_finance_snapshots.sql','hub_finance_workbench.sql','hub_finance_prepared_snapshot.sql'])await db.exec(fs.readFileSync('sql/'+name,'utf8').replace(/^\uFEFF/,''));
 await db.exec("insert into settlement.hub_pwa_finance_period values('2026-11-01','excel','hidden','admin',now())");
 const row={courier_id:'7644',courier_name:'Teszt',items:[{section:'finance',item_key:'payable',item_label:'Fizetendő',amount_value:9000,amount_kind:'huf'}],metadata:{payable_total:9000,hub_row:{courierId:'7644',finalAmountHuf:9000}}};
 const save=()=>db.query("select settlement.hub_prepare_finance_snapshot('2026-11-01','7644','excel','admin',$1::jsonb) as result",[JSON.stringify(row)]);
 assert.equal((await save()).rows[0].result.saved,1);assert.equal((await save()).rows[0].result.unchanged,1);
 assert.equal((await db.query('select count(*)::int as n from settlement.courier_finance_snapshot')).rows[0].n,0);
 assert.equal((await db.query('select count(*)::int as n from public.peopleforce_card_statuses')).rows[0].n,0);
 assert.equal((await db.query('select visibility_mode from settlement.hub_pwa_finance_period')).rows[0].visibility_mode,'hidden');
 row.metadata.payable_total=9100;row.metadata.hub_row.finalAmountHuf=9100;assert.equal((await save()).rows[0].result.saved,1);
 await db.exec("insert into settlement.hub_finance_draft(period_start,courier_id,source_mode,base_row,updated_by) values('2026-11-01','7644','excel','{}','admin')");await assert.rejects(save,/munkapéldány/);
 await db.exec("delete from settlement.hub_finance_draft; insert into settlement.courier_monthly_closure values('7644','2026-11-01','done')");await assert.rejects(save,/lezárt/);
 }finally{await db.close()}
});
