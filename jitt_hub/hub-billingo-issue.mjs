// Persistence must provide an atomic, permanent reservation per courier/month/template.
// Once a request has reached Billingo, an ambiguous outcome is never retried blindly.
export async function issueTemplateInvoice({store,billingo,archive,key,document,context}) {
  const reservation=await store.reserve(key,context);
  if (!reservation.created) {
    const previous=reservation.record;
    if (previous?.documentId && previous.state==='archived') return {state:'archived',documentId:previous.documentId,duplicate:true};
    if (previous?.documentId && previous.state==='issued') return archiveIssued({store,billingo,archive,key,documentId:previous.documentId,context});
    return {state:'uncertain',duplicate:true,message:'A korábbi számlakiállítás eredményét ellenőrizni kell a Billingóban; újabb számla nem indult.'};
  }
  let issued;
  try {issued=await billingo.create(document);}
  catch(error) {
    // Transport errors and upstream 5xx can occur after Billingo has committed.
    await store.update(key,{state:'uncertain'});
    return {state:'uncertain',message:'A Billingo válasza nem igazolható; ellenőrizd a számlát a Billingóban.'};
  }
  if (!issued || !Number.isSafeInteger(Number(issued.id)) || Number(issued.id)<=0) {
    await store.update(key,{state:'uncertain'});
    return {state:'uncertain',message:'A Billingo nem adott ellenőrizhető számlaazonosítót.'};
  }
  const documentId=Number(issued.id);
  // Persist the Billingo ID before any download/upload so a later retry can recover.
  await store.update(key,{state:'issued',documentId});
  return archiveIssued({store,billingo,archive,key,documentId,context});
}

export async function archiveIssued({store,billingo,archive,key,documentId,context}) {
  try {
    const pdf=await billingo.download(documentId);
    await archive.put({key,documentId,pdf,context});
    await store.update(key,{state:'archived',documentId});
    return {state:'archived',documentId};
  } catch(error) {
    console.error('Billingo invoice archive failed',String(error?.message||'unknown').slice(0,200));
    return {state:'issued',documentId,message:'A számla a Billingóban elkészült, de a futár dokumentumtárába még nem került be. Billingo-azonosító: '+documentId+'. A feltöltés újrapróbálható.'};
  }
}

export function createBillingoAdapters({base,service,apiKey,actor,fetcher=fetch}) {
  const headers={apikey:service,authorization:'Bearer '+service};
  const rowFilter=(key)=>'courier_id=eq.'+encodeURIComponent(key.courier)+'&period_start=eq.'+encodeURIComponent(key.month+'-01')+'&template_id=eq.'+encodeURIComponent(key.templateId);
  const table=base.replace(/\/$/,'')+'/rest/v1/hub_billingo_issuance';
  const store={
    async reserve(key,context){
      const response=await fetcher(table,{method:'POST',headers:{...headers,'content-type':'application/json',prefer:'return=minimal'},body:JSON.stringify({courier_id:key.courier,period_start:key.month+'-01',template_id:key.templateId,snapshot_id:context.snapshotId,state:'reserved',requested_by:actor})});
      if(response.ok)return {created:true};
      if(response.status!==409)throw new Error('A számlakiállítási napló nem érhető el.');
      const result=await fetcher(table+'?'+rowFilter(key)+'&select=state,billingo_document_id',{headers});
      if(!result.ok)throw new Error('A korábbi számla nem ellenőrizhető.');
      const rows=await result.json(),row=rows[0];
      return {created:false,record:row?{state:row.state,documentId:row.billingo_document_id}:null};
    },
    async update(key,value){
      const expected=value.state==='archived'?'&state=eq.issued&billingo_document_id=eq.'+encodeURIComponent(value.documentId):'&state=eq.reserved';
      const response=await fetcher(table+'?'+rowFilter(key)+expected,{method:'PATCH',headers:{...headers,'content-type':'application/json',prefer:'return=representation'},body:JSON.stringify({state:value.state,...(value.documentId?{billingo_document_id:value.documentId}:{}),updated_at:new Date().toISOString()})});
      if(!response.ok||(await response.json()).length!==1)throw new Error('A számlakiállítási napló nem frissíthető.');
    }
  };
  async function billing(path,options={}){
    const response=await fetcher('https://api.billingo.hu/v3'+path,{...options,redirect:'manual',headers:{'X-API-KEY':apiKey,accept:options.accept||'application/json',...(options.body?{'content-type':'application/json'}:{})},signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw new Error('Billingo HTTP '+response.status);
    return response;
  }
  const billingo={create:async(document)=>(await billing('/documents',{method:'POST',body:JSON.stringify(document)})).json(),download:async(id)=>(await billing('/documents/'+id+'/download',{accept:'application/pdf'})).arrayBuffer()};
  const archive={async put({key,documentId,pdf,context}){
    const bytes=new Uint8Array(pdf);
    if(bytes.length<5||bytes.length>10*1024*1024||String.fromCharCode(...bytes.slice(0,5))!=='%PDF-')throw new Error('A Billingo nem PDF-et adott vissza.');
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key.courier+'/'+key.month+'/'+key.templateId+'/'+documentId)));
    const hex=Array.from(digest.slice(0,16),n=>n.toString(16).padStart(2,'0')).join('');
    const file=hex.slice(0,8)+'-'+hex.slice(8,12)+'-'+hex.slice(12,16)+'-'+hex.slice(16,20)+'-'+hex.slice(20)+'--'+(context.invoiceType==='device'?'device__':'')+'template_'+key.templateId+'__billingo-'+documentId+'.pdf';
    const path='/storage/v1/object/hub-invoice-archive/hub-expense-invoices/'+key.month+'/'+key.courier+'/'+file;
    const response=await fetcher(base.replace(/\/$/,'')+path,{method:'POST',headers:{...headers,'content-type':'application/pdf','x-upsert':'true'},body:pdf});
    if(!response.ok)throw new Error('A számla nem menthető a futárhoz.');
  }};
  return {store,billingo,archive};
}
