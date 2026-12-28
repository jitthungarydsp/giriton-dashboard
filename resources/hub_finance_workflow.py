"""Authenticated Hub access to the existing PWA monthly workflow operations."""
import base64
import hashlib
import hmac
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor
from fastapi import HTTPException
from starlette.concurrency import run_in_threadpool
from .hub_tig_preview import build_tig_preview
from .hub_settlement_preview import build_settlement_preview


def validate_envelope(raw,signature,secret):
    expected=base64.urlsafe_b64encode(hmac.new(('jitthub-finance-v1:'+secret).encode(),raw,hashlib.sha256).digest()).decode().rstrip('=')
    if not secret or not hmac.compare_digest(expected,signature):
        raise HTTPException(403,'Érvénytelen aláírás.')
    try:
        envelope=json.loads(raw)
        valid=envelope['role'] in {'admin','superadmin'} and time.time()<=float(envelope['expires'])<=time.time()+120 and bool(envelope['actor'])
    except (ValueError,TypeError,KeyError):
        valid=False
    if not valid:
        raise HTTPException(403,'Lejárt vagy jogosulatlan kérés.')
    return envelope


async def execute_workflow(envelope,invoice_file,api):
    data=envelope.get('data') or {}
    courier=str(data.get('courierId') or '')
    if not re.fullmatch(r'\d{1,12}',courier) or not re.fullmatch(r'20\d{2}-(0[1-9]|1[0-2])',str(data.get('month') or '')):
        raise HTTPException(422,'Hibás futár vagy hónap.')
    action=data.get('action')
    if action not in {'overview','generate_tig','upload_invoice','recheck_invoice','inspect_invoice','reject_invoice','approve_invoice','tig_pdf','settlement_preview','settlement_quality','reset_summary'}:
        raise HTTPException(422,'Ismeretlen pénzügyi művelet.')
    if action in {'overview','settlement_preview','settlement_quality'}:
        return await run_in_threadpool(read_workflow,envelope,api)
    admin={'username':envelope['actor'],'role':envelope['role']}
    month=api['parse_month'](data['month'])
    with ThreadPoolExecutor(max_workers=3) as pool:
        view_future=pool.submit(api['workflow_view_user'],admin,courier)
        snapshot_future=pool.submit(api['read_latest_courier_finance_snapshot'],courier,month,include_sources=False)
        draft_future=pool.submit(api['supabase_rest'],'GET','hub_finance_draft',schema='settlement',params={'period_start':f'eq.{month.isoformat()}','courier_id':f'eq.{courier}','select':'id','limit':'1'})
        snapshot=snapshot_future.result()
        drafts=draft_future.result()
        view,_=view_future.result()
    if not snapshot or str(snapshot.get('id'))!=str(data.get('snapshotId') or ''):
        raise HTTPException(409,'Az elszámolás megváltozott. Frissítsd az adatlapot.')
    if action=='tig_pdf':
        response=api['workflow_tig_pdf_for_user'](admin,data['month'],'',courier)
        latest=api['read_latest_courier_finance_snapshot'](courier,month,include_sources=False)
        if str(latest.get('id'))!=str(data.get('snapshotId')):
            raise HTTPException(409,'A TIG készítése közben új elszámolás érkezett. Frissítsd az előnézetet.')
        return response
    if drafts:
        raise HTTPException(409,'Előbb publikáld vagy vesd el a munkapéldány módosításait.')
    documents,rows,_=api['read_workflow_rows'](view,month)
    states=api['status_map'](rows,'')
    closures=api['supabase_rest']('GET','courier_monthly_closure',schema='settlement',params={'period_start':f'eq.{month.isoformat()}','courier_id':f'eq.{courier}','status':'eq.done','select':'courier_id','limit':'1'})
    if closures or api['workflow_done'](states,'invoice_payment'):
        raise HTTPException(409,'Lezárt kifizetés nem módosítható.')
    if action in {'approve_invoice', 'upload_invoice'}:
        api['require_courier_workflow_unlocked'](view, month, 'invoice_upload')
    if action=='reset_summary':
        reason = str(data.get('note') or '').strip()
        if month.isoformat() != '2026-11-01' or not reason or len(reason) > 1000:
            raise HTTPException(422,'Add meg a novemberi visszaállítás indokát.')
        result = api['supabase_rest']('POST','rpc/hub_reset_november_summary',schema='settlement',payload={
            'p_courier':courier,'p_snapshot':str(snapshot['id']),'p_actor':str(envelope['actor']),'p_note':reason})
        if not isinstance(result,dict) or not result.get('ok'):
            raise HTTPException(409,'A visszaállítás nem igazolható.')
        return {'ok':True,'message':'A teljesítés-összesítő ismét elfogadásra vár.'}
    if action=='generate_tig':
        api['require_prerequisite'](view,month,'tig','')
        created=api['generate_tig_after_settlement_accept'](view,month,'')
        if not created and not api['workflow_tig_document_exists'](view,month,''):
            raise HTTPException(409,'A TIG még nem generálható. Ellenőrizd az elszámolást és az elfogadást.')
        return {'ok':True,'message':'TIG elkészült.' if created else 'A TIG már rendelkezésre áll.'}
    if action in {'approve_invoice', 'reject_invoice', 'inspect_invoice'} and data.get('documentId'):
        latest = api['read_latest_monthly_invoices'](courier, month, False).get('transfer')
        if not latest or str(latest.get('id')) != str(data['documentId']):
            raise HTTPException(409, 'A számla megváltozott. Frissítsd az adatlapot.')
    if action=='approve_invoice':
        if month.isoformat() != '2026-11-01' or not api['workflow_done'](states,'invoice_submit') or not data.get('documentId'):
            raise HTTPException(409, 'Nincs jóváhagyható novemberi számla.')
        reason = str(data.get('note') or '').strip()
        if not reason or len(reason) > 1000:
            raise HTTPException(422, 'Add meg a kézi jóváhagyás indokát.')
        note = f"Kézi számlajóváhagyás: {reason}. Admin: {envelope['actor']}. Dokumentum: {data['documentId']}"
        api['upsert_workflow_status']({**view, '_notification_actor':'hub-email:'+str(envelope['actor'])}, month, 'invoice_check', 'done', note[:1500], '')
        return {'ok':True, 'message':'A számlát kézzel jóváhagytad.'}
    if action=='reject_invoice':
        if month.isoformat() != "2026-11-01" or not api['workflow_done'](states,'invoice_submit'):
            raise HTTPException(409,'Nincs javításra visszaküldhető novemberi számla.')
        reason = str(data.get('note') or '').strip()
        if not reason or len(reason) > 1000:
            raise HTTPException(422,'Add meg a javítás indokát.')
        api['upsert_workflow_status']({**view, '_notification_actor':'hub-email:'+str(envelope['actor'])},month,'invoice_check','open','Javítás szükséges: '+reason,'')
        api['upsert_workflow_status'](view,month,'invoice_submit','open','A javított számla feltöltésre vár.','')
        return {'ok':True,'message':'Javítás kérve. A futár újra feltöltheti a számláját.'}
    if action=='recheck_invoice':
        return api['recheck_monthly_invoice_for_admin'](api['DashboardInvoiceRecheckRequest'](courierId=courier,month=data['month']),admin)
    if action=='inspect_invoice':
        return api['recheck_monthly_invoice_for_admin'](api['DashboardInvoiceRecheckRequest'](courierId=courier,month=data['month']),admin,preview_only=True)
    api['require_prerequisite'](view,month,'invoice_submit','')
    if not invoice_file or not hasattr(invoice_file,'read'):
        raise HTTPException(422,'Válassz feltöltendő számlát.')
    if str(invoice_file.filename or '')!=str(data.get('fileName') or ''):
        raise HTTPException(403,'A számlafájl neve eltér az aláírt kérésben szereplőtől.')
    content=await invoice_file.read(api['MAX_INVOICE_BYTES']+1)
    if not content or len(content)>api['MAX_INVOICE_BYTES']:
        raise HTTPException(422,'A számla üres vagy túl nagy.')
    if not hmac.compare_digest(hashlib.sha256(content).hexdigest(),str(data.get('fileSha256') or '')):
        raise HTTPException(403,'A számlafájl aláírása eltér.')
    await invoice_file.seek(0)
    mode=data.get('invoiceMode','transfer')
    if mode not in {'transfer','cash'}:
        raise HTTPException(422,'Hibás számlatípus.')
    process=''
    result=await api['upload_invoice_for_admin'](admin,courier,data['month'],process,str(data.get('invoiceNumber') or ''),str(data.get('grossAmount') or ''),str(data.get('note') or ''),invoice_file,invoice_mode=mode)
    # Keep file contents and the full workflow out of the Worker response.
    return {'ok':result.get('ok',False),'stored':result.get('stored',False),'message':'A számla feltöltve; ellenőrzésre vár.'}


