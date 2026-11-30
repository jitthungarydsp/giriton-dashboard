const limit=5000;
const sources={
  log:['settlement','courier_loyalty_booking_log','shift_date','shift_date,shift_time,user_email,operation,booked_at,warehouse','source_key'],
  bookings:['public','raw_muszakpro_bookings','work_date','work_date,shift_text,email,courier_id,courier_name,status,warehouse,created_at','id'],
  atm:['public','pwa_atm_payment','created_at','id,created_at,paid_at,courier_id,courier_name,amount_huf,invoice_number,file_name,status','id'],
  routes:['public','courier_hub_route_statistics','work_date','work_date,route_id,courier_id,courier_name,warehouse_code,route_type_label,vehicle_plate,orders,stops,departed_at,returned_at,tip_huf','route_id,warehouse_id,dsp_id'],
  complaints:['public','pwa_quality_complaints','created_at','id,forwarded_at,created_at,courier_id,courier_name,topic,status,message,affected_items','id'],
  excel:['settlement','route_delay_form_draft','submitted_at','id,submitted_at,work_date,courier_id,courier_name,route_id,source_filename,source_row','id',{state:'eq.sent'}],
};

export async function searchDatabase(url,env,{read,loadRobot,midnight,respond}){
  const source=url.searchParams.get('source'),query=normalize(url.searchParams.get('q')||'').trim();
  const from=url.searchParams.get('from'),to=url.searchParams.get('to');
  const valid=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'') && new Date(value).toJSON()?.slice(0,10)===value;
  if ((!Object.hasOwn(sources,source)||source==='excel')&&!['BUD1','BUD2'].includes(source))return respond({error:'Ismeretlen adatforrás.'},400);
  if(!valid(from)||!valid(to)||from>to||Date.parse(to)-Date.parse(from)>31*86400000||query.length>150)
    return respond({error:'Legfeljebb 32 napos dátumtartomány és 150 karakteres keresés adható meg.'},400);
  const end=new Date(Date.parse(to)+86400000).toISOString().slice(0,10);
  const readSource=async id=>{
    const [schema,table,field,select,order,filter]=sources[id];
    const times=field.endsWith('_at');
    const rows=await read(env,schema,table,{...filter,select,and:`(${field}.gte.${times?midnight(from):from},${field}.lt.${times?midnight(end):end})`,order:field+'.desc,'+order.split(',').map(key=>key+'.asc').join(','),limit});
    if(rows.length===limit)throw Error('Túl sok rekord. Válassz rövidebb időszakot.');
    return rows.map(row=>{
      if(id==='complaints'){
        row.route_ids=(Array.isArray(row.affected_items)?row.affected_items:[]).map(item=>item?.routeId||item?.route_id).filter(Boolean).join(', ');
        delete row.affected_items;
      }
      return {...row,date:row[field],source:id};
    });
  };
  let rows;
  if(['BUD1','BUD2'].includes(source)){
    const [sheet,identities]=await Promise.all([loadRobot(source),read(env,'public','courier_hub_courier_identity_raw',{
      select:'courier_id,giriton_person_id,name_without_identifier',order:'courier_id.asc',limit:6000
    })]);
    const byId=new Map(identities.map(row=>[String(row.giriton_person_id),row]));
    const people=value=>String(value||'').match(/\d+/g)?.map(id=>{
      const person=byId.get(id);
      return person?[person.name_without_identifier,person.courier_id,'Giriton #'+id].filter(Boolean).join(' · '):'Giriton #'+id;
    }).join(', ')||'';
    rows=sheet.filter(row=>row[0]>=from&&row[0]<=to).map(([date,warehouse,block_key,,shift_text,shift_time,kifli,muszakpro])=>({
      source,date,warehouse,block_key,shift_text,shift_time,kifli:people(kifli),muszakpro:people(muszakpro),
    }));
  }else{
    const batches=await Promise.all(source==='complaints'?[readSource('complaints'),readSource('excel')]:[readSource(source)]);
    rows=batches.flat().sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  }
  if(source==='log'&&rows.length){
    const profiles=await read(env,'public','courier_master',{select:'courier_id,courier_name,email',order:'courier_id.asc',limit:5000});
    const byEmail=new Map();
    for(const profile of profiles){
      const email=normalize(profile.email||'').trim();
      if(email)byEmail.set(email,byEmail.has(email)?null:profile);
    }
    for(const row of rows){
      const profile=byEmail.get(normalize(row.user_email||'').trim());
      if(profile)Object.assign(row,{courier_id:profile.courier_id,courier_name:profile.courier_name});
    }
  }
  const matching=rows.filter(row=>!query||normalize(Object.values(row).join(' ')).includes(query)||source==='routes'&&!!row.vehicle_plate&&normalize(row.vehicle_plate).replace(/[\s-]/g,'').includes(query.replace(/[\s-]/g,'')));
  const page=Math.min(Math.ceil(matching.length/50)||1,Math.max(1,Number.parseInt(url.searchParams.get('page'),10)||1));
  return respond({total:matching.length,page,rows:matching.slice((page-1)*50,page*50)});
}

const normalize=value=>String(value).normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();

export async function databaseReceipt(url,env,{read,respond}){
  const id=url.searchParams.get('id')||'';
  if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))return respond({error:'Hibás bizonylatazonosító.'},400);
  const [row]=await read(env,'public','pwa_atm_payment',{select:'mime_type,storage_bucket,storage_path,file_content_base64',id:'eq.'+id,limit:1});
  if(!row)return respond({error:'A bizonylat nem található.'},404);
  let body;
  if(row.storage_path&&row.storage_bucket){
    const key=env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY;
    const path=[row.storage_bucket,...row.storage_path.split('/')];
    if(path.some(part=>!part||part==='.'||part==='..'))return respond({error:'A bizonylat nem található.'},404);
    const response=await fetch(env.SUPABASE_URL.replace(/\/$/,'')+'/storage/v1/object/authenticated/'+path.map(encodeURIComponent).join('/'),{headers:{apikey:key,authorization:'Bearer '+key}});
    if(!response.ok)return respond({error:'A bizonylat nem tölthető be.'},response.status===404?404:502);
    body=response.body;
  }else if(row.file_content_base64){
    body=Uint8Array.from(atob(row.file_content_base64),char=>char.charCodeAt(0));
  }else return respond({error:'A bizonylat nem található.'},404);
  const type=['image/jpeg','image/png','image/webp','application/pdf'].includes(row.mime_type)?row.mime_type:'application/octet-stream';
  return new Response(body,{headers:{'content-type':type,'cache-control':'private, no-store','x-content-type-options':'nosniff','content-disposition':type==='application/octet-stream'?'attachment':'inline'}});
}
