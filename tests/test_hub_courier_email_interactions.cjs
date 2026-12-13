const fs=require('fs'),assert=require('assert');
const {PGlite}=require(process.env.PGLITE_TEST_RUNTIME);
(async()=>{const db=new PGlite();try{
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema settlement;
 create table settlement.hub_courier_email_outbox(id uuid default gen_random_uuid(),event_key text unique,courier_id text,courier_name text,template_key text,actor text,variables jsonb);
 create table public.peopleforce_documents(id uuid default gen_random_uuid(),courier_id text,courier_name text,document_type text,document_month date,title text,uploaded_by text);
 create table public.peopleforce_card_statuses(courier_id text,courier_name text,document_month date,action_key text,status text,status_note text,updated_by text,updated_at timestamptz);`);
 const sql=fs.readFileSync('sql/hub_courier_email_interactions.sql','utf8');await db.exec(sql);await db.exec(sql);
 await db.exec(`insert into public.peopleforce_documents(courier_id,courier_name,document_type,document_month,title,uploaded_by) values('7644','Test','invoice','2026-11-01','Számla','legacy'),('7644','Test','invoice','2026-11-01','Számla','hub-email:admin');
 insert into public.peopleforce_card_statuses values('7644','Test','2026-11-01','invoice_check','done','ok','hub-email:admin',now());
 update public.peopleforce_card_statuses set updated_at=now()+interval '1 second';
 update public.peopleforce_card_statuses set status='open',status_note='Javítás',updated_at=now()+interval '2 seconds';
 select settlement.hub_enqueue_status_emails('11111111-1111-4111-8111-111111111111','admin','document_uploaded','[{"courier_id":"7644"}]'::jsonb);`);
 const rows=(await db.query('select template_key from settlement.hub_courier_email_outbox order by template_key')).rows.map(x=>x.template_key);
 assert.deepStrictEqual(rows,['document_uploaded','document_uploaded','invoice_review_approved','invoice_review_rejected']);
 console.log('Email interaction migration passed');
 }finally{await db.close()}})().catch(e=>{console.error(e);process.exit(1)});
