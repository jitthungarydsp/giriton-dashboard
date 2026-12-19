// Reuse only successful, complete mismatch query results within one Worker isolate.
// A rejected query is never cached; concurrent requests share one in-flight query.
const entries=new Map();
const TTL_MS=60000;
const MAX_ENTRIES=24;
export async function cachedShiftMismatches({project,date,load,now=Date.now()}) {
  const key=String(project)+'|'+date;
  const existing=entries.get(key);
  if(existing && (existing.promise || existing.expires>now))return existing.promise||existing.rows;
  const entry={promise:null,expires:0,rows:null};
  const promise=Promise.resolve().then(load).then(rows=>{
    if(!Array.isArray(rows)||rows.length>=10000)throw new Error('A beosztás-összehasonlítás nem teljes.');
    entry.promise=null;entry.rows=rows;entry.expires=Date.now()+TTL_MS;return rows;
  }).catch(error=>{if(entries.get(key)===entry)entries.delete(key);throw error;});
  entry.promise=promise;entries.set(key,entry);
  if(entries.size>MAX_ENTRIES){for(const [candidate,value] of entries){if(candidate!==key&&!value.promise){entries.delete(candidate);if(entries.size<=MAX_ENTRIES)break;}}}
  return promise;
}
