const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const runtime=process.env.PGLITE_TEST_RUNTIME;
test('November reset preserves complaints and documents, rejects paid or stale snapshots',{skip:!runtime},async()=>{
 const {PGlite}=require(runtime),db=new PGlite();
 try{
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema settlement;
 create table settlement.courier_finance_snapshot(id uuid,courier_id text,courier_name text,period_start date,version integer);
 create table settlement.courier_monthly_closure(courier_id text,period_start date,status text);
 create table settlement.hub_finance_draft(courier_id text,period_start date);
 create table public.peopleforce_card_statuses(courier_id text,courier_name text,document_month date,action_key text,status text,status_note text,updated_by text,updated_at timestamptz,unique(courier_id,document_month,action_key));
 create table public.peopleforce_complaints(id text,status text);create table public.peopleforce_documents(id text);
 insert into settlement.courier_finance_snapshot values('00000000-0000-0000-0000-000000000001','7644','Test','2026-11-01',1);
 insert into public.peopleforce_card_statuses(courier_id,document_month,action_key,status) values('7644','2026-11-01','settlement','done'),('7644','2026-11-01','tig','done');
 insert into public.peopleforce_complaints values('c1','new');insert into public.peopleforce_documents values('d1');`);
 await db.exec(fs.readFileSync('sql/hub_november_reset_summary.sql','utf8'));
 const reset=id=>db.query("select settlement.hub_reset_november_summary('7644',$1,'admin','teszt')",[id]);
 await assert.rejects(()=>reset('00000000-0000-0000-0000-000000000002'),/megváltozott/);
 await reset('00000000-0000-0000-0000-000000000001');
 const states=(await db.query('select status from public.peopleforce_card_statuses')).rows;
 assert.equal(states.length,5);assert(states.every(s=>s.status==='open'));
 assert.equal((await db.query('select status from public.peopleforce_complaints')).rows[0].status,'new');
 assert.equal((await db.query('select count(*)::int as n from public.peopleforce_documents')).rows[0].n,1);
 assert.equal((await db.query('select count(*)::int as n from settlement.hub_november_reset_audit')).rows[0].n,1);
 await db.exec("insert into settlement.courier_monthly_closure values('7644','2026-11-01','done')");
 await assert.rejects(()=>reset('00000000-0000-0000-0000-000000000001'),/lezárt/);
 } finally {await db.close();}
});
