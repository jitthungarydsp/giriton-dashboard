const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const runtime=process.env.PGLITE_TEST_RUNTIME;
test('roster preserves unchanged data and timestamps but saves actual changes',{skip:!runtime},async()=>{
 const {PGlite}=require(runtime),db=new PGlite();try{
  await db.exec(`create role anon;create role authenticated;create role service_role;
  create table public.courier_hub_roster_shift_subscribers_raw (id int primary key, status text, courier_json jsonb, fetched_at timestamptz, updated_at timestamptz);`);
  await db.exec(fs.readFileSync('sql/optimize_roster_sync.sql','utf8'));
  await db.exec(`insert into public.courier_hub_roster_shift_subscribers_raw values(1,'ACTIVE','{"id":1}', '2026-01-01', '2026-01-01');`);
  await db.exec(`update public.courier_hub_roster_shift_subscribers_raw set fetched_at='2026-01-02',updated_at='2026-01-02' where id=1;`);
  let row=(await db.query('select status,fetched_at::date::text as fetched_at from public.courier_hub_roster_shift_subscribers_raw')).rows[0];
  assert.equal(row.fetched_at,'2026-01-01');assert.equal(row.status,'ACTIVE');
  await db.exec(`update public.courier_hub_roster_shift_subscribers_raw set status='CANCELLED',fetched_at='2026-01-03',updated_at='2026-01-03' where id=1;`);
  row=(await db.query('select status,fetched_at::date::text as fetched_at from public.courier_hub_roster_shift_subscribers_raw')).rows[0];
  assert.equal(row.fetched_at,'2026-01-03');assert.equal(row.status,'CANCELLED');
  await db.exec(`update public.courier_hub_roster_shift_subscribers_raw set courier_json='{"id":2}',fetched_at='2026-01-04' where id=1;`);
  row=(await db.query('select courier_json,fetched_at::date::text as fetched_at from public.courier_hub_roster_shift_subscribers_raw')).rows[0];
  assert.equal(row.fetched_at,'2026-01-04');assert.deepEqual(row.courier_json,{id:2});
 }finally{await db.close();}
});
