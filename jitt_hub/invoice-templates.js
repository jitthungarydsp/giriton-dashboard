(() => {
  const board=document.querySelector('[data-view="invoice-templates"]');
  const sources={vehicle_fee:['Autóhasználati díj','vehicleUsageFeeHuf'],device_fee:['Eszközhasználati díj','deviceFeeHuf'],atm_effect:['ATM hatás','atmEffectHuf'],malus:['Körmalusz','malus'],salary_advance:['Fizetéselőleg','activeAdvanceHuf'],reserve:['Céltartalék','targetReserveHuf'],insurance_fee:['Biztosítási díj','insuranceFeeHuf'],correction_deduction:['Korrekció −','correctionDeductionHuf']};
  const q=selector=>board.querySelector(selector),money=value=>new Intl.NumberFormat('hu-HU').format(value)+' Ft';
  const state={id:null,lines:[{name:'',sources:[]}],templates:[],preview:null,loading:false};
  const status=text=>{q('[data-it-status]').textContent=text;};
  const used=()=>new Set(state.lines.flatMap(line=>line.sources));
  const sourceLabel=key=>sources[key]?.[0]||key;
  function sourceAmount(key){
    const row=state.preview?.row,field=sources[key]?.[1];
    if(!row||!field||row[field]===null||row[field]===undefined||row[field]===''||!Number.isFinite(Number(row[field])))return null;
    const value=Number(row[field]);return key==='atm_effect'?Math.max(0,-value):Math.abs(value);
  }
  function sum(line){const values=line.sources.map(sourceAmount);return values.length&&values.every(value=>value!==null)?values.reduce((a,b)=>a+b,0):null;}
  function renderSources(){const assigned=used();q('[data-it-sources]').innerHTML=Object.entries(sources).map(([key,[label]])=>`<div class="it-source" draggable="${!assigned.has(key)}" data-it-source="${esc(key)}" aria-disabled="${assigned.has(key)}" ${assigned.has(key)?'style="opacity:.45"':''}>⋮⋮ ${esc(label)}${assigned.has(key)?' · hozzáadva':''}</div>`).join('');}
  function renderLines(){
    const assigned=used();
    q('[data-it-lines]').innerHTML=state.lines.map((line,index)=>{
      const amount=sum(line),available=Object.keys(sources).filter(key=>!assigned.has(key));
      return `<div class="it-line" data-it-line="${index}"><label>Számlán megjelenő megnevezés<input data-it-line-name="${index}" maxlength="160" value="${esc(line.name)}" placeholder="Például: Szolgáltatási díj"></label><div class="it-drop" data-it-drop="${index}" aria-label="Kiadási tételek ejtési területe">${line.sources.length?line.sources.map(key=>`<span class="it-tag">${esc(sourceLabel(key))}<button type="button" class="c360-button" data-it-remove-source="${index}" data-source="${esc(key)}" aria-label="${esc(sourceLabel(key))} eltávolítása">×</button></span>`).join(''):'Húzz ide kiadási tételt.'}</div><div class="it-line-actions"><select data-it-select="${index}" aria-label="Kiadási tétel kiválasztása"><option value="">Tétel kiválasztása</option>${available.map(key=>`<option value="${esc(key)}">${esc(sourceLabel(key))}</option>`).join('')}</select><button class="c360-button" type="button" data-it-add-source="${index}">Hozzáadás</button>${state.lines.length>1?`<button class="c360-button" type="button" data-it-remove-line="${index}">Sor törlése</button>`:''}</div><p class="it-total">${state.preview?(amount===null?'Összeg: nincs elegendő adat':'Összeg: '+money(amount)):'Összeg: futár és hónap kiválasztása után'}</p></div>`;
    }).join('');
  }
  function renderList(){const groups=new Map();for(const t of state.templates){const block=t.block_name||'Névtelen számlatömb';if(!groups.has(block))groups.set(block,[]);groups.get(block).push(t);}q('[data-it-list]').innerHTML=groups.size?[...groups].map(([block,templates])=>`<div><h3>${esc(block)}</h3>${templates.map(t=>`<button class="c360-button" type="button" data-it-template="${esc(t.id)}" ${t.id===state.id?'aria-current="true"':''}>${esc(t.name)}</button>`).join('')}</div>`).join(''):'<p>Még nincs mentett sablon.</p>';}
  function render(){renderSources();renderLines();renderList();}
  function addSource(index,key){if(!state.lines[index]||!sources[key]||used().has(key))return;state.lines[index].sources.push(key);status('');render();}
  async function load(){
    q('[data-it-list-status]').textContent='Sablonok betöltése…';
    try {const result=await api('/api/hub/invoice-templates');state.templates=Array.isArray(result.templates)?result.templates:[];q('[data-it-list-status]').textContent='';renderList();}
    catch(error){q('[data-it-list-status]').textContent=error.message||'A sablonok nem tölthetők be.';}
  }
  document.querySelector('[data-board="invoice-templates"]').addEventListener('click',load);
  board.addEventListener('dragstart',event=>{const el=event.target.closest('[data-it-source]');if(!el||used().has(el.dataset.itSource)){event.preventDefault();return;}event.dataTransfer.setData('text/plain',el.dataset.itSource);event.dataTransfer.effectAllowed='copy';});
  board.addEventListener('dragover',event=>{if(event.target.closest('[data-it-drop]'))event.preventDefault();});
  board.addEventListener('drop',event=>{const target=event.target.closest('[data-it-drop]');if(!target)return;event.preventDefault();addSource(Number(target.dataset.itDrop),event.dataTransfer.getData('text/plain'));});
  board.addEventListener('input',event=>{if(event.target.matches('[data-it-line-name]')){const line=state.lines[Number(event.target.dataset.itLineName)];if(line)line.name=event.target.value;}});
  board.addEventListener('click',async event=>{
    const el=event.target.closest('button');if(!el)return;
    if(el.matches('[data-it-new]')){state.id=null;state.lines=[{name:'',sources:[]}];state.preview=null;q('[data-it-name]').value='';q('[data-it-block]').value='';q('[data-it-buyer]').textContent='Válassz futárt az előnézethez; a számlázási adatok a profiljából érkeznek.';q('[data-it-preview-status]').textContent='';status('');render();return;}
    if(el.matches('[data-it-template]')){const t=state.templates.find(item=>item.id===el.dataset.itTemplate);if(!t)return;state.id=t.id;state.lines=(t.lines||[]).map(line=>({name:String(line.name||''),sources:[...(line.sources||[])]}));if(!state.lines.length)state.lines=[{name:'',sources:[]}];q('[data-it-name]').value=t.name;q('[data-it-block]').value=t.block_name||'';status('');render();return;}
    if(el.matches('[data-it-add-line]')){if(state.lines.length<30){state.lines.push({name:'',sources:[]});render();}return;}
    if(el.matches('[data-it-remove-line]')){state.lines.splice(Number(el.dataset.itRemoveLine),1);render();return;}
    if(el.matches('[data-it-remove-source]')){const line=state.lines[Number(el.dataset.itRemoveSource)];if(line)line.sources=line.sources.filter(source=>source!==el.dataset.source);render();return;}
    if(el.matches('[data-it-add-source]')){const index=Number(el.dataset.itAddSource),select=q(`[data-it-select="${index}"]`);addSource(index,select?.value);return;}
    if(el.matches('[data-it-save]')){
      const name=q('[data-it-name]').value.trim(),blockName=q('[data-it-block]').value.trim();
      const lines=state.lines.filter(line=>line.name.trim()||line.sources.length);
      if(!blockName||!name||!lines.length||lines.some(line=>!line.name.trim()||!line.sources.length)){status('Add meg a számlatömb és a sablon nevét; minden megkezdett számlasorhoz megnevezés és legalább egy tétel szükséges.');return;}
      el.disabled=true;status('Mentés…');
      try{const result=await api('/api/hub/invoice-templates',{method:'POST',body:JSON.stringify({id:state.id,blockName,name,lines})});state.id=result.template.id;state.lines=lines;await load();status('A számlasablon elmentve.');render();}
      catch(error){status(error.message||'A sablon nem menthető.');}finally{el.disabled=false;}return;
    }
    if(el.matches('[data-it-preview]')){
      const courier=q('[data-it-courier]').value.trim(),month=q('[data-it-month]').value,output=q('[data-it-preview-status]');
      if(!/^\d{1,12}$/.test(courier)||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)){output.textContent='Adj meg érvényes futár ID-t és hónapot.';return;}
      el.disabled=true;output.textContent='Futáradatok és elszámolás betöltése…';state.preview=null;renderLines();
      try{const [person,finance]=await Promise.all([api('/api/courier360-profile?'+new URLSearchParams({courier})),api('/api/hub-finance-workbench?'+new URLSearchParams({courier,month}))]);
        const p=person.profile||{};q('[data-it-buyer]').textContent=[p.company_name||p.courier_name,p.company_address,p.tax_number?'Adószám: '+p.tax_number:'Adószám nincs megadva'].filter(Boolean).join(' · ');
        state.preview=finance;const labels={snapshot:'mentett pénzügyi snapshot',prepared:'előkészített snapshot',draft:'munkapéldány',calculation:'számítási előnézet'};output.textContent=finance.row?'Forrás: '+(labels[finance.state]||'elszámolási előnézet')+'. Az összegek tájékoztató jellegűek.':'Ehhez a hónaphoz nincs elérhető elszámolás.';renderLines();
      }catch(error){q('[data-it-buyer]').textContent='A vevő adatai nem tölthetők be.';output.textContent=error.message||'Az előnézet nem tölthető be.';}finally{el.disabled=false;}return;
    }
  });
  render();
})();
