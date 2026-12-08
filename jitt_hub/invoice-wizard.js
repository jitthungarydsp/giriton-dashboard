let hubInvoiceWizard;
let hubInvoiceGeneration=0;

function clearHubInvoiceWizard() {
  const dialog=document.querySelector('#hub-invoice-dialog');
  if(!dialog)return;
  hubInvoiceGeneration++;
  dialog.querySelectorAll('dialog[open]').forEach(confirmation=>confirmation.close());
  if(dialog.open)dialog.close();
  const target=dialog.querySelector('[data-invoice-wizard]');
  target.replaceWith(target.cloneNode(false));
  hubInvoiceWizard=null;
}

document.addEventListener('DOMContentLoaded',()=>{
  const dialog=document.querySelector('#hub-invoice-dialog');
  document.querySelector('#hub-invoice-open').addEventListener('click',()=>{
    if(dialog.open)return;
    if(!hubInvoiceWizard){
      const today=c360Today();
      const previousMonth=new Date(today.slice(0,7)+'-01T00:00:00Z');
      previousMonth.setUTCDate(0);
      const generation=hubInvoiceGeneration;
      hubInvoiceWizard=createInvoiceRawWizard();
      hubInvoiceWizard.mount({
        hub:true,target:dialog.querySelector('[data-invoice-wizard]'),
        initialMonth:previousMonth.toISOString().slice(0,7),
        escapeHtml:esc,formatCount:value=>nf.format(value),
        formatMonthLabel:value=>new Intl.DateTimeFormat('hu-HU',{year:'numeric',month:'long',timeZone:'UTC'})
          .format(new Date(value+'-01T00:00:00Z')),
        async api(path,{method='GET',body}={}){
          if(generation!==hubInvoiceGeneration)throw Error('A feltöltő munkamenete lezárult.');
          const response=await fetch(path,{method,body,credentials:'same-origin',cache:'no-store',
            headers:body instanceof FormData?{accept:'application/json'}:
              {accept:'application/json',...(body?{'content-type':'application/json'}:{})}});
          const result=await response.json().catch(()=>({}));
          if(!response.ok)throw Error(result.error||'Az elszámolási művelet nem sikerült.');
          return result;
        },
      });
    }
    dialog.showModal();
    hubInvoiceWizard.show();
  });
});
