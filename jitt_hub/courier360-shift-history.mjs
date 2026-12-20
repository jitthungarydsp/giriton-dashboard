const text=value=>String(value??'').trim();
const warehouse=value=>{const m=text(value).toUpperCase().match(/BUD[12]/);return m?m[0]:''};
const start=value=>{const m=text(value).match(/(?:^|[^\d])(\d{1,2})[:.](\d{2})(?::\d{2})?/);return m&&+m[1]<24&&+m[2]<60?m[1].padStart(2,'0')+':'+m[2]:''};
const timestamp=value=>{const s=text(value);if(!s)return null;const m=s.match(/^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})\.?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);if(m){const d=`${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`;return {value:`${d}T${m[4].padStart(2,'0')}:${m[5]}:${m[6]||'00'}`,local:true}}return Number.isFinite(Date.parse(s))?{value:s,local:false}:null};
const orderTime=at=>{if(!at?.value)return '';if(at.local)return at.value.slice(0,19);const d=new Date(at.value);return Number.isFinite(d.getTime())?new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Budapest',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(d).replace(' ','T'):''};
const link=value=>{try{const u=new URL(text(value));return u.origin==='https://github.com'&&/^\/jitthungarydsp\/giriton-dashboard\/actions\/runs\/\d+(?:\/.*)?$/.test(u.pathname)?u.href:''}catch{return ''}};
// A BOX és a kézi törlés naplójában a futár és a műszak a részletes szövegben is szerepelhet.
export function selectMuszakproEvents(rows,emails,date){
 const allowed=new Set(emails.map(e=>text(e).toLowerCase()).filter(Boolean));
 return rows.flatMap(row=>{
  const detail=text(row.details_text);
  const member=detail.match(/Fut.r:\s*([^\s,)]+@[^\s,)]+)/i)?.[1];
  const proxy=detail.match(/Proxy:\s*([^\s,)]+@[^\s,)]+)/i)?.[1];
  const deletion=/tör|tor|cancel|delete/i.test(text(row.action_type));
  const email=text(member||row.email||(deletion&&(proxy||row.actor_email))).toLowerCase();
  if(!allowed.has(email))return [];
  const box=detail.match(/BOX_(BUD[12])_(20\d{2})(\d{2})(\d{2})_\d+/i);
  const detailDate=detail.match(/D[áa]tum:\s*(20\d{2}-\d{2}-\d{2})/i)?.[1]||(box&&box.slice(2,5).join('-'));
  if((detailDate||text(row.work_date))!==date)return [];
  const shift=row.shift_text||detail.match(/(?:M[űu]szak|Hozz[áa]adott):\s*([^|,]+)/i)?.[1]||row.booking_code;
  return [{...row,shift_text:text(shift),warehouse:row.warehouse||detail.match(/Rakt[áa]r:\s*(BUD[12])/i)?.[1]||box?.[1],timestamp_text:row.timestamp_text||row.created_at}];
 });
}
export function buildShiftHistory({bookings=[],changes=[],deletions=[],hub=[],giriton=[],logs=[],failures=[],availability={}}={}){
 const groups=new Map(),unmatched=[];
 function group(wh,when){const w=warehouse(wh),t=start(when);if(!w||!t)return null;const k=w+'|'+t;if(!groups.has(k))groups.set(k,{warehouse:w,time:t,events:[],states:{muszakpro:'Nincs igazolt adat',hub:'Nincs igazolt adat',giriton:'Nincs igazolt adat'}});return groups.get(k)}
 function add(row,wh,time,event){const g=group(wh,time);if(!g){unmatched.push(event);return}g.events.push(event)}
 for(const row of bookings){const g=group(row.warehouse||row.shift_text,row.shift_text);if(!g)continue;const inactive=['cancelled','deleted','torolve','törölve'].includes(text(row.status).toLowerCase())||!!row.cancelled_at;g.states.muszakpro=inactive?'Töröltként szerepel':'Aktívként szerepel';const at=timestamp(row.timestamp_text);g.events.push({at,type:'neutral',source:'MűszakPro',label:'Foglalás rögzítve',detail:at?'A forrásban rögzített időpont.':'A foglalás ideje nem ismert.'});if(row.cancelled_at)g.events.push({at:timestamp(row.cancelled_at),type:'warning',source:'MűszakPro',label:'Törlés rögzítve',detail:'A MűszakPro szerinti törlés.'})}
 for(const row of changes){const action=text(row.action_type),g=group(row.warehouse||row.shift_text,row.shift_text);if(g&&g.states.muszakpro==='Nincs igazolt adat')g.states.muszakpro='Naplóesemény található';add(row,row.warehouse||row.shift_text,row.shift_text,{at:timestamp(row.timestamp_text),type:/tör|tor|cancel|delete/i.test(action)?'warning':'neutral',source:'MűszakPro napló',label:action?`MűszakPro: ${action}`:'MűszakPro-változás',detail:text(row.details_text).slice(0,400)})}
 for(const row of hub){const g=group(row.warehouse_code||row.shift_text,row.slot_from||row.shift_text);if(!g)continue;const inactive=row.active===false||/^(deleted|cancelled|canceled)$/i.test(text(row.status));g.states.hub=inactive?'Utolsó adat szerint nem aktív':'Utolsó adat szerint aktív';if(row.first_seen_at)g.events.push({at:timestamp(row.first_seen_at),type:'success',source:'Hub',label:'Hub-foglalás első észlelése',detail:'A foglalás létrehozásának ideje ettől eltérhet.'});if(inactive&&row.deleted_at)g.events.push({at:timestamp(row.deleted_at),type:'warning',source:'Hub',label:'Nem aktív foglalás észlelve',detail:'Az észlelés ideje nem feltétlenül a törlés ideje.'})}
 for(const row of giriton){const g=group(row.warehouse,row.start_time);if(!g)continue;const invalid=/deleted|cancel|töröl|torol/i.test(text(row.status));g.states.giriton=invalid?'Töröltként szerepel az utolsó adatban':'Beosztás szerepel az utolsó adatban';g.events.push({at:timestamp(row.fetched_at),type:invalid?'warning':'neutral',source:'Giriton',label:invalid?'Törölt Giriton-beosztás észlelve':'Giriton-beosztás észlelve',detail:'Az adatfrissítés időpontja; nem feltétlenül a módosítás ideje.'})}
 for(const row of deletions){const wh=row.warehouse,time=row.shift_start||row.shift_text,req=timestamp(row.requested_at_text);add(row,wh,time,{at:req,type:'warning',source:'Törlési kérés',label:'Törlési kérés rögzítve',detail:req?'MűszakPro törlési napló.':'A kérés pontos ideje nem ismert.'});if(row.processed_at){const status=text(row.deletion_status).toLowerCase();const label=status==='deleted'?'Hub-törlés sikeres':status==='not_found'?'Aktív Hub-foglalás nem található':status==='error'?'Hub-törlés sikertelen':'Törlési kérés feldolgozva';add(row,wh,time,{at:timestamp(row.processed_at),type:status==='error'?'error':status==='deleted'?'success':'warning',source:'Hub törlőrobot',label,detail:status==='not_found'?'Az észlelés ideje nem feltétlenül a törlés ideje.':text(row.message).slice(0,500)})}}
 for(const row of logs){const code=text(row.status).toUpperCase(),engine=text(row.response_json?.booking_engine).toLowerCase(),isHub=engine==='hub_api'||code.startsWith('HUB_')||code==='COURIER_ADDED';const ok=['COURIER_ADDED','GIRITON_COMPLETED'].includes(code);const pending=/UNCERTAIN|UNVERIFIED/.test(code);const err=/FAILED|ERROR|REJECT/.test(code);add(row,row.warehouse,row.shift_start||row.shift_text,{at:timestamp(row.created_at),type:ok?'success':err?'error':'warning',source:isHub?'Hub foglalórobot':'Giriton robot',label:ok?(isHub?'Hub-foglalás visszaigazolva':'Giriton-foglalás visszaigazolva'):pending?'Foglalás eredménye nem igazolt':err?'Foglalási kísérlet sikertelen':'Foglalási napló: '+code,detail:text(row.message).slice(0,400),url:link(row.response_json?.run_url)})}
 for(const row of failures)add(row,row.warehouse,row.muszakpro_shift_start||row.hub_slot_from,{at:timestamp(row.run_at)||timestamp(row.last_seen_at),type:'error',source:'Hub foglalórobot',label:'Foglalási kísérlet sikertelen',detail:text(row.reason).slice(0,400)});
 for(const g of groups.values()){g.events.sort((a,b)=>orderTime(a.at).localeCompare(orderTime(b.at)));}
 return {shifts:[...groups.values()].sort((a,b)=>a.time.localeCompare(b.time)||a.warehouse.localeCompare(b.warehouse)),unmatched,availability};
}
