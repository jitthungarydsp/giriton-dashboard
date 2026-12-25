const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs');
const runtime=process.env.PGLITE_TEST_RUNTIME;
test('profile status changes are atomic, audited, and reject stale edits', {skip:!runtime}, async()=>{
  const {PGlite}=require(runtime); const db=new PGlite();
  try{
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create schema settlement;
      create table public.courier_master(courier_id integer primary key);
      create table settlement.courier_profile_change_log(courier_id text, changed_fields jsonb, changed_by text);
      insert into public.courier_master values (7644);`);
    await db.exec(fs.readFileSync('sql/hub_profile_access.sql','utf8'));
    let rows=(await db.query('select hub_profile_active from public.courier_master')).rows;
    assert.equal(rows[0].hub_profile_active,true);
    await db.query('select settlement.hub_set_profile_active($1,$2,$3,$4)',['7644',false,true,'admin']);
    assert.equal((await db.query('select hub_profile_active from public.courier_master')).rows[0].hub_profile_active,false);
    let audit=(await db.query('select * from settlement.courier_profile_change_log')).rows;
    assert.deepEqual(audit[0].changed_fields.hub_profile_active,{old:true,new:false});
    await assert.rejects(db.query('select settlement.hub_set_profile_active($1,$2,$3,$4)',['7644',true,true,'admin']));
    await db.query('select settlement.hub_set_profile_active($1,$2,$3,$4)',['7644',true,false,'admin']);
    assert.equal((await db.query('select count(*)::int as n from settlement.courier_profile_change_log')).rows[0].n,2);
  }finally{await db.close();}
});
