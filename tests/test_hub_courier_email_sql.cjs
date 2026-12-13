const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const runtime=process.env.PGLITE_TEST_RUNTIME;
test('Email outbox captures only Hub events and claims once',{skip:!runtime},async()=>{
 const {PGlite}=require(runtime),db=new PGlite();try{
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema settlement;
 create table settlement.courier_finance_snapshot(id uuid,courier_id text,courier_name text,period_start date,source text,created_by text,previous_snapshot_id uuid);
 create table public.peopleforce_complaints(id uuid,courier_id text,courier_name text,document_month date,admin_response text,responded_at timestamptz,responded_by text);
 create table settlement.courier_monthly_closure(id uuid,courier_id text,courier_name text,period_start date,recipient_name text,invoice_number text,payable_huf numeric,status text,closed_at timestamptz,closed_by text);`);
 await db.exec(fs.readFileSync('sql/hub_courier_email_outbox.sql','utf8'));
 await db.exec(`insert into public.peopleforce_complaints(id,courier_id,courier_name,document_month) values('00000000-0000-0000-0000-000000000001','7644','Test','2026-11-01');
 update public.peopleforce_complaints set admin_response='válasz',responded_at=now(),responded_by='devtest'`);
 assert.equal((await db.query('select count(*)::int as n from settlement.hub_courier_email_outbox')).rows[0].n,0);
 await db.exec("update public.peopleforce_complaints set admin_response='új válasz',responded_at=now(),responded_by='hub-email:admin'");
 await db.exec("insert into settlement.courier_finance_snapshot values('00000000-0000-0000-0000-000000000003','7644','Test','2026-11-01','hub_finance','hub-email:admin',null)");
 await db.exec("insert into settlement.courier_monthly_closure values('00000000-0000-0000-0000-000000000002','7644','Test','2026-11-01','Teszt Kft','ABC1',10000,'done',now(),'hub-email:admin')");
 await db.exec("update settlement.courier_monthly_closure set payable_huf=10000 where courier_id='7644'");
 assert.equal((await db.query('select count(*)::int as n from settlement.hub_courier_email_outbox')).rows[0].n,3);
 const batch='00000000-0000-0000-0000-000000000004';
 const payload=JSON.stringify([{courier_id:'7644',courier_name:'Test',variables:{month:'2026-11'}}]);
 let queued=(await db.query("select settlement.hub_enqueue_status_emails($1,'admin','status_paid',$2::jsonb) as n",[batch,payload])).rows[0].n;assert.equal(queued,1);
 queued=(await db.query("select settlement.hub_enqueue_status_emails($1,'admin','status_paid',$2::jsonb) as n",[batch,payload])).rows[0].n;assert.equal(queued,0);
 const a=(await db.query('select * from settlement.claim_hub_courier_email()')).rows[0];
 const b=(await db.query('select * from settlement.claim_hub_courier_email()')).rows[0];assert.notEqual(a.id,b.id);
 const c=(await db.query('select * from settlement.claim_hub_courier_email()')).rows[0];assert.notEqual(c.id,a.id);await db.query('select * from settlement.claim_hub_courier_email()');assert.equal((await db.query('select * from settlement.claim_hub_courier_email()')).rows.length,0);
 } finally {await db.close();}
});
