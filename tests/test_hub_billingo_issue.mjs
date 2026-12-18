import assert from 'node:assert/strict';
import {issueTemplateInvoice,createBillingoAdapters} from '../jitt_hub/hub-billingo-issue.mjs';

let state=null,created=0,uploaded=0,failArchive=true;
const store={reserve:async()=>state?{created:false,record:state}:(state={state:'reserved'},{created:true}),update:async(_key,value)=>{state={...state,...value};}};
const billingo={create:async()=>{created++;return {id:42};},download:async()=>new Uint8Array([37,80,68,70])};
const archive={put:async()=>{if(failArchive)throw Error('offline');uploaded++;}};
const args={store,billingo,archive,key:'7644/2026-11/template',document:{},context:{}};
assert.equal((await issueTemplateInvoice(args)).state,'issued');
failArchive=false;
assert.equal((await issueTemplateInvoice(args)).state,'archived');
assert.equal((await issueTemplateInvoice(args)).duplicate,true);
assert.equal(created,1);assert.equal(uploaded,1);
state=null;billingo.create=async()=>{created++;throw Error('timeout');};
assert.equal((await issueTemplateInvoice(args)).state,'uncertain');
assert.equal((await issueTemplateInvoice(args)).state,'uncertain');
assert.equal(created,2);

const calls=[];
const mockFetch=async(url,options={})=>{
  calls.push({url,options});
  if(url.endsWith('/rest/v1/hub_billingo_issuance'))return new Response(null,{status:201});
  if(url.includes('/rest/v1/hub_billingo_issuance?'))return Response.json([{state:'issued',billingo_document_id:44}]);
  if(url.endsWith('/v3/documents'))return Response.json({id:44});
  if(url.endsWith('/v3/documents/44/download'))return new Response('%PDF-test',{headers:{'content-type':'application/pdf'}});
  if(url.includes('/storage/v1/object/'))return new Response(null,{status:200});
  throw Error('Unexpected request '+url);
};
const adapters=createBillingoAdapters({base:'https://example.test',service:'service',apiKey:'key',actor:'admin',fetcher:mockFetch});
const k={courier:'7644',month:'2026-11',templateId:'12345678-1234-4234-8234-123456789abc'};
const complete=await issueTemplateInvoice({...adapters,key:k,document:{items:[]},context:{snapshotId:'12345678-1234-4234-8234-123456789abc',invoiceType:'device'}});
assert.equal(complete.state,'archived');
assert.match(calls.find(c=>c.url.includes('/storage/v1/object/')).url,/2026-11\/7644\/.*--device__template_/);
assert.equal(calls.filter(c=>c.url.endsWith('/v3/documents')).length,1);
assert.equal(calls.find(c=>c.url.endsWith('/v3/documents/44/download')).options.headers.accept,'application/pdf');
const updates=calls.filter(c=>c.options.method==='PATCH');
assert.match(updates[0].url,/state=eq\.reserved/);
assert.match(updates[1].url,/state=eq\.issued&billingo_document_id=eq\.44/);