def read_workflow(envelope,api):
    data=envelope['data'];action=data['action'];courier=str(data['courierId'])
    admin={'username':envelope['actor'],'role':envelope['role']}
    month=api['parse_month'](data['month'])
    with ThreadPoolExecutor(max_workers=3) as pool:
        view_future=pool.submit(api['workflow_view_user'],admin,courier)
        snapshot_future=pool.submit(api['read_latest_courier_finance_snapshot'],courier,month,include_sources=False)
        draft_future=pool.submit(api['supabase_rest'],'GET','hub_finance_draft',schema='settlement',params={'period_start':f'eq.{month.isoformat()}','courier_id':f'eq.{courier}','select':'id','limit':'1'})
        snapshot=snapshot_future.result()
        drafts=draft_future.result()
        view,_=view_future.result()
    if action=='settlement_preview':
        with ThreadPoolExecutor(max_workers=2) as pool:
            financial_future=pool.submit(api['build_financial_breakdown'],view,month,allow_unpublished=True,supplied_snapshot=snapshot if snapshot.get("source")=="hub_finance" else None)
            rows_future=pool.submit(api['read_workflow_rows'],view,month)
            financial=financial_future.result()
            _documents,rows,complaints=rows_future.result()
        accepted=api['workflow_done'](api['status_map'](rows,''),'settlement')
        cases=[c for c in complaints if c.get('document_type')=='settlement']
        from .settlement_advance_info import add_settlement_advance_info
        financial=add_settlement_advance_info(financial,month,courier,api['supabase_rest'])
        return {'snapshotId':snapshot.get('id'),'phase':financial.get('hubPhase'),'hasDraft':bool(drafts),'settlementPreviewHtml':build_settlement_preview(financial,data['month'],courier,snapshot.get('id'),accepted,cases)}
    if action=='overview':
        if not snapshot:
            return {'snapshotId':None,'hasDraft':bool(drafts),'tigBreakdown':{},'invoiceRequirements':{},'message':'Előbb ments és publikálj egy teljes elszámolást.'}
        financial=api['build_financial_breakdown_from_snapshot'](view,month,snapshot,include_quality_notes=False)
        tig=api['build_workflow_tig_breakdown'](view,month,financial)
        result={'snapshotId':snapshot['id'],'hasDraft':bool(drafts),'tigBreakdown':tig,'invoiceRequirements':api['workflow_invoice_requirements'](financial,tig)}
        if data.get('includeTigPreview',True):
            result['tigPreviewHtml']=build_tig_preview(tig,data['month'],courier,snapshot['id'])
        return result
    if action=='settlement_quality':
        if data.get('card') not in {'delay_bonus','compliance_bonus'}:
            raise HTTPException(422,'Ismeretlen részletező kártya.')
        if data.get('snapshotId') and str(snapshot.get('id'))!=str(data['snapshotId']):
            raise HTTPException(409,'Az elszámolás megváltozott. Frissítsd az adatlapot.')
        return api['read_settlement_quality_details'](courier,month,data['card'])
