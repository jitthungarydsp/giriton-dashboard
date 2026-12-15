import base64
import hashlib
import hmac
import io
import json
import time
import unittest
import asyncio
import threading
from datetime import date
from types import SimpleNamespace
from unittest.mock import Mock, AsyncMock
from fastapi import HTTPException
from starlette.datastructures import UploadFile
from resources.hub_finance_workflow import validate_envelope,execute_workflow


class HubFinanceWorkflow(unittest.IsolatedAsyncioTestCase):
 def setUp(self):
  self.drafts=[];self.closed=[];self.snapshot={'id':'saved-snapshot'}
  def rest(method,table,**kw):
   self.assertEqual(method,'GET');self.assertEqual(kw['schema'],'settlement')
   self.assertEqual(kw['params']['courier_id'],'eq.6909');self.assertEqual(kw['params']['period_start'],'eq.2026-11-01')
   return self.drafts if table=='hub_finance_draft' else self.closed
  self.api={'workflow_view_user':Mock(return_value=({'courierId':'6909'},True)),'parse_month':lambda _:date(2026,11,1),
   'read_latest_courier_finance_snapshot':Mock(side_effect=lambda *a,**kw:self.snapshot),'supabase_rest':Mock(side_effect=rest),
   'build_financial_breakdown_from_snapshot':Mock(return_value={'available':True}),'build_financial_breakdown':Mock(return_value={'available':True}),'build_workflow_tig_breakdown':Mock(return_value={'available':True}),
   'workflow_invoice_requirements':Mock(return_value={'transferGrossHuf':10000}),
   'read_workflow_rows':Mock(return_value=([],[],[])),'status_map':Mock(return_value={}), 'workflow_done':Mock(return_value=False),
   'require_prerequisite':Mock(),'generate_tig_after_settlement_accept':Mock(return_value=True),
   'workflow_tig_document_exists':Mock(return_value=False),'recheck_monthly_invoice_for_admin':Mock(return_value={'validation':{'ok':True}}),
   'DashboardInvoiceRecheckRequest':SimpleNamespace,'MAX_INVOICE_BYTES':10*1024*1024,
   'upload_invoice_for_admin':AsyncMock(return_value={'ok':True,'stored':True,'document':{'file_content_base64':'PRIVATE'}})}
  self.api['workflow_tig_pdf_for_user']=Mock(return_value=b'PDF-response')
  self.api['read_settlement_quality_details']=Mock(return_value={'groups':[]})
  self.api['require_courier_workflow_unlocked']=Mock()
 def envelope(self,action,**kw):
  return {'role':'admin','actor':'Hub admin','expires':time.time()+60,'data':{'courierId':'6909','month':'2026-11','snapshotId':'saved-snapshot','action':action,**kw}}
 async def test_november_reset_uses_current_snapshot_and_requires_reason(self):
  original=self.api['supabase_rest'].side_effect
  def rest(method,table,**kw):
   if method=='POST':
    self.assertEqual(table,'rpc/hub_reset_november_summary')
    self.assertEqual(kw['payload']['p_snapshot'],'saved-snapshot')
    return {'ok':True}
   return original(method,table,**kw)
  self.api['supabase_rest'].side_effect=rest
  with self.assertRaises(HTTPException):await execute_workflow(self.envelope('reset_summary',note=' '),None,self.api)
  result=await execute_workflow(self.envelope('reset_summary',note=' javítás '),None,self.api)
  self.assertTrue(result['ok'])
  self.snapshot={'id':'changed'}
  with self.assertRaises(HTTPException):await execute_workflow(self.envelope('reset_summary',note='javítás'),None,self.api)
 async def test_overview_reads_saved_data_and_does_not_mutate(self):
  result=await execute_workflow(self.envelope('overview'),None,self.api)
  self.assertEqual(result['invoiceRequirements']['transferGrossHuf'],10000)
  self.assertIn('JittTigPreview.render',result['tigPreviewHtml'])
  self.api['generate_tig_after_settlement_accept'].assert_not_called();self.api['upload_invoice_for_admin'].assert_not_awaited()
  self.drafts=[{'id':'draft'}];self.assertTrue((await execute_workflow(self.envelope('overview'),None,self.api))['hasDraft'])
 async def test_invoice_overview_reuses_snapshot_without_full_finance_reload_or_preview(self):
  result=await execute_workflow(self.envelope('overview',includeTigPreview=False),None,self.api)
  self.assertNotIn('tigPreviewHtml',result)
  self.api['read_latest_courier_finance_snapshot'].assert_called_once()
  self.api['build_financial_breakdown'].assert_not_called()
  self.api['build_financial_breakdown_from_snapshot'].assert_called_once_with({'courierId':'6909'},date(2026,11,1),self.snapshot,include_quality_notes=False)
 async def test_settlement_preview_and_quality_are_read_only(self):
  result=await execute_workflow(self.envelope('settlement_preview'),None,self.api)
  self.assertIn('JittSettlementPreview.render',result['settlementPreviewHtml'])
  self.assertEqual(result['snapshotId'],'saved-snapshot')
  result=await execute_workflow(self.envelope('settlement_quality',card='delay_bonus'),None,self.api)
  self.api['read_settlement_quality_details'].assert_called_once_with('6909',date(2026,11,1),'delay_bonus')
  with self.assertRaises(HTTPException):await execute_workflow(self.envelope('settlement_quality',card='other'),None,self.api)
  self.api['upload_invoice_for_admin'].assert_not_awaited();self.api['generate_tig_after_settlement_accept'].assert_not_called()
 async def test_preview_reads_do_not_block_event_loop_and_reuse_hub_snapshot(self):
  self.snapshot['source']='hub_finance'
  started=threading.Event();release=threading.Event()
  def slow_read(*args,**kwargs):
   started.set();release.wait(timeout=2);return self.snapshot
  self.api['read_latest_courier_finance_snapshot'].side_effect=slow_read
  task=asyncio.create_task(execute_workflow(self.envelope('settlement_preview'),None,self.api))
  try:
   for _ in range(100):
    if started.is_set():break
    await asyncio.sleep(.005)
   self.assertTrue(started.is_set())
   self.assertFalse(task.done(),'A slow DB read must leave the event loop responsive')
  finally:release.set()
  await task
  self.api['read_latest_courier_finance_snapshot'].assert_called_once()
  self.api['build_financial_breakdown'].assert_called_once_with({'courierId':'6909'},date(2026,11,1),allow_unpublished=True,supplied_snapshot=self.snapshot)
 async def test_generation_requires_current_snapshot_no_draft_and_open_payment(self):
  for field,value in [('snapshot',{}),('drafts',[{'id':'x'}]),('closed',[{'courier_id':'6909'}])]:
   old=getattr(self,field);setattr(self,field,value)
   with self.assertRaises(HTTPException):await execute_workflow(self.envelope('generate_tig'),None,self.api)
   setattr(self,field,old)
  self.api['generate_tig_after_settlement_accept'].assert_not_called()
  result=await execute_workflow(self.envelope('generate_tig'),None,self.api)
  self.assertTrue(result['ok']);self.api['require_prerequisite'].assert_called_once_with({'courierId':'6909'},date(2026,11,1),'tig','')
  self.api['generate_tig_after_settlement_accept'].assert_called_once()
 async def test_recheck_reuses_validator_with_courier_month_and_actor(self):
  result=await execute_workflow(self.envelope('recheck_invoice'),None,self.api)
  self.assertTrue(result['validation']['ok'])
  request,actor=self.api['recheck_monthly_invoice_for_admin'].call_args.args
  self.assertEqual((request.courierId,request.month),('6909','2026-11'));self.assertEqual(actor['username'],'Hub admin')
 async def test_inspection_does_not_change_workflow(self):
  result=await execute_workflow(self.envelope('inspect_invoice'),None,self.api)
  self.assertTrue(result['validation']['ok'])
  self.assertEqual(self.api['recheck_monthly_invoice_for_admin'].call_args.kwargs,{'preview_only':True})
 async def test_locked_gate_prevents_admin_invoice_approval(self):
  self.api['require_courier_workflow_unlocked'].side_effect=HTTPException(409,'Zárolva')
  with self.assertRaises(HTTPException):
   await execute_workflow(self.envelope('approve_invoice',documentId='doc',note='Ellenőrizve'),None,self.api)
  self.api['require_courier_workflow_unlocked'].assert_called_once_with({'courierId':'6909'},date(2026,11,1),'invoice_upload')
 async def test_november_rejection_reopens_upload_and_records_reason(self):
  self.api['workflow_done'].side_effect=lambda states,step: step=='invoice_submit'
  save=Mock()
  self.api['upsert_workflow_status']=save
  with self.assertRaises(HTTPException) as exc:
   await execute_workflow(self.envelope('reject_invoice',note=' '),None,self.api)
  self.assertEqual(exc.exception.status_code,422)
  save.assert_not_called()
  result=await execute_workflow(self.envelope('reject_invoice',note=' Javítsd a számlaszámot. '),None,self.api)
  self.assertTrue(result['ok'])
  self.assertEqual([x.args[2:] for x in save.call_args_list],[
   ('invoice_check','open','Javítás szükséges: Javítsd a számlaszámot.',''),
   ('invoice_submit','open','A javított számla feltöltésre vár.',''),
  ])
 async def test_manual_invoice_approval_requires_current_document_and_reason(self):
  self.api['workflow_done'].side_effect=lambda states,step: step=='invoice_submit'
  self.api['read_latest_monthly_invoices']=Mock(return_value={'transfer':{'id':'current'}})
  self.api['upsert_workflow_status']=Mock()
  for args in [dict(documentId='old',note='Ellenőrizve'),dict(documentId='current',note=' ')]:
   with self.assertRaises(HTTPException):await execute_workflow(self.envelope('approve_invoice',**args),None,self.api)
  self.api['upsert_workflow_status'].assert_not_called()
  result=await execute_workflow(self.envelope('approve_invoice',documentId='current',note='Kézzel ellenőrizve'),None,self.api)
  self.assertTrue(result['ok'])
  args=self.api['upsert_workflow_status'].call_args.args
  self.assertEqual(args[2:4],('invoice_check','done'))
  self.assertIn('current',args[4]);self.assertIn('Hub admin',args[4])
 async def test_stale_invoice_cannot_be_returned_for_reupload(self):
  self.api['workflow_done'].side_effect=lambda states,step: step=='invoice_submit'
  self.api['read_latest_monthly_invoices']=Mock(return_value={'transfer':{'id':'new'}})
  self.api['upsert_workflow_status']=Mock()
  with self.assertRaises(HTTPException):
   await execute_workflow(self.envelope('reject_invoice',documentId='old',note='Javítás'),None,self.api)
  self.api['upsert_workflow_status'].assert_not_called()
 async def test_pdf_reuses_courier_generator_without_mutations_and_rejects_stale_snapshot(self):
  self.closed=[{'courier_id':'6909'}]
  result=await execute_workflow(self.envelope('tig_pdf'),None,self.api)
  self.assertEqual(result,b'PDF-response')
  self.api['workflow_tig_pdf_for_user'].assert_called_once_with({'username':'Hub admin','role':'admin'},'2026-11','','6909')
  with self.assertRaises(HTTPException):await execute_workflow(self.envelope('tig_pdf',snapshotId='old'),None,self.api)
  self.api['generate_tig_after_settlement_accept'].assert_not_called()
 async def test_signed_file_upload_cannot_substitute_content_and_preserves_cash_mode(self):
  content=b'%PDF-test';invoice=UploadFile(filename='invoice.pdf',file=io.BytesIO(content))
  payload=self.envelope('upload_invoice',fileSha256='bad',fileName='invoice.pdf',invoiceMode='cash',invoiceNumber='INV-1',grossAmount='10000',note='Admin feltoltese')
  with self.assertRaises(HTTPException):await execute_workflow(payload,invoice,self.api)
  self.api['upload_invoice_for_admin'].assert_not_awaited();await invoice.seek(0)
  payload['data']['fileSha256']=hashlib.sha256(content).hexdigest()
  result=await execute_workflow(payload,invoice,self.api)
  self.assertEqual(result['stored'],True);self.assertNotIn('document',result)
  args=self.api['upload_invoice_for_admin'].call_args
  self.assertEqual(args.kwargs['invoice_mode'],'cash');self.assertEqual(args.args[3],'')
  self.assertEqual(await invoice.read(),content,'Verified file is rewound for existing upload service')
 def test_signature_role_and_expiry(self):
  secret='test-only';data=self.envelope('overview')
  def signed(value):
   raw=json.dumps(value).encode();sig=base64.urlsafe_b64encode(hmac.new(('jitthub-finance-v1:'+secret).encode(),raw,hashlib.sha256).digest()).decode().rstrip('=');return raw,sig
  raw,sig=signed(data);self.assertEqual(validate_envelope(raw,sig,secret)['actor'],'Hub admin')
  for raw,sig in [(raw,sig+'bad'),signed({**data,'role':'courier'}),signed({**data,'expires':time.time()-1}),signed({**data,'expires':time.time()+500})]:
   with self.assertRaises(HTTPException):validate_envelope(raw,sig,secret)

if __name__=='__main__':unittest.main()
