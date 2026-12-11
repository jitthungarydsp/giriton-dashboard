const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('Invoice/payment views render saved data immediately and payment makes no overview request',async()=>{
 const calls=[],p={courier:{id:'7644',name:'Teszt'},periodStart:'2026-11-01',financeSnapshot:{id:'s1'},payment:{snapshotId:'s1',amountHuf:9500,events:[],blockingReasons:[],transfer:{actualHuf:9500,document:{id:'inv1'}}}};
 const ctx={courier360State:{payload:p,tab:'finance',financeStepContext:'7644:2026-11-01',financeStep:'invoice_check'},document:{addEventListener(){},querySelector(){return null}},window:{addEventListener(){}},esc:String,huf:v=>v+' Ft',c360Date:String,paymentInvoiceCard:()=>'<section>Mentett számla</section>',paymentHistory:()=>'',api:async(url,opt)=>{calls.push(JSON.parse(opt.body));return {snapshotId:'s1',invoiceRequirements:{transferGrossHuf:9500}};}};
 vm.createContext(ctx);vm.runInContext(fs.readFileSync('jitt_hub/c360-finance-workflow.js','utf8'),ctx);
 const html=ctx.c360FinanceWorkflowMarkup(p,'invoice_check');assert.match(html,/Mentett számla/);assert(!html.includes('A havi folyamat adatainak betöltése'));
 assert.match(html,/data-c360-workflow-action="recheck_invoice" disabled/,'Actions await current requirement checks');
 await ctx.c360LoadFinanceWorkflow(p);assert.equal(calls[0].includeTigPreview,false);
 delete p.financeWorkflow;ctx.courier360State.financeStep='invoice_payment';await ctx.c360LoadFinanceWorkflow(p);assert.equal(calls.length,1);assert.match(ctx.c360FinanceWorkflowMarkup(p,'invoice_payment'),/9500 Ft/);
});
test('Parameter reads go straight to one allowlisted DB table, without invoice service',async()=>{
 const calls=[],ctx={URL,Request,Response,JSON,console,SETTLEMENT_SCHEMA:'settlement',jsonResponse:(v,s=200)=>new Response(JSON.stringify(v),{status:s}),supabaseFetch:async(env,schema,table,params)=>{calls.push({schema,table,params});return [{id:'rate'}];}};
 const source=fs.readFileSync('jitt_hub/worker.js','utf8');vm.createContext(ctx);vm.runInContext(source.slice(source.indexOf('const invoiceWizardMethods='),source.indexOf('async function dailyWrittenComplaints')),ctx);
 const user={role:'admin',username:'Admin'},url=new URL('https://hub.test/api/hub/invoice/parameters?table=vehicle');
 const result=await ctx.hubInvoiceWizard(new Request(url),url,{SUPABASE_SERVICE_ROLE_KEY:'test-only'},user);const data=await result.json();
 assert.equal(calls.length,1);assert.equal(calls[0].table,'cfg_jitt_vehicle_rates');assert.equal(data.tables.length,7);assert.equal(data.tables.filter(t=>t.rows).length,1);
 const bad=new URL('https://hub.test/api/hub/invoice/parameters?table=pwa_users');assert.equal((await ctx.hubInvoiceWizard(new Request(bad),bad,{},user)).status,422);assert.equal(calls.length,1);
 assert.equal((await ctx.hubInvoiceWizard(new Request(url),url,{}, {role:'coordinator',username:'Other'})).status,403);
});
