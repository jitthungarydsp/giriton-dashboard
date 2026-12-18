const {test}=require('node:test');
const assert=require('node:assert/strict');
test('Only actual company invoice PDFs for the selected month mark a courier',async()=>{
 const {listCompanyInvoiceCouriers}=await import('../jitt_hub/hub-invoice-indicators.mjs');
 const calls=[];
 const fetcher=async (_url,options)=>{
  const {prefix}=JSON.parse(options.body);calls.push(prefix);
  const files={
   'hub-expense-invoices/2026-11':[{name:'7644',id:null},{name:'8853',id:null},{name:'notes.txt',id:'file'}],
   'hub-expense-invoices/2026-11/7644':[{name:'a0868b1a-0c30-4623-a3f5-7345d35f6e18--device__invoice.pdf',id:'file'}],
   'hub-expense-invoices/2026-11/8853':[{name:'other.pdf',id:'file'}],
  };
  return {ok:true,json:async()=>files[prefix]||[]};
 };
 const rows=await listCompanyInvoiceCouriers({SUPABASE_URL:'https://example.test',SUPABASE_SERVICE_ROLE_KEY:'secret'},'2026-11',fetcher);
 assert.deepEqual(rows,[{courier_id:'7644'}]);assert.equal(calls.length,3);
 await assert.rejects(()=>listCompanyInvoiceCouriers({SUPABASE_URL:'https://example.test',SUPABASE_SERVICE_ROLE_KEY:'secret'},'2026-11',async()=>({ok:false})),/Storage listing failed/);
});
