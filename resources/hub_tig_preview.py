"""Read-only document frame using the very same renderer and CSS as the PWA."""
import json
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlencode


@lru_cache(maxsize=1)
def preview_assets():
    root=Path(__file__).resolve().parents[1]/'pwa'
    return (root/'styles.css').read_text(encoding='utf-8'),(root/'tig-preview.js').read_text(encoding='utf-8')


def build_tig_preview(tig,month,courier,snapshot_id):
    css,renderer=preview_assets()
    query=urlencode({'courierId':courier,'month':month,'snapshotId':snapshot_id})
    payload=json.dumps({'tig':tig,'month':month,'downloadUrl':'/api/courier360-tig.pdf?'+query},ensure_ascii=False,default=str).replace('<','\\u003c').replace('>','\\u003e').replace('&','\\u0026')
    return f'''<!doctype html><html lang="hu"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Teljesítés-összesítő áttekintése</title><style>{css}
.tig-preview-shell{{width:min(100%,760px);margin:auto;padding:20px 16px 24px;}}
</style></head><body><main class="tig-preview-shell" id="tig-preview-root"><section id="tig-panel" class="process-card"><div class="process-title"><span class="step-code">3</span><div><h3>Teljesítés-összesítő áttekintése</h3><p>A Teljesítés-összesítő tételes bontása itt jelenik meg, külön KP sorral.</p></div></div><div id="tig-preview-content"></div></section></main><script>{renderer}</script><script>
const preview={payload};
document.getElementById('tig-preview-content').innerHTML=JittTigPreview.render(preview.tig,preview);
const root=document.getElementById('tig-preview-root');
const resize=()=>parent.postMessage({{type:'jitt-tig-preview-height',height:Math.ceil(root.getBoundingClientRect().height)}},'*');
new ResizeObserver(resize).observe(root);resize();
</script></body></html>'''
