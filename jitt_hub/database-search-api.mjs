const limit=5000;
const sources={
  log:['settlement','courier_loyalty_booking_log','shift_date','shift_date,shift_time,user_email,operation,booked_at,warehouse','source_key'],
  bookings:['public','raw_muszakpro_bookings','work_date','work_date,shift_text,email,courier_id,courier_name,status,warehouse,created_at','id'],
  atm:['public','pwa_atm_payment','created_at','id,created_at,paid_at,courier_id,courier_name,amount_huf,invoice_number,file_name,status','id'],
  routes:['public','courier_hub_route_statistics','work_date','work_date,route_id,courier_id,courier_name,warehouse_code,route_type_label,vehicle_plate,orders,stops,departed_at,returned_at,tip_huf','route_id,warehouse_id,dsp_id'],
  complaints:['public','pwa_quality_complaints','created_at','id,forwarded_at,created_at,courier_id,courier_name,topic,status,message,affected_items','id'],
  excel:['settlement','route_delay_form_draft','submitted_at','id,submitted_at,work_date,courier_id,courier_name,route_id,source_filename,source_row','id',{state:'eq.sent'}],
  hub:['public','courier_hub_shift_bookings_raw','work_date','id,work_date,courier_id,courier_name,warehouse_code,shift_text,slot_from,slot_to,status,active,first_seen_at,last_seen_at','id',{dsp_id:'eq.8'}],
  giriton:['public','giriton_attendance_raw','work_date','id,work_date,courier_name,activity_status,checkin_start,checkin_end,fetched_at','id',{source_name:'eq.giriton-attendance-robot'}],
  mp_events:['muszakpro','events','work_date','id,work_date,action_type,timestamp_text,created_at,email,actor_email,shift_text,warehouse,details_text','id'],
  mp_bookings:['muszakpro','bookings','work_date','id,work_date,warehouse,shift_text,status,timestamp_text,admin_recorder,cancelled_at,cancelled_by','id'],
};

