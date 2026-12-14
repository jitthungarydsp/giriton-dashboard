const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');const {PGlite}=require(process.env.PGLITE_TEST_RUNTIME);
test('courier workbook returns matching routes and archived rows while preserving headers',async()=>{const db=new PGlite();try{
 await db.exec(`create role anon;create role authenticated;create role service_role;create table public."HUB_INVOICE_RAW"(id uuid,deleted_at timestamptz,raw_data jsonb);create table public.hub_finance_workbook(id uuid,session_id text,settlement_month date,source_file_name text,routes jsonb,adjustments jsonb,warnings jsonb,created_at timestamptz);`);
 await db.exec(fs.readFileSync('sql/hub_finance_workbook_courier.sql','utf8'));
 const id='b998c2a2-65bd-4840-9e03-bc587faa1234';const routes=[{courierId:10,routeId:'101'},{courierId:20,routeId:'202'}];
 const header={sourceRowNo:1,cells:[{column:'A',value:'Route Unique ID'},{column:'B',value:'Vehicle Fee'},{column:'C',value:'Driver'}]};const row=(n,id)=>({sourceRowNo:n,cells:[{column:'A',value:id},{column:'B',value:100}]});
 const raw={sheets:[{name:'Bud1',rows:[header,row(2,101),row(3,202)]}]};
 await db.query('insert into public."HUB_INVOICE_RAW" values($1,null,$2)',[id,JSON.stringify(raw)]);await db.query('insert into public.hub_finance_workbook values($1,$2,$3,$4,$5,$6,$7,now())',[id,'sess','2026-11-01','file',JSON.stringify(routes),'[]','[]']);
 const all=(await db.query("select public.hub_finance_workbook_courier('2026-11-01',null) x")).rows[0].x;assert.deepEqual(all.couriers,['10','20']);
 const one=(await db.query("select public.hub_finance_workbook_courier('2026-11-01','10') x")).rows[0].x;assert.equal(one.routes.length,1);assert.deepEqual(one.filtered_archive.sheets[0].rows.map(x=>x.sourceRowNo),[1,2]);
 }finally{await db.close()}});
