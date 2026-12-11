"""Shared PWA settlement cards in a read-only Hub frame."""
import json
from functools import lru_cache
from pathlib import Path
from .hub_tig_preview import preview_assets


@lru_cache(maxsize=1)
def settlement_assets():
    return preview_assets()[0],(Path(__file__).resolve().parents[1]/'pwa/settlement-preview.js').read_text(encoding='utf-8')


def build_settlement_preview(financial,month,courier,snapshot_id,accepted=False,complaints=()):
    css,renderer=settlement_assets()
    payload=json.dumps({'financial':financial,'month':month,'courier':courier,'snapshotId':snapshot_id,'complaints':complaints},ensure_ascii=False,default=str).replace('<','\\u003c').replace('>','\\u003e').replace('&','\\u0026')
    acceptance='<div class="accept-row done">✓ Az elszámolási összeget elfogadtad.</div>' if accepted else '<div class="accept-row"><button class="primary" disabled>✓ Elfogadom az összeget</button></div>'
    if not accepted and financial.get('hubPhase') in {'hidden','settlement_only'}:
        acceptance='<div class="notice">Az elszámolás ebben a módban csak áttekinthető. Az elfogadás az eredeti folyamat visszaállításakor válik elérhetővé.</div>'
    footer=acceptance
    footer_json=json.dumps(footer,ensure_ascii=False).replace('<','\\u003c').replace('>','\\u003e')
    return f'''<!doctype html><html lang="hu"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Elszámolásom</title><style>{css}
.settlement-preview-shell{{width:min(100%,760px);margin:auto;padding:20px 16px 24px;}}
</style></head><body><main class="settlement-preview-shell" id="settlement-preview-root"><section id="settlement-panel" class="process-card"><div class="process-title"><span class="step-code">1</span><div><h3>Elszámolásom</h3><p>A kártyákra nyitva látod, miből áll össze a havi összeg.</p></div></div><div id="settlement-preview-content"></div></section></main><script>{renderer}</script><script>
const preview={payload};
document.getElementById('settlement-preview-content').innerHTML=JittSettlementPreview.render(preview.financial,{{month:preview.month,courier:preview.courier,footerHtml:{footer_json}+'<div class="complaint-box"><strong>Reklamáció</strong>'+JittSettlementPreview.complaintList(preview.complaints)+'<div class="notice">Előnézeti módban reklamáció nem küldhető.</div></div>'}});
const root=document.getElementById('settlement-preview-root');
const resize=()=>parent.postMessage({{type:'jitt-settlement-preview-height',height:Math.ceil(root.getBoundingClientRect().height)}},'*');new ResizeObserver(resize).observe(root);resize();
async function loadQuality(details){{
 const target=details.querySelector('[data-quality-details]');if(!target||target.dataset.loading)return;target.dataset.loading='true';
 try{{const query=new URLSearchParams({{courierId:preview.courier,month:preview.month,snapshotId:preview.snapshotId||'',card:details.dataset.qualityCard}});const response=await fetch('/api/courier360-settlement-quality?'+query,{{credentials:'same-origin'}});const result=await response.json();if(!response.ok)throw Error(result.error||'A naplista nem érhető el.');target.innerHTML=JittSettlementPreview.renderSettlementQualityDetails(result);}}
 catch(error){{target.textContent=error.message;}}finally{{delete target.dataset.loading;}}
}}
document.addEventListener('click',event=>{{const details=event.target.closest('details[data-quality-card]');if(!details)return;if(event.target.closest('[data-quality-retry]'))loadQuality(details);else if(event.target.closest('summary')&&!details.open)setTimeout(()=>{{if(details.open)loadQuality(details)}},0);}});
</script></body></html>'''