export async function searchDatabase(url,env,{read,loadRobot,midnight,respond,operationalOnly=false}){
  const source=url.searchParams.get('source'),query=normalize(url.searchParams.get('q')||'').trim(),mode=url.searchParams.get('mode')||'search';
  const from=url.searchParams.get('from'),to=url.searchParams.get('to');
  const warehouse=url.searchParams.get('warehouse')||'',group=url.searchParams.get('group')||'day',metric=url.searchParams.get('metric')||'count';
  const valid=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'') && new Date(value).toJSON()?.slice(0,10)===value;
  const operationalSources=['log','bookings','hub','giriton','mp_bookings','routes','BUD1','BUD2'];
  if(operationalOnly&&(!['all',...operationalSources].includes(source)||metric==='tip_huf'))return respond({error:'Ehhez az adatforráshoz vagy mutatóhoz nincs jogosultság.'},403);
  if ((!Object.hasOwn(sources,source)||source==='excel')&&!['all','BUD1','BUD2'].includes(source))return respond({error:'Ismeretlen adatforrás.'},400);
  if(!['search','stats','export'].includes(mode)||!['','BUD1','BUD2'].includes(warehouse)||!['day','source','courier','warehouse'].includes(group)||!['count','routes_count','stops','orders','tip_huf'].includes(metric))return respond({error:'Érvénytelen keresési vagy statisztikai beállítás.'},400);
  if(!valid(from)||!valid(to)||from>to||Date.parse(to)-Date.parse(from)>31*86400000||query.length>150)
    return respond({error:'Legfeljebb 32 napos dátumtartomány és 150 karakteres keresés adható meg.'},400);
  const end=new Date(Date.parse(to)+86400000).toISOString().slice(0,10);
  const readSource=async id=>{
    const [schema,table,field,rawSelect,order,filter]=sources[id];
    const select=operationalOnly&&id==='routes'?rawSelect.split(',').filter(column=>column!=='tip_huf').join(','):rawSelect;
    const times=field.endsWith('_at');
    const rows=await read(env,schema,table,{...filter,select,and:`(${field}.gte.${times?midnight(from):from},${field}.lt.${times?midnight(end):end})`,order:field+'.desc,'+order.split(',').map(key=>key+'.asc').join(','),limit});
    if(rows.length===limit)throw Error('Túl sok rekord. Válassz rövidebb időszakot.');
    return rows.map(row=>{
      if(id==='complaints'){
        row.route_ids=(Array.isArray(row.affected_items)?row.affected_items:[]).map(item=>item?.routeId||item?.route_id).filter(Boolean).join(', ');
        delete row.affected_items;
      }
      const clean={...row};if(operationalOnly&&id==='routes')delete clean.tip_huf;
      return {...clean,date:clean[field],source:id};
    });
  };
  let identitiesPromise;
  const readRobot=async id=>{
    identitiesPromise ||= read(env,'public','courier_hub_courier_identity_raw',{
      select:'courier_id,giriton_person_id,name_without_identifier',order:'courier_id.asc',limit:6000
    });
    const [sheet,identities]=await Promise.all([loadRobot(id),identitiesPromise]);
    const byId=new Map(identities.map(row=>[String(row.giriton_person_id),row]));
    const people=value=>String(value||'').match(/\d+/g)?.map(id=>{
      const person=byId.get(id);
      return person?[person.name_without_identifier,person.courier_id,'Giriton #'+id].filter(Boolean).join(' · '):'Giriton #'+id;
    }).join(', ')||'';
    return sheet.filter(row=>row[0]>=from&&row[0]<=to).map(([date,warehouse,block_key,,shift_text,shift_time,kifli,muszakpro])=>({
      source:id,date,warehouse,block_key,shift_text,shift_time,kifli:people(kifli),muszakpro:people(muszakpro),
    }));
  };
  let rows,unavailable=[];
  if(['BUD1','BUD2'].includes(source)){
    rows=await readRobot(source);
  }else if(source==='all'){
    const ids=operationalOnly?operationalSources:['log','bookings','hub','giriton','mp_events','mp_bookings','atm','routes','complaints','excel','BUD1','BUD2'];
    const results=await Promise.allSettled(ids.map(id=>['BUD1','BUD2'].includes(id)?readRobot(id):readSource(id)));
    rows=[];for(let i=0;i<results.length;i++){if(results[i].status==='fulfilled')rows.push(...results[i].value);else unavailable.push(ids[i]);}
    if(unavailable.length===ids.length)return respond({error:'A keresési adatforrások most nem érhetők el.',unavailable},502);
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
  const matching=rows.filter(row=>(!warehouse||normalize(row.warehouse_code||row.warehouse||'').replace(/\s/g,'')===warehouse.toLowerCase())&&(!query||normalize(Object.values(row).join(' ')).includes(query)||!!row.vehicle_plate&&normalize(row.vehicle_plate).replace(/[\s-]/g,'').includes(query.replace(/[\s-]/g,''))));
  matching.sort((a,b)=>String(b.date||'').localeCompare(String(a.date||''))||String(a.source).localeCompare(String(b.source)));
  if(mode==='export'){
    if(unavailable.length)return respond({error:'A teljes export nem készíthető el, mert egyes források nem érhetők el vagy túl sok rekordot adtak.',unavailable},503);
    if(matching.length>5000)return respond({error:'Az export legfeljebb 5000 találatot tartalmazhat. Szűkítsd a keresést.'},422);
    return respond({total:matching.length,rows:matching});
  }
  if(mode==='stats'){
    if(unavailable.length)return respond({error:'A statisztika nem teljes, mert egyes források nem érhetők el vagy túl sok rekordot adtak. Szűkítsd az időszakot, vagy válassz egy forrást.',unavailable},503);
    const eligible=metric==='count'?matching:matching.filter(row=>row.source==='routes');
    let missing=0;const buckets=new Map();
    for(const row of eligible){
      let value=1;if(!['count','routes_count'].includes(metric)){if(row[metric]==null||row[metric]===''||!Number.isFinite(Number(row[metric]))){missing++;continue;}value=Number(row[metric]);}
      let label;
      if(group==='day'){const text=String(row.date||'');if(/^\d{4}-\d{2}-\d{2}T/.test(text)){const d=new Date(text);label=Number.isFinite(+d)?new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Budapest',year:'numeric',month:'2-digit',day:'2-digit'}).format(d):'';}else label=text.slice(0,10);}
      else if(group==='source')label=row.source;
      else if(group==='warehouse')label=String(row.warehouse_code||row.warehouse||'');
      else label=row.courier_name?String(row.courier_name)+(row.courier_id?' #'+row.courier_id:''):row.courier_id?'#'+row.courier_id:'';
      label=label||'Nincs adat';buckets.set(label,(buckets.get(label)||0)+value);
    }
    if(buckets.size>1000)return respond({error:'Túl sok statisztikai csoport. Válassz szűkebb feltételeket.'},422);
    const series=[...buckets].map(([label,value])=>({label,value})).sort((a,b)=>group==='day'?a.label.localeCompare(b.label):b.value-a.value||a.label.localeCompare(b.label,'hu'));
    return respond({metric,group,total:eligible.length,value:series.reduce((sum,row)=>sum+row.value,0),missing,series,scope:metric==='count'?'matching':'routes',unavailable:[]});
  }
  const page=Math.min(Math.ceil(matching.length/50)||1,Math.max(1,Number.parseInt(url.searchParams.get('page'),10)||1));
  return respond({total:matching.length,page,rows:matching.slice((page-1)*50,page*50),partial:unavailable.length>0,unavailable});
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
